import { useMemo } from "react";
import { useConceptRelationships } from "@/hooks/use-flow";
import {
  conceptRelationshipsOf,
  equivalencePairsOf,
  sameConceptFrom,
  type ConceptRelationship,
  type SameConcept,
} from "@shared/equivalence";
import { useDiagramModel } from "../../state/DiagramModelProvider";
import { useDiagramStore } from "../../state/DiagramStoreProvider";

/**
 * The relationships of a metamodel concept that a Same as can pair, outgoing
 * first: those of the open diagram as they are now (also unsaved), and the
 * saved ones of every other diagram and metamodel, which is where a concept
 * placed here as a reference has most of its relationships.
 * `sameConcept` knows the saved Same as pairs and those of the open diagram;
 * `extraPairs` adds some that are not drawn yet (the one being edited).
 */
export function useConceptRelations(
  nodeId: string | null | undefined,
  extraPairs?: Array<readonly [string, string]>,
  /** The relationship being edited: until applied it may still be stored as another type. */
  excludeEdgeId?: string,
): { relationships: ConceptRelationship[]; sameConcept: SameConcept; isLoading: boolean } {
  const { projectType, viewId } = useDiagramModel();
  const nodes = useDiagramStore((state) => state.nodes);
  const edges = useDiagramStore((state) => state.edges);
  const saved = useConceptRelationships(nodeId, projectType === "metamodel");

  return useMemo(() => {
    if (!nodeId) return { relationships: [], sameConcept: sameConceptFrom([]), isLoading: false };
    const local = conceptRelationshipsOf(
      nodeId,
      nodes,
      edges.filter((edge) => edge.id !== excludeEdgeId).map((edge) => ({ ...edge, viewId })),
    );
    const localEdgeIds = new Set(edges.map((edge) => edge.id));
    const elsewhere = (saved.data?.relationships ?? []).filter(
      (relationship) => relationship.viewId !== viewId && !localEdgeIds.has(relationship.id) && relationship.id !== excludeEdgeId,
    );
    const relationships = [...local, ...elsewhere].sort(
      (a, b) =>
        Number(a.direction === "incoming") - Number(b.direction === "incoming") ||
        Number(Boolean(a.inheritedFrom)) - Number(Boolean(b.inheritedFrom)) ||
        a.name.localeCompare(b.name),
    );
    const sameConcept = sameConceptFrom([...(saved.data?.sameAs ?? []), ...equivalencePairsOf(edges), ...(extraPairs ?? [])]);
    return { relationships, sameConcept, isLoading: saved.isLoading };
  }, [edges, excludeEdgeId, extraPairs, nodeId, nodes, saved.data, saved.isLoading, viewId]);
}
