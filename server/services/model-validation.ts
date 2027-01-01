import { readBalanceSpaces } from "@shared/balance-spaces";
import { duplicateValueIssues } from "@shared/unique-values";
import { outOfRangeIssues, outOfRangeRelationshipIssues, rangeUnitIssues, type RangeCheckAttribute } from "@shared/attribute-range";
import { storage } from "../storage";
import { isMagicNodeType, isTypeLevelRelationType, magicNodeTypeCatalog } from "@shared/metamodel-setup";
import { modelRuleSchema, type ModelRule, type Project, type FlowNodeWithPosition, type FlowEdge } from "@shared/schema";
import { qualifiedTypeId, typeParentMap } from "@shared/metamodel-inheritance";
import { invalidCheckIssues, requirementCheckIssues } from "@shared/requirement-check-issues";
import {
  formulaLoopIssues,
  balanceSpaceIssues,
  formulaUnitIssues,
  invalidFormulaIssues,
  listEntryIssues,
  relationshipFormulaIssues,
  readAttributeKeys,
  unevenShareIssues,
  unmatchedAggregateIssues,
  validateInstanceModel,
  wholeModelOf,
  type KnownNames,
  type ValidationAttribute,
  type ValidationIssue,
  type ValidationTypeNode,
  type ValidationRelationEdge,
} from "@shared/model-validation";
import { calculatorFor, canonicalizeReferencedModelRule, modelRuleIssues, modelRulesOf, unknownRuleTargetIssues } from "@shared/model-rules";
import {
  graphElementOf,
  graphFromFlows,
  graphRelationshipOf,
  linkRelationships,
  metamodelRelationsOf,
  type RelatedGraph,
} from "@shared/related-formula";
import { metamodelKnowledge, valueListsOf } from "./relationship-links";
import { redefinedAttributeIssues } from "@shared/attribute-redefinition";
import { unknownKindIssues } from "@shared/attribute-kinds";
import { comparisonAdviceIssues } from "@shared/comparison-advice";
import { issuesByName } from "@shared/issue-names";
import { ruleRelationshipIssues } from "@shared/unknown-relationships";
import { unmatchedNameIssues } from "@shared/unmatched-name-advice";
import { fittingTypes } from "@shared/same-as";
import { uncountedElementIssues } from "@shared/counted-elements";
import { inheritedAttributes } from "@shared/type-attributes";
import { unknownIconIssues } from "@shared/icon-check";
import { readProjectSymbols } from "@shared/symbols";
import { unfoldAttributes, type ValueList } from "@shared/value-lists";

/** An element or type as the range check reads it: its stored attributes. */
const rangeCheckElementOf = (lists: ValueList[]) => (node: { id: string; data?: unknown }) => ({
  id: node.id,
  attributes: unfoldAttributes(graphElementOf(node).attributes, lists) as RangeCheckAttribute[],
});

/** A relationship as the range check reads it (#353). */
const rangeCheckRelationshipOf = (lists: ValueList[]) => (edge: FlowEdge) => ({
  id: edge.id,
  source: edge.source,
  target: edge.target,
  name: graphRelationshipOf(edge).name,
  attributes: unfoldAttributes(graphRelationshipOf(edge).attributes ?? [], lists) as RangeCheckAttribute[],
});

/** The relationships of a diagram as the attribute kind check reads them. */
const relationshipKindsOf = (edges: FlowEdge[]) => edges.map((edge) => ({ ...graphRelationshipOf(edge), id: edge.id }));

/** The rules that can be read. */
const readableRules = (rules: unknown): ModelRule[] =>
  (Array.isArray(rules) ? rules : []).flatMap((candidate) => {
    const parsed = modelRuleSchema.safeParse(candidate);
    return parsed.success ? [parsed.data] : [];
  });

/** A diagram's own rules. */
const rulesOf = (view: { modelRules?: unknown }) => readableRules(view.modelRules);

/** The rules written in a model, which apply to all its diagrams (#530). */
const rulesOfModel = async (projectId: number) => readableRules(modelRulesOf(await storage.getViews(projectId)));

