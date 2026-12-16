import { isConstraining, parseRelationshipMultiplicity } from "@shared/multiplicity";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@shared/routes";
import {
  graphElementOf,
  hasRelatedFormulas,
  isCalculatedAttribute,
  RelatedCalculator,
  graphRelationshipOf,
  linkRelationships,
  sameAsPairsOf,
  metamodelRelationsOf,
  relatedFormulaContext,
  type CalculationResult,
  type RelatedFormulaContext,
  type GraphAttribute,
  type GraphElement,
  type ProjectGraphRelationship,
  type RelatedGraph,
} from "@shared/related-formula";
import { formulaUnitsOf } from "@shared/formula-units";
import { ruleConditionOf } from "@shared/rule-evaluation";
import { ruleUsesRelationships } from "@shared/rule-text";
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

interface RelatedCalculation {
  /**
   * Calculates an attribute of an element as edited (its attributes may be
   * a draft), and says what its aggregates looked at. Null until the
   * project's relationships are loaded.
   */
  preview: (
    nodeId: string,
    attributes: NodeAttribute[],
    attributeId: string,
  ) => (CalculationResult & { units: { unit: string; problems: string[] } }) | null;
  /** The named relationships an element takes part in. */
  relationshipsOf: (nodeId: string) => RelationshipSummary[];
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
  /** Asks for the project's relationships (a rule being written looks at related elements). */
  requestGraph: () => void;
  /**
   * With decisions in the model (#219): the elements no sequence gets to (with the
   * reason) and the relationships that are not followed. Null without decisions.
   */
  reach: Reach | null;
}

export interface Reach {
  notReached: Map<string, string>;
  notFollowed: Set<string>;
}

