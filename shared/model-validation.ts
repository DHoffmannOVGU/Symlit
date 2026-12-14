import { invalidAttributeValue } from "./attribute-values";
import { getTypeAncestors } from "./metamodel-inheritance";
import { metaRelationIdOf } from "./relationships";
import { formulaAggregates, formulaReferenceNames, parseFormula, scopedReferences, type ConditionNode, type FormulaNode } from "./formula";
import { ELEMENT_FIELDS, isCalculatedAttribute, resolveAttributeReference, type RelatedCalculator, type RelatedGraph } from "./related-formula";
import { FormulaUnits, resultUnitProblem } from "./formula-units";
import { parseUnit } from "./unit-algebra";
import {
  formatMultiplicityRange,
  isConstraining,
  parseRelationshipMultiplicity,
  type MultiplicityRange,
} from "./multiplicity";

export interface ValidationIssue {
  type: "node" | "edge";
  id: string;
  message: string;
  relatedNodeIds?: string[];
}

/** An attribute as validation reads it, of a type or of an element. */
export interface ValidationAttribute {
  id?: string;
  name?: string;
  /** On an element: the type attribute it was copied from. */
  inheritedFrom?: { attrId?: string } | null;
  type?: string;
  value?: unknown;
  /** A list's or multiselect's options. */
  options?: unknown;
}

export interface ValidationModelNode {
  id: string;
  type?: string | null;
  data?: { label?: string; typeId?: string; attributes?: ValidationAttribute[] } | null;
}

export interface ValidationModelEdge {
  id: string;
  source: string;
  target: string;
  edgeType?: string | null;
  /** `relationId`: the metamodel relationship it was made from (recorded by the editor). */
  data?: { label?: string; relationId?: string } | null;
}

export interface ValidationTypeNode {
  id: string;
  label: string;
  /** Models use the types that specialize an abstract type, never it directly. */
  abstract?: boolean;
  /** The attributes the type defines; its elements are expected to have them. */
  attributes?: ValidationAttribute[];
  /** The type's kind as a node type (`actiondef` for a Behavior, …). */
  nodeType?: string;
}

export interface ValidationRelationEdge {
  /** The metamodel edge's id (or `mm:<metamodel>:<diagram>:<edge id>`). */
  id?: string;
  sourceTypeId?: string;
  targetTypeId?: string;
  edgeType?: string;
  label?: string;
  /** UML multiplicity, one range or `<source end> : <target end>` (see shared/multiplicity.ts). */
  multiplicity?: string;
}

// The metamodel a model is validated against: available types, the relations
// (excluding "generalization") allowed between them, and an inheritance
// parent map (childTypeId -> parentTypeIds) used for ancestor-aware matching.
// Callers are responsible for resolving this graph (local metamodel nodes,
// referenced-project metamodels, or built-in default types) and building
// parentMap via shared/metamodel-inheritance.ts — that resolution is
// intentionally out of scope for this pure function.
export interface ValidationMetamodel {
  typeNodes: ValidationTypeNode[];
  relationEdges: ValidationRelationEdge[];
  parentMap: Map<string, Set<string>>;
  /**
   * The attributes that Related Formulas and rules read from other elements
   * (see readAttributeKeys). An element missing one of its type's attributes
   * is reported only when it is one of these, since only then is it silently
   * left out; a type may gain an attribute that older elements do without.
   * Without it, every missing attribute is reported.
   */
  readAttributes?: ReadonlySet<string>;
}

/** Elements and relationships: a diagram's, or the whole model's. */
export interface ValidationModel {
  nodes: ValidationModelNode[];
  edges: ValidationModelEdge[];
}

/**
 * What Validate reports for a diagram (`model`) against its metamodels.
 * `wholeModel`, the model's elements and the relationships of all its
 * diagrams, is what multiplicities count, as formulas and rules do: an
 * element shown in several diagrams has its relationships wherever they are
 * drawn, and a relationship drawn in two diagrams counts once. Without it,
 * the diagram's own relationships are counted.
 */