/** The custom symbols a project's elements can show: its own and its metamodels' (#57). */
async function symbolIdsOf(project: Pick<Project, "symbols" | "referencedMetamodels">): Promise<Set<string>> {
  const ids = new Set(readProjectSymbols(project.symbols).map((symbol) => symbol.id));
  const seen = new Set<number>();
  const queue = [...((project.referencedMetamodels as number[] | null) ?? [])];
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const metamodel = await storage.getProject(id);
    if (!metamodel) continue;
    readProjectSymbols(metamodel.symbols).forEach((symbol) => ids.add(symbol.id));
    queue.push(...((metamodel.referencedMetamodels as number[] | null) ?? []));
  }
  return ids;
}

/** The built-in types (one per kind) that a model without a metamodel can use, as the editor offers them. */
const DEFAULT_INSTANCE_TYPE_NODES: ValidationTypeNode[] = magicNodeTypeCatalog.map((kind) => ({
  id: kind.builtInTypeId,
  label: kind.label,
}));

const attributesOf = (data: Record<string, unknown>): ValidationAttribute[] =>
  Array.isArray(data.attributes) ? (data.attributes as ValidationAttribute[]) : [];

function nodeTypeNodesAndParents(nodes: FlowNodeWithPosition[]) {
  const partDefNodes = nodes.filter((n) => isMagicNodeType(n.type));
  const typeNodes: ValidationTypeNode[] = [];
  const typeParents: { id: string; data?: { typeId?: string | null } }[] = [];
  partDefNodes.forEach((n) => {
    const data = (n.data ?? {}) as Record<string, unknown>;
    const label = typeof data.label === "string" ? data.label : undefined;
    if (label) {
      typeNodes.push({
        id: n.id,
        label,
        ...(data.abstract === true ? { abstract: true } : {}),
        attributes: attributesOf(data),
        nodeType: n.type,
      });
    }
    typeParents.push({ id: n.id, data: { typeId: data.typeId as string | undefined } });
  });
  return { partDefNodes, typeNodes, typeParents };
}

const multiplicityOf = (data: unknown) => {
  const value = ((data ?? {}) as Record<string, unknown>).multiplicity;
  return typeof value === "string" ? value : undefined;
};

function localRelationEdges(
  edges: FlowEdge[],
  partDefNodeIds: Set<string>,
): ValidationRelationEdge[] {
  return edges
    .filter((e) => partDefNodeIds.has(e.source) && partDefNodeIds.has(e.target))
    .map((e) => ({
      id: e.id,
      sourceTypeId: e.source,
      targetTypeId: e.target,
      edgeType: e.edgeType || "association",
      label: ((e.data ?? {}) as Record<string, unknown>).label as string | undefined,
      multiplicity: multiplicityOf(e.data),
    }));
}

