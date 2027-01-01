/**
 * Model rules over a diagram's elements: which elements each rule looks at,
 * and what it gives for them (a tag or an issue). Shared by the editor and the
 * server's validate, so that both report the same.
 */
import {
  graphElementOf,
  graphRelationshipOf,
  isOfTargetType,
  RelatedCalculator,
  type GraphElement,
  type RelatedGraph,
  type TypeNames,
  type TypeParents,
} from "./related-formula";
import { getTypeAncestors, type ParentMap } from "./metamodel-inheritance";
import { magicNodeTypeCatalog } from "./metamodel-setup";
import {
  asRuleSeesIt,
  blockerName,
  closestName,
  ruleBlockers,
  ruleConditionOf,
  ruleHolds,
  ruleWitnesses,
  unknownRuleAttributes,
  type RuleBlocker,
} from "./rule-evaluation";
import { lookingIn } from "./closest-name";
import type { Expr } from "./expression";
import { remapRuleIds } from "./rule-text";
import { sameCalculation } from "./same-calculation";
import type { ModelRule, ModelRuleCondition, ModelRuleOutcome, ProjectType } from "./schema";

/** An element of a diagram, as stored or as on the canvas. */
export type RuleNode = { id: string; type?: string | null; data?: unknown };
/** A relationship of a diagram, as stored (`edgeType`) or as on the canvas (`type`). */
export type RuleEdge = { id?: string; source: string; target: string; type?: string | null; edgeType?: string | null; data?: unknown };
type RuleNodeData = { label?: string; description?: string; type?: string; typeId?: string };

export type ModelRuleResult = {
  ruleId: string;
  ruleName: string;
  nodeId: string;
  nodeLabel: string;
  outcome: ModelRuleOutcome;
  message: string;
  /** The related elements that made the rule hold (#176). */
  relatedNodeIds?: string[];
};

export type ModelRuleViolation = ModelRuleResult & {
  severity: "warning" | "error";
};

export type ModelRuleTargetOption = { value: string; label: string };

/** Whether rules are checked on what the project's diagrams show: on elements, not on a metamodel's types (#678). */
export const appliesRules = (projectType: ProjectType | undefined) => projectType === "instance";

export const supportsModelRules = (projectType: ProjectType | undefined) =>
  projectType === "metamodel" || projectType === "instance";

const NODE_TARGET_PREFIX = "node:";

export const getModelRuleNodeTarget = (nodeId: string) =>
  `${NODE_TARGET_PREFIX}${nodeId}`;

/**
 * A referenced metamodel's rule target as a model refers to it. A type the
 * metamodel shows from another metamodel it builds on (`ownerOf` gives that
 * project) belongs to that metamodel: a rule `for Staff member` made in the
 * metamodel that builds on it looks at Staff member elements.
 */
const canonicalRuleTarget = (target: string | undefined, projectId: number, ownerOf?: (nodeId: string) => number | undefined) => {
  if (!target?.startsWith(NODE_TARGET_PREFIX)) return target;
  const nodeId = target.slice(NODE_TARGET_PREFIX.length);
  return `${NODE_TARGET_PREFIX}mm:${ownerOf?.(nodeId) ?? projectId}:${nodeId}`;
};

const canonicalizeCondition = (
  condition: ModelRuleCondition,
  projectId: number,
  ownerOf?: (nodeId: string) => number | undefined,
): ModelRuleCondition =>
  condition.kind === "group"
    ? { ...condition, conditions: condition.conditions.map((child) => canonicalizeCondition(child, projectId, ownerOf)) } as ModelRuleCondition
    : { ...condition, targetType: canonicalRuleTarget(condition.targetType, projectId, ownerOf) };

export const canonicalizeReferencedModelRule = (
  rule: ModelRule,
  projectId: number,
  viewId: number,
  ownerOf?: (nodeId: string) => number | undefined,
): ModelRule => ({
  ...rule,
  id: `mm:${projectId}:${viewId}:${rule.id}`,
  targetType: canonicalRuleTarget(rule.targetType, projectId, ownerOf) ?? "all",
  condition: rule.condition ? canonicalizeCondition(rule.condition, projectId, ownerOf) : undefined,
  // The types its text names are the metamodel's: as a model refers to them.
  ...(rule.expression !== undefined
    ? { expression: remapRuleIds(rule.expression, { type: (target) => canonicalRuleTarget(target, projectId, ownerOf) ?? target }) }
    : {}),
});