export function validateInstanceModel(
  model: ValidationModel,
  metamodel: ValidationMetamodel,
  wholeModel?: ValidationModel,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const typeIdSet = new Set(metamodel.typeNodes.map((node) => node.id));
  const typeLabelById = new Map(
    metamodel.typeNodes.map((node) => [node.id, node.label]),
  );
  const abstractTypeIds = new Set(metamodel.typeNodes.filter((node) => node.abstract).map((node) => node.id));
  const attributesByType = new Map(metamodel.typeNodes.map((node) => [node.id, node.attributes ?? []]));
  /** Model edge id -> the metamodel relationships it is an instance of. */
  const realizedBy = new Map<string, ValidationRelationEdge[]>();

  model.nodes.forEach((node) => {
    if (node.type !== "part") return;
    const data = node.data ?? undefined;
    const nodeLabel = data?.label || node.id;

    if (!data?.typeId) {
      issues.push({
        type: "node",
        id: node.id,
        message: `Node "${nodeLabel}" has no type selected.`,
      });
      return;
    }

    if (!typeIdSet.has(data.typeId)) {
      issues.push({
        type: "node",
        id: node.id,
        message: `Node "${nodeLabel}" references missing type "${typeLabelById.get(data.typeId) || data.typeId}".`,
      });
    }

    if (abstractTypeIds.has(data.typeId)) {
      issues.push({
        type: "node",
        id: node.id,
        message: `Node "${nodeLabel}" has the abstract type "${typeLabelById.get(data.typeId) || data.typeId}". Choose a type that specializes it.`,
      });
    }

    issues.push(...invalidValueIssues(node.id, nodeLabel, data.attributes, data.typeId, attributesByType, metamodel.parentMap));

    const missing = missingTypeAttributeNames(data.attributes, data.typeId, attributesByType, metamodel.parentMap, metamodel.readAttributes);
    if (missing.length > 0) {
      const typeLabel = typeLabelById.get(data.typeId) || data.typeId;
      issues.push({
        type: "node",
        id: node.id,
        message: `Node "${nodeLabel}" lacks ${missing.length === 1 ? "the attribute" : "the attributes"} ${missing.map((name) => `"${name}"`).join(", ")} of its type "${typeLabel}": a formula or rule reads ${missing.length === 1 ? "it" : "them"}, and leaves this element out. Add ${missing.length === 1 ? "it" : "them"} in the element's attributes.`,
      });
    }
  });

  issues.push(...realizeEdges(model, metamodel, typeLabelById, realizedBy));

  if (wholeModel) {
    // Counted over the whole model: each relationship once, wherever it is drawn.
    const wholeRealizedBy = new Map<string, ValidationRelationEdge[]>();
    realizeEdges(wholeModel, metamodel, typeLabelById, wholeRealizedBy);
    issues.push(...checkMultiplicities(model, metamodel, wholeRealizedBy, typeLabelById, wholeModel.edges));
  } else {
    issues.push(...checkMultiplicities(model, metamodel, realizedBy, typeLabelById, model.edges));
  }

  return issues;
}

/**
 * Checks each relationship against the metamodel relationships its ends'
 * types allow, and records in `realizedBy` the ones it is an instance of.
 */
function realizeEdges(
  model: ValidationModel,
  metamodel: ValidationMetamodel,
  typeLabelById: Map<string, string>,
  realizedBy: Map<string, ValidationRelationEdge[]>,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const nodeById = new Map(model.nodes.map((node) => [node.id, node]));
  model.edges.forEach((edge) => {
    const sourceNode = nodeById.get(edge.source);
    const targetNode = nodeById.get(edge.target);
    if (!sourceNode || !targetNode) {
      const missingEndpoints = [
        !sourceNode ? `source "${edge.source}"` : null,
        !targetNode ? `target "${edge.target}"` : null,
      ]
        .filter((endpoint): endpoint is string => endpoint !== null)
        .join(" and ");
      issues.push({
        type: "edge",
        id: edge.id,
        message: `Edge "${edge.id}" references a missing ${missingEndpoints} node.`,
      });
      return;
    }
    if (sourceNode.type !== "part" || targetNode.type !== "part") return;

    const sourceData = sourceNode.data ?? undefined;
    const targetData = targetNode.data ?? undefined;
    const sourceTypeId = sourceData?.typeId;
    const targetTypeId = targetData?.typeId;
    const edgeData = edge.data ?? undefined;
    const edgeType = edge.edgeType || "association";
    const edgeLabel = (edgeData?.label || "").trim();

    if (!sourceTypeId || !targetTypeId) {
      issues.push({
        type: "edge",
        id: edge.id,
        message: `Edge "${edgeLabel || "unnamed"}" connects nodes with missing types.`,
      });
      return;
    }

    const sourceAncestors = getTypeAncestors(sourceTypeId, metamodel.parentMap);
    const targetAncestors = getTypeAncestors(targetTypeId, metamodel.parentMap);
    const matchingMetaEdges = metamodel.relationEdges.filter(
      (meta) =>
        !!meta.sourceTypeId &&
        !!meta.targetTypeId &&
        sourceAncestors.has(meta.sourceTypeId) &&
        targetAncestors.has(meta.targetTypeId),
    );

    const allowed = matchingMetaEdges.some((meta) => meta.edgeType === edgeType);
    if (!allowed) {
      issues.push({
        type: "edge",
        id: edge.id,
        message: `Edge "${edgeLabel || "unnamed"}" is not allowed for ${typeLabelById.get(sourceTypeId) || sourceTypeId} → ${typeLabelById.get(targetTypeId) || targetTypeId}.`,
      });
      return;
    }

    // Its label, or the metamodel relationship it records: a relationship drawn before
    // its metamodel relationship was renamed keeps its old label and is still that relationship.
    const relationId = typeof edgeData?.relationId === "string" ? edgeData.relationId : "";
    const sameKind = matchingMetaEdges.filter((meta) => meta.edgeType === edgeType);
    const byRelationId = relationId
      ? sameKind.filter((meta) => !!meta.id && metaRelationIdOf(meta.id) === relationId)
      : [];
    const realized = byRelationId.length > 0
      ? byRelationId
      : sameKind.filter((meta) => (meta.label || "").trim() === edgeLabel);
    if (realized.length > 0) realizedBy.set(edge.id, realized);
    if (realized.length === 0) {
      const allowedLabels = matchingMetaEdges
        .filter((meta) => meta.edgeType === edgeType)
        .map((meta) => (meta.label || "(empty)").trim() || "(empty)")
        .join(", ");

      issues.push({
        type: "edge",
        id: edge.id,
        message: `Edge "${edgeLabel || "unnamed"}" has an invalid label. Allowed: ${allowedLabels || "(none)"}.`,
      });
    }
  });

  return issues;
}