// Resolves the metamodel graph (available types + allowed relations,
// including "generalization" edges used for inheritance) that a given
// instance project's models are validated against. Ports the fan-out in
// useMetamodelParts.ts: fall back to partdef-typed nodes local to the
// project's own views when no metamodel is referenced, otherwise walk the
// referencedMetamodels graph (BFS over nested references) and load each
// referenced project's views via storage.getFlow.
//
// `project.id` may be null to resolve what a consumer of the referenced
// metamodels sees, without any local types (used for metamodel patterns).
export async function resolveMetamodel(
  project: Pick<Project, "projectType" | "referencedMetamodels"> & { id: number | null },
): Promise<{
  typeNodes: ValidationTypeNode[];
  relationEdges: ValidationRelationEdge[];
  typeParents: { id: string; data?: { typeId?: string | null } }[];
  /** The rules of the referenced metamodels' diagrams, as a model refers to their types. */
  modelRules: ModelRule[];
}> {
  const referencedMetamodelIds = Array.isArray(project.referencedMetamodels)
    ? project.referencedMetamodels
    : [];

  const ownViews = project.id === null ? [] : await storage.getViews(project.id);
  const ownNodesById = new Map<string, FlowNodeWithPosition>();
  const ownEdges: FlowEdge[] = [];
  const ownFlows = await storage.getFlows(ownViews.map((view) => view.id));
  for (const flow of Array.from(ownFlows.values())) {
    flow.nodes.forEach((n) => ownNodesById.set(n.id, n));
    ownEdges.push(...flow.edges);
  }
  const { partDefNodes, typeNodes, typeParents } = nodeTypeNodesAndParents(
    Array.from(ownNodesById.values()),
  );
  const partDefNodeIds = new Set(partDefNodes.map((n) => n.id));
  const relationEdges = localRelationEdges(ownEdges, partDefNodeIds);

  if (referencedMetamodelIds.length === 0) {
    const withDefaults =
      project.projectType === "instance"
        ? [...DEFAULT_INSTANCE_TYPE_NODES, ...typeNodes]
        : typeNodes;
    return { typeNodes: withDefaults, relationEdges, typeParents, modelRules: [] };
  }

  const metamodelIdsToLoad = new Set<number>();
  const queue = [...referencedMetamodelIds];
  while (queue.length > 0) {
    const nextId = queue.shift();
    if (!nextId || metamodelIdsToLoad.has(nextId)) continue;
    metamodelIdsToLoad.add(nextId);
    const mmProject = await storage.getProject(nextId);
    if (!mmProject) continue;
    const nested = Array.isArray(mmProject.referencedMetamodels)
      ? mmProject.referencedMetamodels
      : [];
    nested.forEach((id) => {
      if (!metamodelIdsToLoad.has(id)) queue.push(id);
    });
  }

  const allTypeNodes = [...typeNodes];
  const allTypeParents = [...typeParents];
  const allRelationEdges = [...relationEdges];
  const modelRules: ModelRule[] = [];

  for (const mmId of Array.from(metamodelIdsToLoad)) {
    const mmViews = await storage.getViews(mmId);
    const mmFlows = await storage.getFlows(mmViews.map((view) => view.id));
    for (const view of mmViews) {
      const flow = mmFlows.get(view.id)!;
      // A type shown from a metamodel this one builds on belongs to that one.
      const shownFrom = new Map(flow.nodes.flatMap((n) => (typeof n.projectId === "number" ? [[n.id, n.projectId] as const] : [])));
      for (const candidate of Array.isArray(view.modelRules) ? view.modelRules : []) {
        const parsed = modelRuleSchema.safeParse(candidate);
        if (parsed.success) modelRules.push(canonicalizeReferencedModelRule(parsed.data, mmId, view.id, (id) => shownFrom.get(id)));
      }
      const canonicalIdByRawId = new Map<string, string>();
      const nodeProjectIdByRawId = new Map<string, number>();

      const mmPartDefs = flow.nodes
        .filter((n) => isMagicNodeType(n.type))
        .map((n) => {
          const ownerProjectId =
            typeof n.projectId === "number" ? n.projectId : mmId;
          const id = `mm:${ownerProjectId}:${n.id}`;
          canonicalIdByRawId.set(n.id, id);
          nodeProjectIdByRawId.set(n.id, ownerProjectId);
          const rawData = (n.data ?? {}) as Record<string, unknown>;
          const rawTypeId = rawData.typeId as string | undefined;
          const mappedTypeId = rawTypeId ? qualifiedTypeId(rawTypeId, ownerProjectId) : undefined;
          const label = rawData.label as string | undefined;
          if (!label) return null;
          return {
            id,
            label,
            typeId: mappedTypeId,
            // Models use the types that specialize an abstract type, as in the editor (#318).
            ...(rawData.abstract === true ? { abstract: true } : {}),
            attributes: attributesOf(rawData),
            nodeType: n.type,
          };
        })
        .filter((def) => def !== null);

      allTypeNodes.push(
        ...mmPartDefs.map((d) => ({
          id: d.id,
          label: d.label,
          ...(d.abstract ? { abstract: true } : {}),
          attributes: d.attributes,
          nodeType: d.nodeType,
        })),
      );
      allTypeParents.push(
        ...mmPartDefs.map((d) => ({ id: d.id, data: { typeId: d.typeId } })),
      );

      const mmRelationEdges = flow.edges
        .filter((e) => canonicalIdByRawId.has(e.source) && canonicalIdByRawId.has(e.target))
        .map((e) => {
          const sourceProjectId = nodeProjectIdByRawId.get(e.source) ?? mmId;
          const targetProjectId = nodeProjectIdByRawId.get(e.target) ?? mmId;
          return {
            id: e.id,
            sourceTypeId: `mm:${sourceProjectId}:${e.source}`,
            targetTypeId: `mm:${targetProjectId}:${e.target}`,
            edgeType: e.edgeType || "association",
            label: ((e.data ?? {}) as Record<string, unknown>).label as string | undefined,
            multiplicity: multiplicityOf(e.data),
          };
        });
      allRelationEdges.push(...mmRelationEdges);
    }
  }

  return { typeNodes: allTypeNodes, relationEdges: allRelationEdges, typeParents: allTypeParents, modelRules };
}