/** Where a rule is stored: the diagram, and its place in that diagram's list. */
export type RulePlace = { viewId: number; index: number };
export type PlacedModelRule = { rule: ModelRule; places: RulePlace[] };

/** What a rule says, without its id: two rules alike in this are one. */
const ruleContent = ({ name, enabled, targetType, check, severity, condition, expression, outcome }: ModelRule) =>
  JSON.stringify([name, enabled, targetType, check, severity, condition, expression, outcome]);

/**
 * The rules of a model (#530): those of all its diagrams, each once. A rule
 * is stored with the diagram it was written in and applies to the whole
 * model. The same rule written into several diagrams, as was needed before,
 * is one rule with several places. Different rules that share an id (copies
 * changed since) are told apart by the diagram's id behind it.
 */
export function placedModelRules(diagrams: Array<{ id: number; modelRules?: ModelRule[] | null }>): PlacedModelRule[] {
  const byContent = new Map<string, PlacedModelRule>();
  const ids = new Set<string>();
  for (const { id: viewId, modelRules } of diagrams) {
    (Array.isArray(modelRules) ? modelRules : []).forEach((rule, index) => {
      const content = ruleContent(rule);
      const known = byContent.get(content);
      if (known) {
        known.places.push({ viewId, index });
        return;
      }
      let id = rule.id;
      for (let copy = 1; ids.has(id); copy += 1) id = `${rule.id}~${viewId}${copy > 1 ? `.${copy}` : ""}`;
      ids.add(id);
      byContent.set(content, { rule: id === rule.id ? rule : { ...rule, id }, places: [{ viewId, index }] });
    });
  }
  return Array.from(byContent.values());
}

export const modelRulesOf = (diagrams: Parameters<typeof placedModelRules>[0]): ModelRule[] =>
  placedModelRules(diagrams).map(({ rule }) => rule);

/** A metamodel's type as a model refers to it: `mm:<project>:<type>`, also behind `node:`. */
export function metamodelTypeRef(target: string): { projectId: number; typeId: string } | null {
  const match = /^(?:node:)?mm:(\d+):(.+)$/.exec(target);
  return match ? { projectId: Number(match[1]), typeId: match[2] } : null;
}

/**
 * Whether an element of the diagram is of the type a rule looks at: that
 * type, or (with `parents`, from the metamodels) a type that specializes it.
 */
export const nodeMatchesTarget = (node: RuleNode, targetType?: string, parents?: TypeParents, typeNames?: TypeNames) => {
  const data = node.data as RuleNodeData | undefined;
  return isOfTargetType({ id: node.id, type: data?.type ?? "", typeId: data?.typeId }, targetType ?? "all", parents, typeNames);
};

const evaluateLegacyRule = (
  rule: ModelRule,
  nodes: RuleNode[],
  edges: RuleEdge[],
  parents?: TypeParents,
  typeNames?: TypeNames,
): ModelRuleResult[] => {
  if (!rule.check) return [];
  const targets = nodes.filter((node) => nodeMatchesTarget(node, rule.targetType, parents, typeNames));
  const connectedIds = new Set(edges.flatMap((edge) => [edge.source, edge.target]));
  const duplicateNames = new Set<string>();
  if (rule.check === "duplicate-name") {
    const counts = new Map<string, number>();
    targets.forEach((node) => {
      const name = String((node.data as RuleNodeData | undefined)?.label ?? "").trim().toLocaleLowerCase();
      if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
    });
    counts.forEach((count, name) => { if (count > 1) duplicateNames.add(name); });
  }
  return targets.flatMap((node) => {
    const data = node.data as RuleNodeData | undefined;
    const nodeLabel = data?.label?.trim() || "Unnamed element";
    const failed = rule.check === "missing-name"
      ? !data?.label?.trim()
      : rule.check === "missing-description"
        ? !data?.description?.trim()
        : rule.check === "duplicate-name"
          ? duplicateNames.has(nodeLabel.toLocaleLowerCase())
          : !connectedIds.has(node.id);
    if (!failed) return [];
    const reason = rule.check === "missing-name" ? "has no name"
      : rule.check === "missing-description" ? "has no description"
        : rule.check === "duplicate-name" ? "uses a duplicate name" : "has no connections";
    const outcome: ModelRuleOutcome = { kind: "issue", severity: rule.severity ?? "warning" };
    return [{ ruleId: rule.id, ruleName: rule.name, nodeId: node.id, nodeLabel, outcome, message: `${nodeLabel} ${reason}.` }];
  });
};

