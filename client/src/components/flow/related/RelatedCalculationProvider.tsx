import { isConstraining, parseRelationshipMultiplicity } from "@shared/multiplicity";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { readBalanceSpaces } from "@shared/balance-spaces";
import { calculatorAfter, calculatorFor } from "@shared/model-rules";
import { api } from "@shared/routes";
import { useProject } from "@/hooks/use-projects";
import {
  graphElementOf,
  hasRelatedFormulas,
  readsModel,
  type RelatedCalculator,
  graphRelationshipOf,
  linkRelationships,
  metamodelRelationsOf,
  relatedFormulaContext,
  withPartRelationships,
  type CalculationResult,
  type RelatedFormulaContext,
  type GraphAttribute,
  type GraphElement,
  type ProjectGraphRelationship,
  type RelatedGraph,
} from "@shared/related-formula";
import { sameAsOf } from "@shared/same-as";
import { formulaUnitsOf } from "@shared/formula-units";
import { evaluateCheck, type CheckResult } from "@shared/requirement-check";
import { ruleConditionOf } from "@shared/rule-evaluation";
import { ruleUsesRelationships } from "@shared/rule-text";
import { unfoldAttributes, withCalculated } from "@shared/value-lists";
import { useValueLists } from "@/components/lists/ValueLists";
import { apiCall } from "@/lib/api-client";
import { useDiagramModel } from "../state/DiagramModelProvider";
import { useDiagramStore } from "../state/DiagramStoreProvider";
import type { NodeAttribute } from "../types";
import { useNodeContent } from "../state/node-content";

/** A relationship an element takes part in, for the editor to suggest. */
export interface RelationshipSummary {
  name: string;
  direction: "outgoing" | "incoming";
  count: number;
}

export type Reach = Record<"outgoing" | "incoming", Array<{ id: string; name: string }>>;

/** An attribute calculated as edited, with the unit it works out and units that do not fit. */
export type RelatedPreview = CalculationResult & {
  units: { unit: string; problems: string[] };
  /** Of an attribute with a value for each entry of a list: what it gives for each, by the entry's id. The rest is then the first's that has a mistake, or the first's. */
  entries?: Record<string, CalculationResult>;
  /** Of a Check: what it gives, and for which elements. */
  check?: CheckResult;
};

function previewOf(calculator: RelatedCalculator, elementId: string, attributeId: string): RelatedPreview {
  const element = calculator.element(elementId);
  const attribute = element?.attributes.find((candidate) => candidate.id === attributeId);
  if (element && attribute?.type === "check") {
    const calculated = { ...calculator.explain(elementId, attributeId), units: { unit: "", problems: [] } };
    try {
      return { ...calculated, check: evaluateCheck(calculator, element, attribute) };
    } catch {
      return calculated; // In a loop of formulas, as the result says.
    }
  }
  const unfolded = element?.attributes.filter((candidate) => candidate.of?.id === attributeId) ?? [];
  if (unfolded.length === 0) return { ...calculator.explain(elementId, attributeId), units: formulaUnitsOf(calculator, elementId, attributeId) };
  const results = unfolded.map((attribute) => ({ id: attribute.of!.entry.id, result: calculator.explain(elementId, attribute.id) }));
  const { result } = results.find(({ result: { problem } }) => problem && !problem.pending && !problem.inputs) ?? results[0];
  return {
    ...result,
    units: formulaUnitsOf(calculator, elementId, unfolded[0].id),
    entries: Object.fromEntries(results.map((each) => [each.id, each.result])),
  };
}