/**
 * A project's elements and the relationships of all its diagrams, as rules and
 * Related Formulas see them in the editor: in a model, linked to the
 * metamodel relationships they stand for and with the metamodels'
 * Generalizations; in a metamodel, its own.
 */
export async function projectRuleGraph(
  project: Pick<Project, "id" | "projectType" | "referencedMetamodels">,
): Promise<RelatedGraph> {
  const data = await storage.getProjectExportData(project.id);
  const graph = { ...graphFromFlows(data.views), spaces: readBalanceSpaces(data.project.balanceSpaces) };
  if (project.projectType === "instance") {
    const knowledge = await metamodelKnowledge((project.referencedMetamodels as number[] | null) ?? [], data.project.valueLists);
    return linkRelationships(graph, knowledge.relations, knowledge.parentMap, knowledge.typeNames, knowledge.sameAs, knowledge.lists, knowledge.interfaceTypes);
  }
  const own = metamodelRelationsOf(graph);
  return linkRelationships(graph, own.relations, own.parentMap, own.typeNames, own.sameAs, await valueListsOf(project));
}

/**
 * What validating a diagram reads beyond the diagram itself, the same for
 * every diagram of a project: the metamodels a model follows, the project's
 * graph (all its diagrams, as rules and Related Formulas see them) and the
 * custom symbols. Each is loaded when first asked for, and once, so that
 * validating a whole model does not load them again for each diagram.
 */
export interface ProjectValidationContext {
  projectId: number;
  metamodel: () => ReturnType<typeof resolveMetamodel>;
  graph: () => Promise<RelatedGraph>;
  symbolIds: () => Promise<Set<string>>;
  /** A model's own rules, of all its diagrams. */
  modelRules: () => Promise<ModelRule[]>;
  /** The lists its attributes can have values for (#473). */
  lists: () => Promise<ValueList[]>;
}

const once = <T>(load: () => Promise<T>) => {
  let loaded: Promise<T> | undefined;
  return () => (loaded ??= load());
};

export function projectValidationContext(project: Project): ProjectValidationContext {
  return {
    projectId: project.id,
    metamodel: once(() => resolveMetamodel(project)),
    graph: once(() => projectRuleGraph(project)),
    symbolIds: once(() => symbolIdsOf(project)),
    modelRules: once(() => rulesOfModel(project.id)),
    lists: once(() => valueListsOf(project)),
  };
}

/** A metamodel's types as the formula check reads them: with the attributes they inherit (#358). */
async function formulaHoldersOf(types: FlowNodeWithPosition[], context: ProjectValidationContext) {
  const { typeNodes, relationEdges, typeParents } = await context.metamodel();
  const inherited = inheritedAttributes(typeNodes, typeParentMap(relationEdges, typeParents));
  return types.map(graphElementOf).map((type) => ({ ...type, inherited: inherited(type.id, type.attributes) }));
}