/**
 * Values an element holds that its attributes cannot (a list value that is
 * not an option, a multiselect option that does not exist, an impossible
 * date), one issue per attribute (#150). The table would show something
 * else, and rules would read them as nothing. An element's attribute uses
 * its own options, or else those of the type attribute it comes from.
 */
function invalidValueIssues(
  nodeId: string,
  nodeLabel: string,
  own: ValidationAttribute[] | undefined,
  typeId: string,
  attributesByType: Map<string, ValidationAttribute[]>,
  parentMap: Map<string, Set<string>>,
): ValidationIssue[] {
  const attributes = Array.isArray(own) ? own.filter((attribute) => !!attribute && typeof attribute === "object") : [];
  if (attributes.length === 0) return [];
  const typeAttributes = Array.from(getTypeAncestors(typeId, parentMap)).flatMap((ancestor) => attributesByType.get(ancestor) ?? []);
  const issues: ValidationIssue[] = [];
  for (const attribute of attributes) {
    if (attribute.type !== "list" && attribute.type !== "multiselect" && attribute.type !== "date") continue;
    let options = attribute.options;
    if (!Array.isArray(options) || options.length === 0) {
      const name = (attribute.name ?? "").trim().toLowerCase();
      const fromType = typeAttributes.find(
        (candidate) =>
          (!!candidate.id && (candidate.id === attribute.inheritedFrom?.attrId || candidate.id === attribute.id)) ||
          (!!name && (candidate.name ?? "").trim().toLowerCase() === name),
      );
      options = fromType?.options;
    }
    const problem = invalidAttributeValue({ type: attribute.type, value: attribute.value, options });
    if (!problem) continue;
    issues.push({
      type: "node",
      id: nodeId,
      message: `Node "${nodeLabel}": "${attribute.name || "an attribute"}" ${problem}. Rules and formulas cannot use it: ${attribute.type === "date" ? "enter a valid date" : "choose from the options, or add it as an option to the type"}.`,
    });
  }
  return issues;
}

/**
 * The names of the attributes an element's type (or a type it specializes)
 * defines that the element does not have, matched by id, by the type
 * attribute it was copied from, or by name (ignoring case), as the element
 * panel's "Add" offers them.
 */
function missingTypeAttributeNames(
  own: ValidationAttribute[] | undefined,
  typeId: string,
  attributesByType: Map<string, ValidationAttribute[]>,
  parentMap: Map<string, Set<string>>,
  read?: ReadonlySet<string>,
): string[] {
  const attributes = Array.isArray(own) ? own.filter((attribute) => !!attribute && typeof attribute === "object") : [];
  const ids = new Set(attributes.flatMap((attribute) => [attribute.id, attribute.inheritedFrom?.attrId]).filter(Boolean));
  const names = new Set(attributes.map((attribute) => (attribute.name ?? "").trim().toLowerCase()).filter(Boolean));
  const missing: string[] = [];
  const seen = new Set<string>();
  for (const ancestor of Array.from(getTypeAncestors(typeId, parentMap))) {
    for (const attribute of attributesByType.get(ancestor) ?? []) {
      const name = (attribute.name ?? "").trim();
      const key = name.toLowerCase();
      if (!name || seen.has(key)) continue;
      seen.add(key);
      if ((attribute.id && ids.has(attribute.id)) || names.has(key)) continue;
      if (read && !read.has(`name:${key}`) && !(attribute.id && read.has(`id:${attribute.id}`))) continue;
      missing.push(name);
    }
  }
  return missing;
}

const countPhrase = (count: number, range: MultiplicityRange) => {
  if (range.max !== null && range.min === range.max) return `needs exactly ${range.min}`;
  if (count < range.min) return `needs at least ${range.min}`;
  return `allows at most ${range.max}`;
};

/**
 * Counts, for every element, the relationships it has of each metamodel
 * relationship, and reports counts outside that relationship's multiplicity.
 * An element counts for a relationship defined on its type or on a type its
 * type specializes. A relationship counts when validation recognises it as an
 * instance of that metamodel relationship (kind, ends and label or relationId).
 */