/** The graph of the open diagram alone, for when the project's is not known. */
export const diagramGraph = (nodes: RuleNode[], edges: RuleEdge[]): RelatedGraph => ({
  elements: nodes.map(graphElementOf),
  relationships: edges.map((edge) => graphRelationshipOf({ ...edge, edgeType: edge.edgeType ?? edge.type })),
});

// One calculator per graph: the views that show rule results, and Validate's
// checks after the rules, evaluate the same graph.
const calculators = new WeakMap<RelatedGraph, RelatedCalculator>();
export const calculatorFor = (graph: RelatedGraph) => {
  let calculator = calculators.get(graph);
  if (!calculator) {
    calculator = new RelatedCalculator(graph);
    calculators.set(graph, calculator);
  }
  return calculator;
};

/**
 * The calculator of a graph, taken over from one of these earlier graphs when
 * nothing that is calculated can differ. Storing the results in the elements
 * gives a new graph, and following stocks over time once more for it takes
 * seconds in a large model (#593).
 */
export const calculatorAfter = (graph: RelatedGraph, earlier: Iterable<RelatedGraph>): RelatedCalculator => {
  if (!calculators.has(graph)) {
    for (const before of earlier) {
      const known = calculators.get(before);
      // What it did so far counts towards its limit: one handed on for long enough would reach it.
      if (!known || known.work.spent > known.work.limit / 2 || !sameCalculation(before, graph)) continue;
      calculators.set(graph, known);
      break;
    }
  }
  return calculatorFor(graph);
};

/** A rule's condition, or an Error when its text cannot be read. */
export const readRuleCondition = (rule: ModelRule): Expr | null | Error => {
  try {
    return ruleConditionOf(rule);
  } catch (error) {
    return error as Error;
  }
};

/** A rule's condition for each entry of the list whose values it reads; once, when it reads none. */
export const conditionsOf = (condition: Expr | null, element: GraphElement, calculator: RelatedCalculator): Array<{ entry: string | null; condition: Expr | null }> =>
  condition ? calculator.conditionsFor(element, condition) : [{ entry: null, condition }];

/** The entries a rule holds for, to end a sentence with: " for N2 and NH3". */
function entriesText(held: Array<{ entry: string | null }>): string {
  const names = held.flatMap(({ entry }) => entry ?? []);
  if (names.length === 0) return "";
  const LISTED = 5;
  const shown = names.length > LISTED ? [...names.slice(0, LISTED), `${names.length - LISTED} more`] : names;
  return ` for ${shown.length === 1 ? shown[0] : `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`}`;
}

/**
 * What the rules give for the open diagram's elements. Their relationships
 * are the project's (`graph`: the saved project with the open diagram as it
 * is now), as Related Formulas see them; without it, the open diagram's.
 */