interface RelatedCalculation {
  /**
   * Calculates an attribute of an element as edited (its attributes may be
   * a draft), and says what its aggregates looked at. Null until the
   * project's relationships are loaded.
   */
  preview: (nodeId: string, attributes: NodeAttribute[], attributeId: string) => RelatedPreview | null;
  /** The same for an attribute of a relationship, which can read its two ends (#98). */
  previewRelationship: (edgeId: string, attributes: NodeAttribute[], attributeId: string) => RelatedPreview | null;
  /** The named relationships an element takes part in. */
  relationshipsOf: (nodeId: string) => RelationshipSummary[];
  /**
   * The elements an element leads to and those that lead to it, over any number of steps of one
   * relationship or of all (null), as `along` finds them (#623). Null until the project's relationships
   * are loaded.
   */
  reachOf: (nodeId: string, relationship: string | null) => Reach | null;
  /**
   * What linking a Related Formula's references needs: the element's
   * attributes as edited, the attributes its aggregates reach, and every
   * attribute known by id (also the types of the metamodels a model uses).
   */
  formulaContext: (nodeId: string, attributes: NodeAttribute[], attributeId: string) => RelatedFormulaContext;
  /**
   * What model rules evaluate: the project's elements and relationships with
   * the open diagram as it is now, each relationship linked to the metamodel
   * relationship it stands for. Until the project's are loaded (or when no
   * rule looks at related elements), the open diagram's.
   */
  ruleGraph: RelatedGraph | null;
  /** `ruleGraph` is the whole project, not only the open diagram. */
  isWholeModel: boolean;
  /** Asks for the project's relationships (a rule being written looks at related elements). */
  requestGraph: () => void;
}

const RelatedCalculationContext = createContext<RelatedCalculation>({
  preview: () => null,
  previewRelationship: () => null,
  relationshipsOf: () => [],
  reachOf: () => null,
  formulaContext: (nodeId, attributes, attributeId) => relatedFormulaContext(null, nodeId, attributes, attributeId),
  ruleGraph: null,
  isWholeModel: false,
  requestGraph: () => undefined,
});

/** How many graphs keep their calculator: the diagram's, and those of the last changes typed. */
const RECENT_GRAPHS = 3;

const attributesOf = (data: unknown): NodeAttribute[] => {
  const attributes = (data as { attributes?: unknown } | null | undefined)?.attributes;
  return Array.isArray(attributes) ? (attributes as NodeAttribute[]) : [];
};

export const useRelatedCalculation = () => useContext(RelatedCalculationContext);

/**
 * Keeps the Related Formulas of the open diagram calculated. They look at
 * the whole project: its saved elements and the relationships of all its
 * diagrams, with the open diagram as it is now (unsaved changes included).
 * The results are written into the elements' attributes, where the table,
 * model rules and the editor read them; that is not an edit (calculated
 * values are left out of the unsaved-changes signature).
 */