function checkMultiplicities(
  model: ValidationModel,
  metamodel: ValidationMetamodel,
  realizedBy: Map<string, ValidationRelationEdge[]>,
  typeLabelById: Map<string, string>,
  counted: ValidationModelEdge[],
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const constrained = metamodel.relationEdges
    .map((meta) => ({ meta, ...parseRelationshipMultiplicity(meta.multiplicity) }))
    .filter(
      (entry) =>
        !!entry.meta.sourceTypeId &&
        !!entry.meta.targetTypeId &&
        (isConstraining(entry.source) || isConstraining(entry.target)),
    );
  if (constrained.length === 0) return issues;

  const typedParts = model.nodes
    .filter((node) => node.type === "part" && !!node.data?.typeId)
    .map((node) => ({
      node,
      ancestors: getTypeAncestors(node.data!.typeId!, metamodel.parentMap),
    }));

  for (const { meta, source, target } of constrained) {
    // A relationship drawn in several diagrams (the same ends) is one relationship.
    const seen = new Set<string>();
    const instances = counted.filter((edge) => {
      if (!realizedBy.get(edge.id)?.includes(meta)) return false;
      const key = `${edge.source}\u0000${edge.target}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const name = (meta.label || "").trim() || meta.edgeType || "association";
    const typeLabel = (id: string) => typeLabelById.get(id) || id;

    const check = (
      range: MultiplicityRange | undefined,
      ownTypeId: string,
      otherTypeId: string,
      direction: "to" | "from",
    ) => {
      if (!isConstraining(range)) return;
      for (const { node, ancestors } of typedParts) {
        if (!ancestors.has(ownTypeId)) continue;
        const own = instances.filter((edge) =>
          direction === "to" ? edge.source === node.id : edge.target === node.id,
        );
        const count = own.length;
        if (count >= range.min && (range.max === null || count <= range.max)) continue;
        issues.push({
          type: "node",
          id: node.id,
          message: `Node "${node.data?.label || node.id}" has ${count} "${name}" ${direction} ${typeLabel(otherTypeId)}, ${countPhrase(count, range)} (multiplicity ${formatMultiplicityRange(range)}).`,
          relatedNodeIds: own.map((edge) => (direction === "to" ? edge.target : edge.source)),
        });
      }
    };

    // The target end says how many targets one source has, and the other way round.
    check(target, meta.sourceTypeId!, meta.targetTypeId!, "to");
    check(source, meta.targetTypeId!, meta.sourceTypeId!, "from");
  }

  return issues;
}

/**
 * Calculated attributes that a loop of formulas leaves empty, as issues on
 * their elements. Without these, such a value is simply blank and rules on
 * it never fire. Each loop is reported once, on an element in it, naming
 * the loop; what depends on it is one more issue listing those values (#132),
 * rather than one issue per value each repeating the loop.
 */
/** An element or type as invalidFormulaIssues reads it. */
export interface FormulaHolder {
  id: string;
  name?: string;
  attributes?: Array<{ id?: string; name?: string; type?: string; formula?: string }>;
}

/**
 * Formulas that can never give a value (#162): text that does not parse, or
 * a reference to an attribute the element does not have. Every value built
 * on such a formula stays empty, and rules over those values check nothing,
 * so Validate says so. One issue per attribute, formula and error, naming
 * the elements it leaves empty (a type's formula is copied to each element).
 * An empty formula is not reported: it is an attribute still being written.
 */
export function invalidFormulaIssues(holders: Iterable<FormulaHolder>): ValidationIssue[] {
  const groups = new Map<string, { attribute: string; formula: string; error: string; ids: string[]; names: string[] }>();
  for (const holder of Array.from(holders)) {
    const attributes = (holder.attributes ?? []).filter(
      (attribute): attribute is { id: string; name: string; type?: string; formula?: string } =>
        typeof attribute?.id === "string" && typeof attribute.name === "string",
    );
    for (const attribute of attributes) {
      if (!isCalculatedAttribute(attribute)) continue;
      const formula = typeof attribute.formula === "string" ? attribute.formula.trim() : "";
      if (!formula) continue;
      let error: string | null = null;
      try {
        const node = parseFormula(formula, { aggregates: attribute.type === "related" });
        for (const name of formulaReferenceNames(node)) resolveAttributeReference(name, attributes, attribute.id);
      } catch (caught) {
        error = (caught instanceof Error ? caught.message : String(caught)).trim() || "The formula cannot be read.";
      }
      if (!error) continue;
      const key = `${attribute.name.trim().toLowerCase()}\u0000${formula}\u0000${error}`;
      const group = groups.get(key) ?? { attribute: attribute.name, formula, error, ids: [], names: [] };
      group.ids.push(holder.id);
      group.names.push(holder.name?.trim() || "an element");
      groups.set(key, group);
    }
  }
  const LISTED = 5;
  return Array.from(groups.values()).map((group) => {
    const count = group.ids.length;
    const listed = group.names.slice(0, LISTED).join(", ") + (count > LISTED ? ` and ${count - LISTED} more` : "");
    const where = count === 1 ? `of ${listed}` : `of ${count} elements (${listed})`;
    return {
      type: "node" as const,
      id: group.ids[0],
      message: `"${group.attribute}" ${where} has an invalid formula and stays empty, with every value and rule that reads it: ${group.error.replace(/\.$/, "")}. Formula: ${group.formula}`,
      ...(count > 1 ? { relatedNodeIds: group.ids } : {}),
    };
  });
}

/** What a model's metamodels know beyond the graph: relationship names and type attribute names (#179). */
export interface KnownNames {
  relationNames?: Iterable<string | undefined>;
  attributeNames?: Iterable<string | undefined>;
}

/**
 * Aggregates of Related Formulas that can only ever add up nothing (#179):
 * a relationship name that no relationship and no metamodel relationship
 * has, or an attribute that none of the related elements has (or, when the
 * aggregate reaches no element yet, that nothing in the model or its
 * metamodels has). Such a formula gives 0 or stays empty without a message,
 * which is almost always a misspelt name. A related element that lacks the
 * attribute still just does not take part, as long as one of them has it.
 * Grouped like invalidFormulaIssues: one issue per attribute, formula and
 * problem, naming the elements.
 */
export function unmatchedAggregateIssues(
  graph: RelatedGraph,
  calculator: RelatedCalculator,
  elementIds: Iterable<string>,
  known: KnownNames = {},
): ValidationIssue[] {
  const lower = (name: string | undefined) => (name ?? "").trim().toLowerCase();
  const relationNames = new Set<string>();
  for (const relationship of graph.relationships) relationNames.add(lower(relationship.name));
  for (const name of Array.from(known.relationNames ?? [])) relationNames.add(lower(name));
  const attributeNames = new Set<string>();
  for (const element of graph.elements) for (const attribute of element.attributes) attributeNames.add(lower(attribute.name));
  for (const relationship of graph.relationships) for (const attribute of relationship.attributes ?? []) attributeNames.add(lower(attribute.name));
  for (const name of Array.from(known.attributeNames ?? [])) attributeNames.add(lower(name));
  const hasAttribute = (attributes: Array<{ name: string }> | undefined, name: string) =>
    (attributes ?? []).some((attribute) => lower(attribute.name) === name);

  const groups = new Map<string, { attribute: string; formula: string; problem: string; ids: string[]; names: string[] }>();
  for (const id of Array.from(new Set(elementIds))) {
    const element = calculator.element(id);
    if (!element) continue;
    for (const attribute of element.attributes) {
      if (attribute.type !== "related" || typeof attribute.formula !== "string" || !attribute.formula.trim()) continue;
      const formula = attribute.formula.trim();
      let node: FormulaNode;
      try {
        node = parseFormula(formula, { aggregates: true });
      } catch {
        continue; // invalidFormulaIssues reports it.
      }
      const references = scopedReferences(node);
      const problems: string[] = [];
      for (const aggregate of formulaAggregates(node)) {
        const selected = aggregate.selector.relationship;
        const over = selected === null ? "any relationship" : `"${selected}"`;
        if (selected !== null && !selected.trim().startsWith("rel:") && !relationNames.has(lower(selected))) {
          problems.push(`no relationship is named "${selected.trim()}"`);
          continue;
        }
        const reached = calculator.related(id, aggregate.selector);
        const inValue = new Set(aggregate.value ? scopedReferences(aggregate.value).map((reference) => reference.start) : []);
        for (const reference of references) {
          if (reference.aggregate !== aggregate || reference.name.trim().startsWith("attr:")) continue;
          const name = lower(reference.name);
          // What is added up must be on a related element; a `where` only needs to exist somewhere.
          // list and only read a related element's name, type or description (#189).
          const field = (aggregate.fn === "list" || aggregate.fn === "only") && inValue.has(reference.start) && (ELEMENT_FIELDS as readonly string[]).includes(name);
          const found =
            field ||
            (reached.length > 0 && inValue.has(reference.start)
              ? reached.some((candidate) => hasAttribute(candidate.attributes, name) || hasAttribute(candidate.via?.attributes, name))
              : attributeNames.has(name));
          if (found) continue;
          problems.push(
            reached.length > 0 && inValue.has(reference.start)
              ? reached.length === 1
                ? `the element related by ${over} has no attribute "${reference.name.trim()}"`
                : `none of the ${reached.length} elements related by ${over} has an attribute "${reference.name.trim()}"`
              : `no element has an attribute "${reference.name.trim()}"`,
          );
        }
      }
      for (const problem of Array.from(new Set(problems))) {
        const key = `${lower(attribute.name)}\u0000${formula}\u0000${problem}`;
        const group = groups.get(key) ?? { attribute: attribute.name, formula, problem, ids: [], names: [] };
        group.ids.push(id);
        group.names.push(element.name?.trim() || "an element");
        groups.set(key, group);
      }
    }
  }
  const LISTED = 5;
  return Array.from(groups.values()).map((group) => {
    const count = group.ids.length;
    const listed = group.names.slice(0, LISTED).join(", ") + (count > LISTED ? ` and ${count - LISTED} more` : "");
    const where = count === 1 ? `of ${listed}` : `of ${count} elements (${listed})`;
    return {
      type: "node" as const,
      id: group.ids[0],
      message: `"${group.attribute}" ${where} adds up nothing: ${group.problem}. Is a name misspelt? Formula: ${group.formula}`,
      ...(count > 1 ? { relatedNodeIds: group.ids } : {}),
    };
  });
}

/**
 * Formulas whose units do not fit (#56): values of different quantities or
 * units added or compared, or a result in another unit than the
 * attribute's with no conversion. Warnings only: the values are calculated
 * as before. Grouped like invalidFormulaIssues: one issue per attribute,
 * formula and problem, naming the elements.
 */
export function formulaUnitIssues(calculator: RelatedCalculator, elementIds: Iterable<string>): ValidationIssue[] {
  const units = new FormulaUnits(calculator);
  const groups = new Map<string, { attribute: string; formula: string; problem: string; ids: string[]; names: string[] }>();
  for (const id of Array.from(new Set(elementIds))) {
    const element = calculator.element(id);
    if (!element) continue;
    for (const attribute of element.attributes) {
      if (!isCalculatedAttribute(attribute) || typeof attribute.formula !== "string" || !attribute.formula.trim()) continue;
      const { result, problems } = units.calculated(element, attribute);
      const problem = resultUnitProblem(result, parseUnit(attribute.unit));
      for (const found of problem ? [...problems, problem] : problems) {
        const formula = attribute.formula.trim();
        const key = `${attribute.name.trim().toLowerCase()}\u0000${formula}\u0000${found}`;
        const group = groups.get(key) ?? { attribute: attribute.name, formula, problem: found, ids: [], names: [] };
        group.ids.push(id);
        group.names.push(element.name?.trim() || "an element");
        groups.set(key, group);
      }
    }
  }
  const LISTED = 5;
  return Array.from(groups.values()).map((group) => {
    const count = group.ids.length;
    const listed = group.names.slice(0, LISTED).join(", ") + (count > LISTED ? ` and ${count - LISTED} more` : "");
    const where = count === 1 ? `of ${listed}` : `of ${count} elements (${listed})`;
    return {
      type: "node" as const,
      id: group.ids[0],
      message: `Units: "${group.attribute}" ${where} may be off: ${group.problem}. Formula: ${group.formula}`,
      ...(count > 1 ? { relatedNodeIds: group.ids } : {}),
    };
  });
}

/**
 * Branches whose shares a `share(… by [share])` weights its routes with and
 * that add up to neither 100 nor 1 (#209). The formula takes the shares of an
 * element's branches relative to each other, so that percent and fractions
 * both work; shares that leave some out (60 and 30) or count some twice
 * would otherwise change the result without a word. One issue per element
 * the branches leave, for the elements asked about.
 */
export function unevenShareIssues(calculator: RelatedCalculator, elementIds: Iterable<string>): ValidationIssue[] {
  const asked = new Set(elementIds);
  const issues = new Map<string, ValidationIssue>();
  for (const id of Array.from(asked)) {
    const element = calculator.element(id);
    for (const attribute of element?.attributes ?? []) {
      if (attribute.type !== "related" || typeof attribute.formula !== "string" || !attribute.formula.includes("share")) continue;
      let node: FormulaNode;
      try {
        node = parseFormula(attribute.formula.trim(), { aggregates: true });
      } catch {
        continue; // invalidFormulaIssues reports it.
      }
      for (const aggregate of formulaAggregates(node)) {
        if (!aggregate.route?.by) continue;
        for (const uneven of calculator.unevenBranchShares(id, aggregate)) {
          const key = `${uneven.element.id}\u0000${aggregate.selector.direction}\u0000${(aggregate.selector.relationship ?? "").toLowerCase()}\u0000${uneven.attribute.toLowerCase()}`;
          if (!asked.has(uneven.element.id) || issues.has(key)) continue;
          const name = uneven.element.name?.trim() || "an element";
          const branches = uneven.branches === 1 ? "the one branch" : `the ${uneven.branches} branches`;
          const direction = aggregate.selector.direction === "incoming" ? "into" : "from";
          issues.set(key, {
            type: "node",
            id: uneven.element.id,
            message: `"${uneven.attribute}" of ${branches} ${direction} ${name} adds up to ${uneven.total}, not 100 (or 1). "${attribute.name}" counts the branches relative to each other, so its result does not show that some are left out or counted twice.`,
          });
        }
      }
    }
  }
  return Array.from(issues.values());
}

/**
 * Decisions that do not decide (#219): an outcome that cannot be read or
 * worked out, a relationship beside the outcomes that has none (it is
 * always followed), several outcomes that hold at once, none that holds
 * with no `otherwise`, and an outcome on a relationship whose element is no
 * decision (it is not read). One issue each, for the elements asked about.
 */
export function decisionIssues(calculator: RelatedCalculator, elementIds: Iterable<string>): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const quote = (text: string) => `"${text}"`;
  for (const id of Array.from(new Set(elementIds))) {
    const element = calculator.element(id);
    if (!element) continue;
    const name = element.name?.trim() || "an element";
    const target = (relationship: { target: string }) => calculator.element(relationship.target)?.name?.trim() || "an element";
    const outgoing = calculator.outgoingOf(id);
    if (!element.decision) {
      const ignored = outgoing.filter((relationship) => relationship.outcome);
      if (ignored.length > 0) {
        issues.push({
          type: "node",
          id,
          message: `${name} is not a decision, so the outcome ${ignored.map((relationship) => quote(relationship.outcome!)).join(", ")} on its relationship to ${ignored.map(target).join(", ")} is not read. Mark ${name} as a decision, or remove the outcome.`,
        });
      }
      continue;
    }
    const withOutcome = calculator.outcomesOf(id);
    if (withOutcome.length === 0) {
      issues.push({
        type: "node",
        id,
        message: `${name} is a decision, but none of its relationships has an outcome: everything after it is followed. Give each relationship that leaves it an outcome (a condition, or otherwise).`,
      });
      continue;
    }
    let unreadable = false;
    for (const relationship of withOutcome) {
      const read = calculator.readOutcome(relationship.outcome!);
      if (!(read instanceof Error)) continue;
      unreadable = true;
      issues.push({
        type: "node",
        id,
        message: `The outcome ${quote(relationship.outcome!)} of ${name} (to ${target(relationship)}) cannot be read: ${read.message} An outcome is a condition on the decision's values, such as [remaining] >= 3970, or otherwise.`,
      });
    }
    // A misspelt attribute would make the outcome never hold, without a word.
    for (const relationship of withOutcome) {
      const read = calculator.readOutcome(relationship.outcome!);
      if (read instanceof Error || read === "otherwise") continue;
      const unknown = new Set<string>();
      const walk = (condition: ConditionNode) => {
        if (condition.kind !== "compare") {
          walk(condition.left);
          walk(condition.right);
          return;
        }
        for (const name of [condition.field.kind === "attribute" ? condition.field.name : null, condition.own?.name ?? null]) {
          if (name === null) continue;
          try {
            resolveAttributeReference(name, element.attributes);
          } catch {
            unknown.add(name.trim());
          }
        }
      };
      walk(read);
      if (unknown.size > 0) {
        unreadable = true;
        issues.push({
          type: "node",
          id,
          message: `The outcome ${quote(relationship.outcome!)} of ${name} reads ${Array.from(unknown).map((attribute) => `[${attribute}]`).join(", ")}, which ${name} does not have, so it never holds. Is a name misspelt?`,
        });
      }
    }
    const families = new Map<string, typeof withOutcome>();
    for (const relationship of withOutcome) {
      const family = relationship.name.trim().toLowerCase();
      families.set(family, [...(families.get(family) ?? []), relationship]);
    }
    for (const [family, outcomes] of Array.from(families.entries())) {
      const label = outcomes[0].name.trim() ? quote(outcomes[0].name.trim()) : "relationship";
      const beside = outgoing.filter((relationship) => !relationship.outcome && relationship.name.trim().toLowerCase() === family);
      if (beside.length > 0) {
        issues.push({
          type: "node",
          id,
          message: `${name} decides along ${label}, but its relationship to ${beside.map(target).join(", ")} has no outcome and is always followed. Give it an outcome (a condition, or otherwise).`,
        });
      }
      const otherwise = outcomes.filter((relationship) => calculator.readOutcome(relationship.outcome!) === "otherwise");
      if (otherwise.length > 1) {
        issues.push({ type: "node", id, message: `${name} has ${otherwise.length} relationships with the outcome otherwise (to ${otherwise.map(target).join(", ")}): all of them are followed when no other outcome holds.` });
      }
      if (unreadable) continue;
      let reached: boolean;
      try {
        reached = calculator.isReached(id);
      } catch {
        continue; // The decision that cannot be decided before it is reported there.
      }
      if (!reached) continue;
      try {
        const holding = outcomes.filter((relationship) => calculator.readOutcome(relationship.outcome!) !== "otherwise" && calculator.outcomeHolds(relationship));
        if (holding.length > 1) {
          issues.push({
            type: "node",
            id,
            message: `${holding.length} outcomes of ${name} hold at once (${holding.map((relationship) => `${quote(relationship.outcome!)} to ${target(relationship)}`).join(", ")}): all of them are followed. Outcomes of a decision should exclude each other.`,
          });
        }
        if (holding.length === 0 && otherwise.length === 0) {
          issues.push({
            type: "node",
            id,
            message: `No outcome of ${name} holds (${outcomes.map((relationship) => quote(relationship.outcome!)).join(", ")}), so nothing after it is reached. Add a relationship with the outcome otherwise, or let the outcomes cover every case.`,
          });
        }
      } catch (error) {
        issues.push({ type: "node", id, message: `${(error as Error).message.replace(/\.$/, "")}. Nothing after it can be calculated until it can.` });
      }
    }
  }
  return issues;
}