/** The relationship and attribute names a model's metamodels know, for the aggregate check (#179). */
const knownNamesOf = (relationEdges: ValidationRelationEdge[], typeNodes: ValidationTypeNode[]): KnownNames => ({
  relationNames: relationEdges.filter((edge) => !isTypeLevelRelationType(edge.edgeType)).map((edge) => edge.label),
  attributeNames: typeNodes.flatMap((type) => (type.attributes ?? []).map((attribute) => attribute.name)),
});

/**
 * What Validate reports for a diagram, as the editor does: for a model, the
 * metamodels' and its own rules, its elements and relationships against the
 * metamodels (types, relationships, multiplicities, attributes of the type),
 * and values a loop of formulas leaves empty; for a metamodel, its rules.
 *
 * `wholeModelChecks: false` leaves out the checks whose issues are about
 * every element a problem touches, which validateProject runs once over the
 * whole model instead: loops of formulas, and the formula checks that group
 * elements ("of 3 elements (A, B, C)", #132). Per diagram, one problem
 * would read differently in each diagram that shows other elements (#296).
 */
export async function validateView(
  viewId: number,
  options: { wholeModelChecks?: boolean; context?: ProjectValidationContext } = {},
): Promise<ValidationIssue[] | null> {
  const found = await viewIssues(viewId, options);
  return found && issuesByName(found.issues, found.graph, found.lists);
}

type FoundIssues = { issues: ValidationIssue[]; graph?: RelatedGraph; lists?: ValueList[] };