export function RelatedCalculationProvider({ children }: { children: ReactNode }) {
  const { projectId, viewId, projectType, availablePartDefNodes, availablePartDefEdges, relationEdges, parentMap, interfaceTypes, activeModelRules, metamodelStatus } = useDiagramModel();
  // Types that are Same as each other: rules for one look at elements of the other (#68).
  const sameAs = useMemo(() => {
    const types = new Map(availablePartDefNodes.map((type) => [type.id, type.data?.attributes]));
    return sameAsOf(availablePartDefEdges, (typeId) => types.get(typeId), parentMap);
  }, [availablePartDefEdges, availablePartDefNodes, parentMap]);
  // Types define the formula; their elements, in models, calculate it.
  const calculates = projectType === "instance";
  // Formulas and rules depend on what the elements are, not where they are: moving one recalculates nothing.
  const nodes = useNodeContent(useDiagramStore((state) => state.nodes));
  const edges = useDiagramStore((state) => state.edges);
  const setNodes = useDiagramStore((state) => state.setNodes);

  const setEdges = useDiagramStore((state) => state.setEdges);

  const liveHasRelated = useMemo(
    () => hasRelatedFormulas([...nodes, ...edges].map((item) => ({ attributes: attributesOf(item.data) }))),
    [edges, nodes],
  );
  // The editor asks for the project's relationships as soon as someone writes a Related Formula.
  const [wanted, setWanted] = useState(false);
  // Rules that look at related elements see all of the project's relationships.
  const rulesNeedGraph = useMemo(
    () =>
      activeModelRules.some((rule) => {
        if (!rule.enabled || rule.check) return false;
        try {
          return ruleUsesRelationships(ruleConditionOf(rule));
        } catch {
          return false;
        }
      }),
    [activeModelRules],
  );
  // In a metamodel the graph only serves to link a formula's references to the types' attributes.
  // Validate counts multiplicities over all of a model's diagrams.
  const multiplicitiesNeedGraph = useMemo(
    () =>
      calculates &&
      relationEdges.some((edge) => {
        const { source, target } = parseRelationshipMultiplicity(edge.multiplicity);
        return isConstraining(source) || isConstraining(target);
      }),
    [calculates, relationEdges],
  );
  const enabled = (calculates && liveHasRelated) || wanted || rulesNeedGraph || multiplicitiesNeedGraph;
  // The types' names: a rule that names its type by name takes in its subtypes too.
  const typeNames = useMemo(
    () =>
      new Map(
        availablePartDefNodes.flatMap((type) => {
          const label = (type.data as { label?: unknown } | undefined)?.label;
          return typeof label === "string" && label.trim() ? [[type.id, label] as [string, string]] : [];
        }),
      ),
    [availablePartDefNodes],
  );
  const graphQuery = useQuery({
    queryKey: [api.projects.graph.path, projectId],
    queryFn: () => apiCall(api.projects.graph, { params: { id: projectId } }),
    enabled: enabled && Number.isFinite(projectId),
  });

  // Attributes with a value for each entry of one of these are calculated entry by entry (#473).
  const lists = useValueLists();
  const { data: project } = useProject(projectId);
  // Stocks are followed over the time of the balance space they are in.
  const spaces = useMemo(() => (calculates ? readBalanceSpaces(project?.balanceSpaces) : []), [calculates, project?.balanceSpaces]);

  /** The saved project with the open diagram as it is now. */
  const graph = useMemo<RelatedGraph | null>(() => {
    // Without the metamodels' relationships and types yet, all of it would be calculated once more when they arrive (#593).
    if (!graphQuery.data || metamodelStatus === "loading") return null;
    const elements = new Map<string, GraphElement>(
      graphQuery.data.elements.map((element) => [element.id, element as unknown as GraphElement]),
    );
    for (const node of nodes) elements.set(node.id, graphElementOf(node));
    // The open diagram's relationships as they are now; a relationship it shows
    // that another diagram shows too counts once, as here (#130).
    const own = edges.map((edge) => graphRelationshipOf({ ...edge, edgeType: edge.type }));
    const ownKeys = new Set(own.map((relationship) => relationship.key ?? relationship.id));
    const relationships: ProjectGraphRelationship[] = [
      ...(graphQuery.data.relationships as ProjectGraphRelationship[]).filter(
        (relationship) => relationship.viewId !== viewId && !ownKeys.has(relationship.key ?? relationship.id),
      ),
      ...own,
    ];
    // Which metamodel relationship each one is, where it does not say: worked out as validation does.
    return linkRelationships({ elements: Array.from(elements.values()), relationships, spaces }, relationEdges, parentMap, typeNames, sameAs, lists, interfaceTypes);
  }, [edges, graphQuery.data, interfaceTypes, lists, metamodelStatus, nodes, parentMap, relationEdges, sameAs, spaces, typeNames, viewId]);

  // The graphs calculated last, of the diagram and of what is typed in a panel. Writing the results into
  // the diagram, opening a panel and applying it give a graph that calculates the same as one of them (#593).
  const recent = useRef<RelatedGraph[]>([]);
  const calculatorOf = useCallback((wantedGraph: RelatedGraph, diagram?: RelatedGraph) => {
    const found = calculatorAfter(wantedGraph, diagram ? [diagram, ...recent.current] : recent.current);
    const others = recent.current.filter((each) => calculatorFor(each) !== found);
    recent.current = [wantedGraph, ...others].slice(0, RECENT_GRAPHS);
    return found;
  }, []);
  const calculator = useMemo(() => (graph ? calculatorOf(graph) : null), [calculatorOf, graph]);

  const ruleGraph = useMemo<RelatedGraph>(() => {
    const base: RelatedGraph = graph ?? {
      elements: nodes.map(graphElementOf),
      relationships: edges.map((edge) => graphRelationshipOf({ ...edge, edgeType: edge.type })),
    };
    if (calculates) return graph ?? linkRelationships(base, relationEdges, parentMap, typeNames, sameAs, lists, interfaceTypes);
    // In a metamodel, a relationship between types is itself the metamodel relationship.
    const own = metamodelRelationsOf(base);
    return linkRelationships(base, own.relations, own.parentMap, own.typeNames, own.sameAs);
  }, [calculates, edges, graph, interfaceTypes, lists, nodes, parentMap, relationEdges, sameAs, typeNames]);

  // Write the calculated values into the open diagram's elements that have Related Formulas.
  useEffect(() => {
    if (!calculator || !liveHasRelated || !calculates) return;
    const updates = new Map<string, Map<string, string>>();
    for (const node of nodes) {
      const attributes = node.data?.attributes ?? [];
      if (!attributes.some(readsModel)) continue;
      const values = calculator.calculatedValues(node.id);
      if (attributes.some((attribute) => withCalculated(attribute, values) !== attribute)) updates.set(node.id, values);
    }
    if (updates.size === 0) return;
    setNodes((current) =>
      current.map((node) => {
        const values = updates.get(node.id);
        if (!values) return node;
        return {
          ...node,
          data: {
            ...node.data,
            attributes: (node.data?.attributes ?? []).map((attribute) => withCalculated(attribute, values)),
          },
        };
      }),
    );
  }, [calculates, calculator, liveHasRelated, nodes, setNodes]);

  // And into its relationships that read their ends: the line shows a calculated quantity too.
  useEffect(() => {
    if (!calculator || !calculates) return;
    const updates = new Map<string, Map<string, string>>();
    for (const edge of edges) {
      const attributes = attributesOf(edge.data);
      if (!attributes.some(readsModel)) continue;
      const link = calculator.link(edge.id);
      if (!link) continue;
      const values = calculator.calculatedValues(link.id);
      if (attributes.some((attribute) => withCalculated(attribute, values) !== attribute)) updates.set(edge.id, values);
    }
    if (updates.size === 0) return;
    setEdges((current) =>
      current.map((edge) => {
        const values = updates.get(edge.id);
        if (!values || !edge.data) return edge;
        const attributes = attributesOf(edge.data).map((attribute) => withCalculated(attribute, values));
        return { ...edge, data: { ...edge.data, attributes } };
      }),
    );
  }, [calculates, calculator, edges, setEdges]);

  const preview = useCallback(
    (nodeId: string, attributes: NodeAttribute[], attributeId: string) => {
      if (!wanted) queueMicrotask(() => setWanted(true));
      if (!calculates || !graph) return null;
      const node = nodes.find((candidate) => candidate.id === nodeId);
      const draft: GraphElement = {
        ...(node ? graphElementOf(node) : { id: nodeId, name: "", type: "" }),
        attributes: unfoldAttributes(attributes as GraphAttribute[], lists),
      };
      const known = graph.elements.some((element) => element.id === nodeId);
      const elements = known ? graph.elements.map((element) => (element.id === nodeId ? draft : element)) : [...graph.elements, draft];
      const calculator = calculatorOf({ ...graph, elements }, graph);
      // The unit it works out, and units that do not fit (#56).
      return previewOf(calculator, nodeId, attributeId);
    },
    [calculatorOf, calculates, graph, lists, nodes, wanted],
  );

  const previewRelationship = useCallback(
    (edgeId: string, attributes: NodeAttribute[], attributeId: string) => {
      if (!wanted) queueMicrotask(() => setWanted(true));
      if (!calculates || !graph) return null;
      const relationships = graph.relationships.map((relationship) =>
        relationship.id === edgeId ? { ...relationship, attributes: unfoldAttributes(attributes as GraphAttribute[], lists) } : relationship,
      );
      const calculator = calculatorOf({ ...graph, relationships }, graph);
      const link = calculator.link(edgeId);
      return link ? previewOf(calculator, link.id, attributeId) : null;
    },
    [calculatorOf, calculates, graph, lists, wanted],
  );

  const relationshipsOf = useCallback(
    (nodeId: string) => {
      if (!graph) return [];
      const counts = new Map<string, RelationshipSummary>();
      const seen = new Set<string>();
      for (const relationship of withPartRelationships(graph)) {
        if (!relationship.name) continue;
        const direction = relationship.source === nodeId ? "outgoing" : relationship.target === nodeId ? "incoming" : null;
        if (!direction) continue;
        const other = direction === "outgoing" ? relationship.target : relationship.source;
        const unique = `${direction}\u0000${relationship.name.toLowerCase()}\u0000${other}`;
        if (seen.has(unique)) continue;
        seen.add(unique);
        const key = `${direction}\u0000${relationship.name.toLowerCase()}`;
        const entry = counts.get(key) ?? { name: relationship.name, direction, count: 0 };
        entry.count += 1;
        counts.set(key, entry);
      }
      return Array.from(counts.values());
    },
    [graph],
  );

  const reachOf = useCallback(
    (nodeId: string, relationship: string | null): Reach | null => {
      if (!calculator) return null;
      const reached = (direction: "outgoing" | "incoming") =>
        calculator.related(nodeId, { along: true, direction, relationship }).map(({ id, name }) => ({ id, name }));
      return { outgoing: reached("outgoing"), incoming: reached("incoming") };
    },
    [calculator],
  );

  const knownAttributes = useMemo(
    () =>
      availablePartDefNodes.flatMap((type) =>
        Array.isArray(type.data?.attributes) ? (type.data.attributes as GraphAttribute[]) : [],
      ),
    [availablePartDefNodes],
  );
  const formulaContext = useCallback(
    (nodeId: string, attributes: NodeAttribute[], attributeId: string) => {
      if (!wanted) queueMicrotask(() => setWanted(true));
      const typeId = calculates ? nodes.find((node) => node.id === nodeId)?.data?.typeId : nodeId;
      // In a metamodel the graph is the metamodel: its relationships are the ones a type's formula names.
      const own = !calculates && graph ? metamodelRelationsOf(graph) : null;
      return relatedFormulaContext(graph, nodeId, attributes as GraphAttribute[], attributeId, knownAttributes, {
        relations: own?.relations ?? relationEdges,
        parentMap: own?.parentMap ?? parentMap,
        interfaceTypes: own?.interfaceTypes ?? interfaceTypes,
        typeId: typeof typeId === "string" ? typeId : undefined,
        lists,
      });
    },
    [calculates, graph, interfaceTypes, knownAttributes, lists, nodes, parentMap, relationEdges, wanted],
  );

  const requestGraph = useCallback(() => setWanted(true), []);
  const value = useMemo(
    () => ({ preview, previewRelationship, relationshipsOf, reachOf, formulaContext, ruleGraph, isWholeModel: graph !== null, requestGraph }),
    [formulaContext, graph, preview, previewRelationship, reachOf, relationshipsOf, requestGraph, ruleGraph],
  );
  return <RelatedCalculationContext.Provider value={value}>{children}</RelatedCalculationContext.Provider>;
}