export function evaluateModelRuleResults(
  rules: ModelRule[],
  nodes: RuleNode[],
  edges: RuleEdge[],
  graph?: RelatedGraph | null,
): ModelRuleResult[] {
  let calculator: RelatedCalculator | null = null;
  const calculate = () => (calculator ??= calculatorFor(graph ?? diagramGraph(nodes, edges)));
  return rules.filter((rule) => rule.enabled).flatMap((rule) => {
    if (rule.check || !rule.outcome) return evaluateLegacyRule(rule, nodes, edges, graph?.typeParents, graph?.typeNames);
    const condition = readRuleCondition(rule);
    // A rule whose text cannot be read gives nothing (the panel says why).
    if (condition instanceof Error) return [];
    return nodes.filter((node) => nodeMatchesTarget(node, rule.targetType, graph?.typeParents, graph?.typeNames)).flatMap((node): ModelRuleResult[] => {
      // Given up, no rule holds any more; modelRuleIssues says so.
      if (condition && calculate().work.usedUp) return [];
      const element = asRuleSeesIt(calculate().element(node.id) ?? graphElementOf(node), rule.targetType, condition, graph);
      // A rule about an attribute with a value for each entry of a list is looked at for each (#473).
      const held = conditionsOf(condition, element, calculate()).filter((each) => ruleHolds(each.condition, element, calculate()));
      if (held.length === 0) return [];
      const entries = entriesText(held);
      const data = node.data as RuleNodeData | undefined;
      const nodeLabel = data?.label?.trim() || "Unnamed element";
      if (rule.outcome!.kind === "tag") {
        const message = `${nodeLabel} gets the tag “${rule.outcome!.label}”${entries}.`;
        return [{ ruleId: rule.id, ruleName: rule.name, nodeId: node.id, nodeLabel, outcome: rule.outcome!, message }];
      }
      const custom = rule.outcome!.message?.trim();
      const base = custom ? `${nodeLabel}: ${custom.replace(/\.$/, "")}${entries}.` : `${nodeLabel} matches this condition${entries}.`;
      // An issue names the related elements that made it hold, with the values compared (#176).
      const witnesses = Array.from(
        new Map(held.flatMap((each) => ruleWitnesses(each.condition, element, calculate())).map((witness) => [witness.id, witness] as const).reverse()).values(),
      ).reverse();
      if (witnesses.length === 0) {
        return [{ ruleId: rule.id, ruleName: rule.name, nodeId: node.id, nodeLabel, outcome: rule.outcome!, message: custom && !entries ? `${nodeLabel}: ${custom}` : base }];
      }
      const LISTED = 3;
      const listed = witnesses
        .slice(0, LISTED)
        .map((witness) => (witness.values.length > 0 ? `${witness.name} (${witness.values.join(", ")})` : witness.name))
        .join("; ");
      const more = witnesses.length > LISTED ? `; and ${witnesses.length - LISTED} more` : "";
      return [{
        ruleId: rule.id,
        ruleName: rule.name,
        nodeId: node.id,
        nodeLabel,
        outcome: rule.outcome!,
        message: `${base} Because of ${listed}${more}.`,
        relatedNodeIds: witnesses.map((witness) => witness.id),
      }];
    });
  });
}

export function evaluateModelRules(
  rules: ModelRule[],
  nodes: RuleNode[],
  edges: RuleEdge[],
  graph?: RelatedGraph | null,
): ModelRuleViolation[] {
  return evaluateModelRuleResults(rules, nodes, edges, graph).flatMap((result) =>
    result.outcome.kind === "issue"
      ? [{ ...result, severity: result.outcome.severity }]
      : [],
  );
}

/**
 * What the rules report, over the time spans of the model's balance spaces
 * too: a rule about a value that changes over a span is looked at at every
 * moment of it, and reports the first at which it holds. Everything else, and
 * the diagram, is looked at once, with stocks as they are at the end.
 */
function rulesOverTime(rules: ModelRule[], nodes: RuleNode[], edges: RuleEdge[], graph?: RelatedGraph | null): ModelRuleViolation[] {
  const atEnd = evaluateModelRules(rules, nodes, edges, graph);
  if (!graph?.spaces?.some((space) => space.time)) return atEnd;
  const calculator = calculatorFor(graph);
  const keyOf = (ruleId: string, nodeId: string) => `${ruleId}\u0000${nodeId}`;
  const found = new Map<string, ModelRuleViolation>();
  const watched = rules
    .filter((rule) => rule.enabled && !rule.check && rule.outcome?.kind === "issue")
    .flatMap((rule) => {
      const condition = readRuleCondition(rule);
      if (condition instanceof Error) return [];
      return nodes
        .filter((node) => nodeMatchesTarget(node, rule.targetType, graph.typeParents, graph.typeNames))
        .map((node) => ({ rule, condition, node }));
    });
  const moving = new Set(
    Array.from(
      calculator.overMoments(
        watched,
        ({ condition, node }) => {
          const element = calculator.element(node.id) ?? graphElementOf(node);
          return conditionsOf(condition, element, calculator).some((each) => ruleHolds(each.condition, element, calculator));
        },
        ({ rule, node }, moment) => {
          const [violation] = evaluateModelRules([rule], [node], edges, graph);
          if (!violation) return false;
          found.set(keyOf(rule.id, node.id), { ...violation, message: `${moment}, ${violation.message}` });
          return true;
        },
      ),
      ({ rule, node }) => keyOf(rule.id, node.id),
    ),
  );
  return [...atEnd.filter((violation) => !moving.has(keyOf(violation.ruleId, violation.nodeId))), ...Array.from(found.values())];
}