/** What validateView reports, with what names the ids its formulas hold. */
async function viewIssues(viewId: number, options: { wholeModelChecks?: boolean; context?: ProjectValidationContext }): Promise<FoundIssues | null> {
  const view = await storage.getView(viewId);
  if (!view) return null;
  const project = await storage.getProject(view.projectId);
  if (!project) return { issues: [] };
  const context = options.context?.projectId === project.id ? options.context : projectValidationContext(project);
  const model = await storage.getFlow(viewId);
  // A model's rules apply to all its diagrams; a metamodel's rules, and a pattern's, are the diagram's own.
  const ownRules = project.projectType === "instance" && view.viewType !== "pattern" ? await context.modelRules() : rulesOf(view);

  const wholeModelChecks = options.wholeModelChecks !== false;
  const lists = await context.lists();
  if (project.projectType === "metamodel" && view.viewType !== "pattern") {
    const { typeNodes, relationEdges, typeParents } = await context.metamodel();
    // A type's formula that cannot give a value leaves it empty on every element (#162).
    const formulaIssues = [
      ...(wholeModelChecks ? [...invalidFormulaIssues(await formulaHoldersOf(model.nodes, context), lists), ...invalidCheckIssues(await formulaHoldersOf(model.nodes, context))] : []),
      ...unknownIconIssues(model.nodes, await context.symbolIds()),
      // A type's default outside the range given for it.
      ...outOfRangeIssues(model.nodes.map(rangeCheckElementOf(lists))),
      // A type's own attribute that takes the place of one it inherits (#255).
      ...redefinedAttributeIssues(typeNodes, typeParentMap(relationEdges, typeParents), model.nodes.map((node) => node.id)),
      ...(wholeModelChecks ? unknownKindIssues(model.nodes.map(graphElementOf)) : []),
      ...unknownKindIssues(relationshipKindsOf(model.edges), "edge"),
    ];
    const graph = await context.graph();
    if (ownRules.length === 0) return { issues: formulaIssues, graph, lists };
    const issues = [
      ...modelRuleIssues(ownRules, model.nodes, model.edges, await context.graph(), {
        projectType: "metamodel",
      }),
      ...(wholeModelChecks
        ? [
            ...unknownRuleTargetIssues(ownRules, await context.graph(), { firstNodeId: model.nodes[0]?.id }),
            ...ruleRelationshipIssues(ownRules, await context.graph(), model.nodes.map((node) => node.id), relationEdges.map((edge) => edge.label)),
          ]
        : []),
      ...formulaIssues,
    ];
    return { issues, graph, lists };
  }

  // A metamodel's pattern is a model of that metamodel.
  const modelOf =
    project.projectType === "instance"
      ? project
      : view.viewType === "pattern"
        ? { id: null, projectType: "instance", referencedMetamodels: [project.id] }
        : null;
  if (!modelOf) return { issues: [] };

  const { typeNodes, relationEdges, typeParents, modelRules } =
    modelOf === project ? await context.metamodel() : await resolveMetamodel(modelOf);
  const parentMap = typeParentMap(relationEdges, typeParents);
  const fitMap = fittingTypes(relationEdges, parentMap);
  const nonGeneralizationEdges = relationEdges.filter((e) => !isTypeLevelRelationType(e.edgeType));

  const issues: ValidationIssue[] = [];
  // Rules and formulas read the whole project, as in the editor (a pattern only itself).
  const graph =
    project.projectType === "instance"
      ? await context.graph()
      : await (async () => {
          const knowledge = await metamodelKnowledge([project.id]);
          return linkRelationships(
            graphFromFlows([{ id: viewId, ...model }]),
            knowledge.relations,
            knowledge.parentMap,
            knowledge.typeNames,
            knowledge.sameAs,
            knowledge.lists,
            knowledge.interfaceTypes,
          );
        })();
  const rules = project.projectType === "instance" ? [...modelRules, ...ownRules] : modelRules;
  // First what is wrong with elements and relationships: a rule may only fail because of it (#500).
  issues.push(
    ...validateInstanceModel(
      {
        nodes: model.nodes.map((n) => ({
          id: n.id,
          type: n.type,
          data: (n.data ?? {}) as { label?: string; typeId?: string; type?: string; attributes?: ValidationAttribute[] },
        })),
        edges: model.edges.map((e) => ({
          id: e.id,
          source: e.source,
          target: e.target,
          edgeType: e.edgeType,
          data: (e.data ?? {}) as { label?: string },
        })),
      },
      { typeNodes, relationEdges: nonGeneralizationEdges, parentMap, fitMap, readAttributes: readAttributeKeys(graph.elements, rules) },
      // Multiplicities count the relationships of all the model's diagrams (a pattern only its own).
      project.projectType === "instance" ? wholeModelOf(graph) : undefined,
    ),
  );
  if (rules.length > 0) {
    issues.push(
      ...modelRuleIssues(rules, model.nodes, model.edges, graph, {
        projectType: "instance",
        inheritedRuleIds: new Set(modelRules.map((rule) => rule.id)),
      }),
    );
  }
  if (wholeModelChecks) issues.push(...invalidFormulaIssues(model.nodes.map(graphElementOf)));
  // An attribute of a kind there is not (#196).
  if (wholeModelChecks) issues.push(...unknownKindIssues(model.nodes.map(graphElementOf)));
  issues.push(...unknownKindIssues(relationshipKindsOf(model.edges), "edge"));
  // A rule for a relationship, or for a type that is not there, checks nothing (#400).
  if (wholeModelChecks) {
    issues.push(
      ...unknownRuleTargetIssues(rules, graph, {
        firstNodeId: model.nodes[0]?.id,
        relationNames: relationEdges.map((edge) => edge.label),
      }),
      // Nor does one that asks for a relationship nothing here has (#622).
      ...ruleRelationshipIssues(rules, graph, model.nodes.map((node) => node.id), relationEdges.map((edge) => edge.label)),
    );
  }
  issues.push(...unknownIconIssues(model.nodes, await context.symbolIds()));
  // The calculator the rules used: values calculated for them are not calculated again.
  const calculator = calculatorFor(graph);
  // A number, entered or calculated, outside the range given for it, or a range that runs backwards.
  issues.push(...outOfRangeIssues(model.nodes.map(rangeCheckElementOf(lists)), calculator));
  // Its type's limit read in another unit (#621).
  issues.push(...rangeUnitIssues(model.nodes.map(graphElementOf), typeNodes));
  issues.push(...outOfRangeRelationshipIssues(model.edges.map(rangeCheckRelationshipOf(lists)), graph, calculator));
  // An aggregate over a misspelt relationship or attribute adds up nothing without a word (#179).
  if (wholeModelChecks) {
    issues.push(...unmatchedAggregateIssues(graph, calculator, model.nodes.map((node) => node.id), knownNamesOf(relationEdges, typeNodes)));
    // An aggregate that looks for a name no element has (#596); a pattern does not hold all the elements.
    if (project.projectType === "instance" && view.viewType !== "pattern") {
      issues.push(...unmatchedNameIssues(graph, calculator, model.nodes.map((node) => node.id)));
    }
    // Requirements whose check is broken, or cannot be decided (#299).
    issues.push(...requirementCheckIssues(graph, calculator, model.nodes.map((node) => node.id), relationEdges.map((edge) => edge.label)));
    // An element that stands for many, added up as one (#316).
    issues.push(...uncountedElementIssues(graph, calculator, model.nodes.map((node) => node.id)));
  }
  issues.push(...unevenShareIssues(calculator, model.nodes.map((node) => node.id)));
  if (wholeModelChecks) issues.push(...formulaLoopIssues(calculator, model.nodes.map((node) => node.id)));
  // A value for each entry of a list read as if it were one (#473).
  if (wholeModelChecks) issues.push(...listEntryIssues(calculator, model.nodes.map((node) => node.id)));
  // A value marked unique within its type, given to several elements of it (#190).
  issues.push(...duplicateValueIssues(typeNodes, parentMap, graph.elements, model.nodes.map((node) => node.id)));
  // Formulas whose units do not fit: kg + m, MWh shown as GWh (#56).
  if (wholeModelChecks) {
    const ids = model.nodes.map((node) => node.id);
    issues.push(...formulaUnitIssues(calculator, ids));
    // Relationships' formulas (#288), which can read their two ends (#98).
    issues.push(...relationshipFormulaIssues(model.edges.map((edge) => edge.id), calculator));
    // Comparisons that cannot be meant (#410, #421) and a default never used (#415).
    issues.push(...comparisonAdviceIssues(graph, calculator, ids, rules));
    // A balance space whose conserved quantity does not come out as it goes in.
    issues.push(...balanceSpaceIssues(readBalanceSpaces(project.balanceSpaces), graph, calculator, ids));
  }
  return { issues, graph, lists };
}