export function formulaLoopIssues(calculator: RelatedCalculator, elementIds: Iterable<string>): ValidationIssue[] {
  const problems = calculator.formulaLoopProblems(elementIds);
  const names = new Map<string, string>();
  const nameOf = (id: string) => {
    if (!names.has(id)) names.set(id, calculator.element(id)?.name || "an element");
    return names.get(id)!;
  };
  // Problems of one loop share its description ("Circular formula: … → …").
  const loops = new Map<string, typeof problems>();
  const others: ValidationIssue[] = [];
  const causes = new Map<string, typeof problems>();
  const waitingLoops = new Map<number, typeof problems>();
  for (const problem of problems) {
    if (problem.waitingLoop) {
      waitingLoops.set(problem.waitingLoop.id, [...(waitingLoops.get(problem.waitingLoop.id) ?? []), problem]);
      continue;
    }
    const at = problem.message.indexOf("Circular formula:");
    if (at < 0) {
      // A value left empty by a text in a number: grouped by that text, as loops are.
      const cause = problem.message.match(/^"[^"]*" cannot be calculated: (.*)$/s)?.[1];
      if (cause) causes.set(cause, [...(causes.get(cause) ?? []), problem]);
      else others.push({ type: "node", id: problem.elementId, message: problem.message });
      continue;
    }
    const loop = problem.message.slice(at);
    loops.set(loop, [...(loops.get(loop) ?? []), problem]);
  }
  const unique = (ids: string[]) => Array.from(new Set(ids));
  const issues: ValidationIssue[] = [];
  for (const [loop, members] of Array.from(loops)) {
    const inLoop = members.filter((problem) => problem.inLoop);
    const depending = members.filter((problem) => !problem.inLoop);
    const loopIds = unique(inLoop.map((problem) => problem.elementId));
    const dependingIds = unique(depending.map((problem) => problem.elementId));
    if (inLoop.length > 0) {
      issues.push({
        type: "node",
        id: inLoop[0].elementId,
        message: `${inLoop.length === 1 ? `"${inLoop[0].attributeName}" cannot be calculated` : `${inLoop.length} values cannot be calculated`}. ${loop}`,
        relatedNodeIds: loopIds,
      });
    }
    if (depending.length > 0) {
      const LISTED = 5;
      const listed = depending.slice(0, LISTED).map((problem) => `"${problem.attributeName}" of ${nameOf(problem.elementId)}`);
      const more = depending.length - listed.length;
      issues.push({
        type: "node",
        id: depending[0].elementId,
        message: `${depending.length === 1 ? "1 value depends" : `${depending.length} values depend`} on a loop of formulas and ${depending.length === 1 ? "stays" : "stay"} empty: ${listed.join(", ")}${more > 0 ? ` and ${more} more` : ""}.${inLoop.length === 0 ? ` ${loop}` : ""}`,
        relatedNodeIds: dependingIds,
      });
    }
  }
  for (const [cause, members] of Array.from(causes)) {
    const LISTED = 5;
    const listed = members.slice(0, LISTED).map((problem) => `"${problem.attributeName}" of ${nameOf(problem.elementId)}`);
    const more = members.length - listed.length;
    issues.push({
      type: "node",
      id: members[0].elementId,
      message:
        members.length === 1
          ? members[0].message
          : `${members.length} values cannot be calculated: ${cause.replace(/\.$/, "")}. They are ${listed.join(", ")}${more > 0 ? ` and ${more} more` : ""}.`,
      relatedNodeIds: unique(members.map((problem) => problem.elementId)),
    });
  }
  // A loop that an empty value keeps from being calculated (#63): once, saying what it waits for.
  for (const members of Array.from(waitingLoops.values())) {
    const { waitsFor, path } = members[0].waitingLoop!;
    const waits = waitsFor.length > 0 ? waitsFor.join(", ") : "a value";
    issues.push({
      type: "node",
      id: members[0].elementId,
      message:
        members.length === 1
          ? members[0].message
          : `${members.length} values cannot be calculated: they are in a loop of formulas that waits for ${waits}. Give ${waitsFor.length === 1 ? "it" : "them"} a value, or change the formulas, to calculate the loop. Loop: ${path}.`,
      relatedNodeIds: unique(members.map((problem) => problem.elementId)),
    });
  }
  // The root causes (a text in a number) first.
  return [...others, ...issues];
}