/**
 * The issues Validate lists for the rules: one per element a rule with an
 * issue outcome reports. In a model, a rule from a metamodel (`inherited`) is
 * a "Metamodel rule", the model's own a "Model rule".
 *
 * A metamodel's rules are for the elements of its models. Its types have no
 * values or relationships of their own, so there the rules are not applied
 * (`appliesRules`), only read: one that names an attribute there is not says so (#678).
 */
export function modelRuleIssues(
  rules: ModelRule[],
  nodes: RuleNode[],
  edges: RuleEdge[],
  graph: RelatedGraph | null | undefined,
  options: { projectType: "metamodel" | "instance"; inheritedRuleIds?: ReadonlySet<string> },
): Array<{ type: "node"; id: string; message: string; relatedNodeIds?: string[] }> {
  const prefix = (rule: { id: string; name: string }) =>
    options.projectType === "metamodel"
      ? `${rule.name}: `
      : `${options.inheritedRuleIds?.has(rule.id) ? "Metamodel rule" : "Model rule"} · ${rule.name}: `;
  if (!appliesRules(options.projectType)) return misspeltRuleIssues(rules, nodes, edges, graph, prefix, true);
  const issues: Array<{ type: "node"; id: string; message: string; relatedNodeIds?: string[] }> = rulesOverTime(rules, nodes, edges, graph).map(
    (violation) => ({
      type: "node",
      id: violation.nodeId,
      message: `${prefix({ id: violation.ruleId, name: violation.ruleName })}${violation.message}`,
      ...(violation.relatedNodeIds ? { relatedNodeIds: [violation.nodeId, ...violation.relatedNodeIds] } : {}),
    }),
  );
  // One issue per rule and the values it cannot read (#132): a type's formula
  // that cannot be calculated would otherwise give a line for every element.
  const groups = new Map<string, Array<ReturnType<typeof uncheckedRuleElements>[number]>>();
  for (const blocked of uncheckedRuleElements(rules, nodes, edges, graph)) {
    const reads = Array.from(new Set(blocked.blockers.map((blocker) => blockerName(blocker).toLowerCase()))).sort().join("\u0000");
    const key = `${blocked.rule.id}\u0001${reads}`;
    groups.set(key, [...(groups.get(key) ?? []), blocked]);
  }
  for (const members of Array.from(groups.values())) {
    const first = members[0];
    const reads = members.length === 1
      ? first.blockers
          .map((blocker) => `${blockerName(blocker)} of ${blocker.ownerName}${blocker.why ? ` (${blocker.why})` : ""}`)
          .join(", ")
      : readsOfSeveral(members.flatMap((member) => member.blockers));
    const hint = /None of the related elements has a value|has no value yet/.test(reads)
      ? " Give the missing value, or let the formula leave out related elements without one (`where [attribute] is set`)."
      : "";
    // An attribute that is not there (Same as, #382) has said so already.
    const cannot = members.every((member) => member.blockers.every((blocker) => blocker.absent)) ? "" : ", which cannot be calculated";
    if (members.length === 1) {
      issues.push({
        type: "node",
        id: first.nodeId,
        message: `${prefix(first.rule)}could not be checked for ${first.nodeLabel}: it reads ${reads}${cannot}.${hint}`,
      });
      continue;
    }
    const LISTED = 5;
    const names = members.slice(0, LISTED).map((member) => member.nodeLabel).join(", ");
    const more = members.length > LISTED ? ` and ${members.length - LISTED} more` : "";
    issues.push({
      type: "node",
      id: first.nodeId,
      message: `${prefix(first.rule)}could not be checked for ${members.length} elements (${names}${more}): they read ${reads}${cannot}.${hint}`,
      relatedNodeIds: members.map((member) => member.nodeId),
    });
  }
  // Silence would read as if no rule held.
  const given = graph && nodes.length > 0 && calculatorFor(graph).work.usedUp;
  if (given && rules.some((rule) => rule.enabled && !rule.check && rule.outcome)) {
    issues.push({ type: "node", id: nodes[0].id, message: "The rules were not checked for every element: the model takes too much calculation. Use fewer rules, or rules with fewer comparisons, or give each rule the type it is for." });
  }
  issues.push(...misspeltRuleIssues(rules, nodes, edges, graph, prefix));
  return issues;
}