const RelatedCalculationContext = createContext<RelatedCalculation>({
  preview: () => null,
  relationshipsOf: () => [],
  formulaContext: (nodeId, attributes, attributeId) => relatedFormulaContext(null, nodeId, attributes, attributeId),
  ruleGraph: null,
  requestGraph: () => undefined,
  reach: null,
});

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
  const { projectId, viewId, projectType, availablePartDefNodes, availablePartDefEdges, relationEdges, parentMap, activeModelRules } = useDiagramModel();
  // Types that are Same as each other: rules for one look at elements of the other (#68).
  const sameAs = useMemo(() => sameAsPairsOf(availablePartDefEdges), [availablePartDefEdges]);
  // Types define the formula; their elements, in models, calculate it.
  const calculates = projectType === "instance";
  // Formulas and rules depend on what the elements are, not where they are: moving one recalculates nothing.
  const nodes = useNodeContent(useDiagramStore((state) => state.nodes));
  const edges = useDiagramStore((state) => state.edges);
  const setNodes = useDiagramStore((state) => state.setNodes);

  const liveHasRelated = useMemo(
    () => hasRelatedFormulas(nodes.map((node) => ({ attributes: node.data?.attributes ?? [] }))),
    [nodes],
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
  // A decision's outcomes read values that may come from other diagrams, and its sequence may go on there.
  const liveHasDecisions = useMemo(
    () => calculates && nodes.some((node) => node.data?.decision === true),
    [calculates, nodes],
  );
  const enabled = (calculates && (liveHasRelated || liveHasDecisions)) || wanted || rulesNeedGraph || multiplicitiesNeedGraph;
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

  /** The saved project with the open diagram as it is now. */
  const graph = useMemo<RelatedGraph | null>(() => {
    if (!graphQuery.data) return null;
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
    return linkRelationships({ elements: Array.from(elements.values()), relationships }, relationEdges, parentMap, typeNames, sameAs);
  }, [edges, graphQuery.data, nodes, parentMap, relationEdges, sameAs, typeNames, viewId]);

  const calculator = useMemo(() => (graph ? new RelatedCalculator(graph) : null), [graph]);

  const ruleGraph = useMemo<RelatedGraph>(() => {
    const base: RelatedGraph = graph ?? {
      elements: nodes.map(graphElementOf),
      relationships: edges.map((edge) => graphRelationshipOf({ ...edge, edgeType: edge.type })),
    };
    if (calculates) return graph ?? linkRelationships(base, relationEdges, parentMap, typeNames, sameAs);
    // In a metamodel, a relationship between types is itself the metamodel relationship.
    const own = metamodelRelationsOf(base);
    return linkRelationships(base, own.relations, own.parentMap, own.typeNames, own.sameAs);
  }, [calculates, edges, graph, nodes, parentMap, relationEdges, sameAs, typeNames]);

  // Write the calculated values into the open diagram's elements that have Related Formulas.
  useEffect(() => {
    if (!calculator || !liveHasRelated || !calculates) return;
    const updates = new Map<string, Map<string, string>>();
    for (const node of nodes) {
      const attributes = node.data?.attributes ?? [];
      if (!attributes.some((attribute) => attribute.type === "related")) continue;
      const values = calculator.calculatedValues(node.id);
      const changed = attributes.some(
        (attribute) => isCalculatedAttribute(attribute) && (values.get(attribute.id) ?? "") !== String(attribute.value ?? ""),
      );
      if (changed) updates.set(node.id, values);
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
            attributes: (node.data?.attributes ?? []).map((attribute) =>
              values.has(attribute.id) ? { ...attribute, value: values.get(attribute.id) ?? "" } : attribute,
            ),
          },
        };
      }),
    );
  }, [calculates, calculator, liveHasRelated, nodes, setNodes]);

  const preview = useCallback(
    (nodeId: string, attributes: NodeAttribute[], attributeId: string) => {
      if (!wanted) queueMicrotask(() => setWanted(true));
      if (!calculates || !graph) return null;
      const node = nodes.find((candidate) => candidate.id === nodeId);
      const draft: GraphElement = {
        ...(node ? graphElementOf(node) : { id: nodeId, name: "", type: "" }),
        attributes: attributes as GraphAttribute[],
      };
      const elements = [...graph.elements.filter((element) => element.id !== nodeId), draft];
      const calculator = new RelatedCalculator({ elements, relationships: graph.relationships });
      // The unit it works out, and units that do not fit (#56).
      return { ...calculator.explain(nodeId, attributeId), units: formulaUnitsOf(calculator, nodeId, attributeId) };
    },
    [calculates, graph, nodes, wanted],
  );

  const relationshipsOf = useCallback(
    (nodeId: string) => {
      if (!graph) return [];
      const counts = new Map<string, RelationshipSummary>();
      const seen = new Set<string>();
      for (const relationship of graph.relationships) {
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
        typeId: typeof typeId === "string" ? typeId : undefined,
      });
    },
    [calculates, graph, knownAttributes, nodes, parentMap, relationEdges, wanted],
  );

  const requestGraph = useCallback(() => setWanted(true), []);
  // What the decisions leave out, for the canvas to fade.
  const reach = useMemo<Reach | null>(() => {
    if (!calculates || !calculator || !graph || !calculator.hasDecisions) return null;
    const notReached = new Map<string, string>();
    for (const node of nodes) {
      try {
        if (!calculator.isReached(node.id)) notReached.set(node.id, calculator.whyNotReached(node.id));
      } catch {
        // A decision before it cannot be decided yet: Validate says why, nothing is faded.
      }
    }
    const shown = new Set(edges.map((edge) => edge.id));
    const notFollowed = new Set<string>();
    for (const relationship of graph.relationships) {
      const id = relationship.id;
      if (!id || !shown.has(id)) continue;
      try {
        if (!calculator.isFollowed(relationship)) notFollowed.add(id);
      } catch {
        // As above.
      }
    }
    return notReached.size > 0 || notFollowed.size > 0 ? { notReached, notFollowed } : null;
  }, [calculates, calculator, edges, graph, nodes]);
  const value = useMemo(
    () => ({ preview, relationshipsOf, formulaContext, ruleGraph, requestGraph, reach }),
    [formulaContext, preview, relationshipsOf, reach, requestGraph, ruleGraph],
  );
  return <RelatedCalculationContext.Provider value={value}>{children}</RelatedCalculationContext.Provider>;
}