/**
 * What Validate reports for a whole model: each of its diagrams' issues,
 * each issue once (an element shown in several diagrams gets a rule's issue
 * once), then the checks about every element a problem touches once over
 * the elements of all its diagrams (see validateView). Null when there is
 * no such project.
 */
export async function validateProject(projectId: number): Promise<ValidationIssue[] | null> {
  const project = await storage.getProject(projectId);
  if (!project) return null;
  const diagrams = (await storage.getViews(projectId)).filter((view) => view.viewType !== "pattern");
  // The metamodels and the project's graph are loaded once for all its diagrams.
  const context = projectValidationContext(project);
  const issues: ValidationIssue[] = [];
  const seen = new Set<string>();
  for (const diagram of diagrams) {
    for (const issue of (await validateView(diagram.id, { wholeModelChecks: false, context })) ?? []) {
      const key = `${issue.type}\u0000${issue.id}\u0000${issue.message}`;
      if (seen.has(key)) continue;
      seen.add(key);
      issues.push(issue);
    }
  }
  // Each element once, in the order the diagrams show them.
  const flows = await storage.getFlows(diagrams.map((diagram) => diagram.id));
  const elements = new Map<string, FlowNodeWithPosition>();
  for (const diagram of diagrams) {
    for (const node of flows.get(diagram.id)?.nodes ?? []) if (!elements.has(node.id)) elements.set(node.id, node);
  }
  const nodes = Array.from(elements.values());
  const ids = nodes.map((node) => node.id);
  const lists = await context.lists();
  // A type's formula that cannot give a value leaves it empty on every element (#162).
  issues.push(...(project.projectType === "metamodel" ? invalidFormulaIssues(await formulaHoldersOf(nodes, context), lists) : invalidFormulaIssues(nodes.map(graphElementOf))));
  if (project.projectType === "metamodel") issues.push(...invalidCheckIssues(await formulaHoldersOf(nodes, context)));
  issues.push(...unknownKindIssues(nodes.map(graphElementOf)));
  const ownRules = project.projectType === "instance" ? await context.modelRules() : diagrams.flatMap(rulesOf);
  if (project.projectType === "metamodel" && ownRules.length > 0) {
    const { relationEdges } = await context.metamodel();
    issues.push(...unknownRuleTargetIssues(ownRules, await context.graph(), { firstNodeId: ids[0] }));
    issues.push(...ruleRelationshipIssues(ownRules, await context.graph(), ids, relationEdges.map((edge) => edge.label)));
  }
  if (project.projectType === "instance") {
    const graph = await context.graph();
    const calculator = calculatorFor(graph);
    const { typeNodes, relationEdges, modelRules } = await context.metamodel();
    // A rule for a relationship, or for a type that is not there, checks nothing (#400).
    issues.push(
      ...unknownRuleTargetIssues([...modelRules, ...ownRules], graph, {
        firstNodeId: ids[0],
        relationNames: relationEdges.map((edge) => edge.label),
      }),
      ...ruleRelationshipIssues([...modelRules, ...ownRules], graph, ids, relationEdges.map((edge) => edge.label)),
    );
    // An aggregate over a misspelt relationship or attribute adds up nothing without a word (#179).
    issues.push(...unmatchedAggregateIssues(graph, calculator, ids, knownNamesOf(relationEdges, typeNodes)));
    // An aggregate that looks for a name no element has (#596).
    issues.push(...unmatchedNameIssues(graph, calculator, ids));
    // Requirements whose check is broken, or cannot be decided (#299).
    issues.push(...requirementCheckIssues(graph, calculator, ids, relationEdges.map((edge) => edge.label)));
    // An element that stands for many, added up as one (#316).
    issues.push(...uncountedElementIssues(graph, calculator, ids));
    issues.push(...formulaLoopIssues(calculator, graph.elements.map((element) => element.id)));
    issues.push(...listEntryIssues(calculator, ids));
    // Formulas whose units do not fit: kg + m, MWh shown as GWh (#56).
    issues.push(...formulaUnitIssues(calculator, ids));
    // Relationships' formulas (#288), which can read their two ends (#98); one shown in several diagrams once.
    const once = new Map(graph.relationships.map((relationship) => [relationship.key ?? relationship.id, relationship.id]));
    issues.push(...relationshipFormulaIssues(Array.from(once.values()).filter((id): id is string => !!id), calculator));
    // A balance space whose conserved quantity does not come out as it goes in.
    issues.push(...balanceSpaceIssues(readBalanceSpaces(project.balanceSpaces), graph, calculator));
    // Comparisons that cannot be meant (#410, #421) and a default never used (#415).
    issues.push(...comparisonAdviceIssues(graph, calculator, ids, [...modelRules, ...ownRules]));
  }
  return issuesByName(issues, await context.graph(), lists);
}


/**
 * How many issues Validate finds in each diagram of a project, as saved: what
 * someone who opens that diagram and presses Validate would see (#486). An
 * element in two diagrams counts in both. Null when there is no such project.
 */
export async function diagramIssueCounts(projectId: number): Promise<Array<{ viewId: number; name: string; issues: number }> | null> {
  const project = await storage.getProject(projectId);
  if (!project) return null;
  const context = projectValidationContext(project);
  const counts = [];
  for (const { id, name, viewType } of await storage.getViews(projectId)) {
    if (viewType !== "pattern") counts.push({ viewId: id, name, issues: (await validateView(id, { context }))?.length ?? 0 });
  }
  return counts;
}