/**
 * Rules whose target is no element type (#400): a relationship's name, a
 * misspelt type, a type that was deleted. Such a rule looks at nothing and
 * reports nothing, as if all were well. A type of the metamodels that has no
 * elements yet is fine. One issue per rule, on the first element.
 */
export function unknownRuleTargetIssues(
  rules: ModelRule[],
  graph: RelatedGraph,
  options: { firstNodeId?: string; relationNames?: Iterable<string | undefined> },
): Array<{ type: "node"; id: string; message: string }> {
  const { firstNodeId } = options;
  // Without a metamodel's types there is nothing to compare with.
  if (firstNodeId === undefined || !graph.typeNames || graph.typeNames.size === 0) return [];
  const lower = (name: string | undefined) => (name ?? "").trim().toLowerCase();
  const kinds = new Set(magicNodeTypeCatalog.flatMap((kind) => [kind.id, kind.label, kind.builtInTypeId].map(lower)));
  const typeNames = new Set(Array.from(graph.typeNames.values(), lower));
  const relationNames = new Set([...Array.from(options.relationNames ?? []), ...graph.relationships.map((relationship) => relationship.name)].map(lower));
  return rules.flatMap((rule) => {
    const target = rule.targetType?.trim();
    if (!rule.enabled || !target || target === "all") return [];
    const byId = target.startsWith(NODE_TARGET_PREFIX);
    const id = byId ? target.slice(NODE_TARGET_PREFIX.length) : target;
    if (graph.typeNames!.has(id) || kinds.has(lower(id)) || (!byId && typeNames.has(lower(id)))) return [];
    if (graph.elements.some((element) => isOfTargetType(element, target, graph.typeParents, graph.typeNames))) return [];
    const suggestion = byId ? null : closestName(id, graph.typeNames!.values(), lookingIn(graph.elements));
    const why = byId
      ? "looks at a type that no longer exists: it checks nothing. Choose its type again."
      : relationNames.has(lower(id))
        ? `is for "${id}", which is a relationship: it checks nothing. A rule is about elements: put it on the type at one end, and count or read the relationships there.`
        : `is for "${id}", which is no type of the metamodel${suggestion ? ` (did you mean "${suggestion}"?)` : ""}: it checks nothing.`;
    return [{ type: "node" as const, id: firstNodeId, message: `Rule "${rule.name}" ${why}` }];
  });
}

/** A metamodel's types, each with the attributes of the types it specializes. */
function withInheritedAttributes(graph: RelatedGraph): RelatedGraph {
  const parents = graph.typeParents as ParentMap | undefined;
  if (!parents || parents.size === 0) return graph;
  const byId = new Map(graph.elements.map((element) => [element.id, element]));
  return {
    ...graph,
    elements: graph.elements.map((element) => ({
      ...element,
      attributes: Array.from(new Set([element.id, ...Array.from(getTypeAncestors(element.id, parents))])).flatMap((id) => byId.get(id)?.attributes ?? []),
    })),
  };
}

/**
 * One issue per rule that reads an attribute no element it looks at has
 * (#215): a misspelt `[reliabilty] < [threshold]` never holds, so the rule passed silently. It
 * stands on the rule's first element in the diagram.
 */