/**
 * The attributes that Related Formulas and rules read, as `name:<lowercase
 * name>` or `id:<attribute id>` (references stored as `[attr:<id>]`): the
 * ones an element is silently left out of when it lacks them.
 */
export function readAttributeKeys(
  elements: Array<{ attributes?: Array<{ type?: string; formula?: string }> }>,
  rules: Array<{ expression?: string; condition?: unknown }>,
): Set<string> {
  const keys = new Set<string>();
  const addReferences = (text: string | undefined) => {
    for (const match of (text ?? "").matchAll(/\[([^\]]+)\]/g)) {
      const reference = match[1].trim();
      if (reference.startsWith("attr:")) keys.add(`id:${reference.slice("attr:".length)}`);
      else if (reference) keys.add(`name:${reference.toLowerCase()}`);
    }
  };
  for (const element of elements) {
    for (const attribute of element.attributes ?? []) {
      if (attribute?.type === "related") addReferences(attribute.formula);
    }
  }
  const addConditionAttributes = (value: unknown) => {
    if (Array.isArray(value)) return value.forEach(addConditionAttributes);
    if (!value || typeof value !== "object") return;
    for (const [key, child] of Object.entries(value)) {
      if (key === "attribute" && typeof child === "string" && child.trim()) keys.add(`name:${child.trim().toLowerCase()}`);
      else addConditionAttributes(child);
    }
  };
  for (const rule of rules) {
    addReferences(rule.expression);
    addConditionAttributes(rule.condition);
  }
  return keys;
}

/** A project's graph (all its diagrams) as validation reads a model. */
export function wholeModelOf(graph: RelatedGraph): ValidationModel {
  return {
    nodes: graph.elements.map((element) => ({
      id: element.id,
      type: element.kind,
      data: { label: element.name, typeId: element.typeId },
    })),
    edges: graph.relationships.map((relationship, index) => ({
      id: relationship.id ?? `relationship-${index}`,
      source: relationship.source,
      target: relationship.target,
      edgeType: relationship.kind,
      data: { label: relationship.name, ...(relationship.relationId ? { relationId: relationship.relationId } : {}) },
    })),
  };
}