function misspeltRuleIssues(
  rules: ModelRule[],
  nodes: RuleNode[],
  edges: RuleEdge[],
  graph: RelatedGraph | null | undefined,
  prefix: (rule: { id: string; name: string }) => string,
  /** The elements are a metamodel's types: each has the attributes of the types it specializes too. */
  ofTypes = false,
): Array<{ type: "node"; id: string; message: string }> {
  const drawn = graph ?? diagramGraph(nodes, edges);
  const model = ofTypes ? withInheritedAttributes(drawn) : drawn;
  return rules
    .filter((rule) => rule.enabled && !rule.check && rule.outcome)
    .flatMap((rule) => {
      const condition = readRuleCondition(rule);
      if (condition instanceof Error || !condition) return [];
      const first = nodes.find((node) => nodeMatchesTarget(node, rule.targetType, graph?.typeParents, graph?.typeNames));
      if (!first) return [];
      const ofType = (parents: TypeParents | undefined) =>
        model.elements.filter((element) => isOfTargetType(element, rule.targetType ?? "all", parents, graph?.typeNames));
      // The type's own elements tell; those of a Same as type have its attributes under other names.
      const own = ofType(graph?.generalizations ?? graph?.typeParents);
      const targets = own.length > 0 ? own : ofType(graph?.typeParents).map((element) => asRuleSeesIt(element, rule.targetType, condition, graph));
      const unknown = unknownRuleAttributes(condition, targets.length > 0 ? targets : [graphElementOf(first)], model);
      if (unknown.length === 0) return [];
      const firstData = first.data as RuleNodeData | undefined;
      const typeName = (ofTypes ? firstData?.label : firstData?.type)?.trim();
      const whose = (related: boolean) =>
        related ? "no element or relationship of the model has" : rule.targetType && rule.targetType !== "all" && typeName ? `no ${typeName} has` : "no element it looks at has";
      const parts = unknown.map((entry) => `[${entry.name}], which ${whose(entry.related)}${entry.suggestion ? ` (did you mean [${entry.suggestion}]?)` : ""}`);
      return [{
        type: "node" as const,
        id: first.id,
        message: `${prefix(rule)}reads ${parts.join(", and ")}: it compares nothing there. Check the name in the rule.`,
      }];
    });
}

/**
 * What several elements' rule reads that cannot be calculated, once: each
 * value by name, and why, with the element's own name left out of the why
 * (`"spare price" has no value yet`) so that the same cause reads once.
 */
function readsOfSeveral(blockers: RuleBlocker[]): string {
  const byName = new Map<string, { name: string; whys: Set<string> }>();
  for (const blocker of blockers) {
    const name = blockerName(blocker);
    const key = name.toLowerCase();
    const entry = byName.get(key) ?? { name, whys: new Set<string>() };
    const why = blocker.why.split(` of ${blocker.ownerName} `).join(" ").split(` of ${blocker.ownerName}`).join("");
    if (why) entry.whys.add(why);
    byName.set(key, entry);
  }
  return Array.from(byName.values())
    .map(({ name, whys }) => {
      const listed = Array.from(whys);
      if (listed.length === 0) return name;
      const shown = listed.slice(0, 2).join("; ");
      const more = listed.length > 2 ? `; and ${listed.length - 2} other reasons` : "";
      return `${name} (${shown}${more})`;
    })
    .join(", ");
}

/**
 * Elements a rule could not be checked for (#151): the rule does not hold,
 * but only because a calculated value it reads, or a calculation of its own
 * (#456), has no result. Without this, the element is silently not checked.
 */
export function uncheckedRuleElements(
  rules: ModelRule[],
  nodes: RuleNode[],
  edges: RuleEdge[],
  graph?: RelatedGraph | null,
): Array<{ rule: ModelRule; nodeId: string; nodeLabel: string; blockers: RuleBlocker[] }> {
  let calculator: RelatedCalculator | null = null;
  const calculate = () => (calculator ??= calculatorFor(graph ?? diagramGraph(nodes, edges)));
  return rules
    .filter((rule) => rule.enabled && !rule.check && rule.outcome)
    .flatMap((rule) => {
      const condition = readRuleCondition(rule);
      if (condition instanceof Error || !condition) return [];
      return nodes
        .filter((node) => nodeMatchesTarget(node, rule.targetType, graph?.typeParents, graph?.typeNames))
        .flatMap((node) => {
          if (calculate().work.usedUp) return [];
          const element = asRuleSeesIt(calculate().element(node.id) ?? graphElementOf(node), rule.targetType, condition, graph);
          const blockers = conditionsOf(condition, element, calculate()).flatMap((each) =>
            ruleHolds(each.condition, element, calculate()) ? [] : ruleBlockers(each.condition, element, calculate()),
          );
          if (blockers.length === 0) return [];
          const nodeLabel = (node.data as RuleNodeData | undefined)?.label?.trim() || "Unnamed element";
          return [{ rule, nodeId: node.id, nodeLabel, blockers }];
        });
    });
}
