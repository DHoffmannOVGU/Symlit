import { useCallback, useState } from "react";
import { api } from "@shared/routes";
import { originOf, syncedOrigin, withUpdates, type PatternChange, type PatternInsertionReview } from "@shared/pattern-updates";
import type { FlowData } from "@/components/layout/sidebar-parts/types";
import { apiCall } from "@/lib/api-client";
import { useToast } from "@/hooks/use-toast";
import { toCanvasGraph } from "../hooks/diagram-serialization";
import { useDiagramModel } from "../state/DiagramModelProvider";
import { useDiagramStore, useDiagramStoreApi } from "../state/DiagramStoreProvider";
import type { DiagramEdge, DiagramNode } from "../types";
import { recalculateDerivedAttributes } from "../utils/attribute-formula";
import { covers, movedToFreeSpot, occupiedBy } from "../utils/free-spot";

export interface PatternUpdateReview extends PatternInsertionReview {
  patternName: string;
  /** The elements of the copy, by name: copies of one pattern are told apart by them (#586). */
  elements: string[];
}

/** Changes by the copy they are for: one copy can have several, one per part changed on both sides. */
const byCopy = (changes: PatternChange[]) => {
  const result = new Map<string, PatternChange[]>();
  for (const change of changes) result.set(change.copyId!, [...(result.get(change.copyId!) ?? []), change]);
  return result;
};

/** A copy's data with its ticked changes, and its formulas calculated with the values it now has. */
const updated = (data: unknown, changes: PatternChange[]) => {
  const next = withUpdates(data, changes);
  return Array.isArray(next.attributes) ? { ...next, attributes: recalculateDerivedAttributes(next.attributes) } : next;
};

/**
 * "Update from pattern": asks the server what changed in the patterns the
 * selected copies (or, without a selection, all copies in the diagram) came
 * from, shows the changes for review, and applies the ticked ones to the open
 * diagram as one undo step. Rules: docs/decisions/patterns.md, U1 to U7.
 */
export function usePatternUpdateFlow() {
  const { viewId, projectType, isPatternView } = useDiagramModel();
  const diagramStore = useDiagramStoreApi();
  const setNodes = useDiagramStore((state) => state.setNodes);
  const setEdges = useDiagramStore((state) => state.setEdges);
  const takeSnapshot = useDiagramStore((state) => state.takeSnapshot);
  const { toast } = useToast();
  const [reviews, setReviews] = useState<PatternUpdateReview[] | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);

  // A boolean selector: the canvas re-renders when copies come or go, not on every edit.
  const diagramHasCopies = useDiagramStore(
    (state) => state.nodes.some((node) => originOf(node.data)) || state.edges.some((edge) => originOf(edge.data)),
  );
  const hasCopies = projectType === "instance" && !isPatternView && diagramHasCopies;

  const start = useCallback(async () => {
    const { nodes: current, edges: currentEdges } = diagramStore.getState();
    // The inserts to review: those of the selected copies, else every insert in the diagram.
    const selected = [...current.filter((node) => node.selected), ...currentEdges.filter((edge) => edge.selected)]
      .map((item) => originOf(item.data)?.insertionId)
      .filter((id): id is string => !!id);
    const inScope = (data: unknown) => {
      const origin = originOf(data);
      return !!origin && (selected.length === 0 || selected.includes(origin.insertionId));
    };
    const copies = current.filter((node) => inScope(node.data));
    const edgeCopies = currentEdges.filter((edge) => inScope(edge.data));
    const patternIds = [...new Set([...copies, ...edgeCopies].map((item) => originOf(item.data)!.patternId))];
    if (patternIds.length === 0) return;

    setLoading(true);
    try {
      const found: PatternUpdateReview[] = [];
      for (const patternId of patternIds) {
        const ofPattern = copies.filter((node) => originOf(node.data)!.patternId === patternId);
        const boundIds = new Set(ofPattern.flatMap((node) => Object.values(originOf(node.data)!.bound ?? {})));
        // Shared elements of the pattern are linked from every insert, whichever copied them.
        const shared = current.filter((node) => {
          const origin = originOf(node.data);
          return origin?.shared && origin.patternId === patternId && !ofPattern.includes(node);
        });
        const body = {
          insertionIds: selected.length > 0 ? [...new Set(selected)] : undefined,
          nodes: [...ofPattern, ...shared, ...current.filter((node) => boundIds.has(node.id))].map((node) => ({
            id: node.id,
            type: node.type || "part",
            position: node.position,
            parentId: node.parentId ?? null,
            data: node.data,
          })),
          edges: edgeCopies
            .filter((edge) => originOf(edge.data)!.patternId === patternId)
            .map((edge) => ({
              id: edge.id,
              source: edge.source,
              target: edge.target,
              edgeType: edge.type || edge.data?.edgeType || "association",
              sourceHandle: edge.sourceHandle ?? null,
              targetHandle: edge.targetHandle ?? null,
              data: edge.data,
            })),
        };
        const result = await apiCall(api.flow.reviewPatternUpdate, {
          params: { viewId, patternId },
          body,
          allowNotFound: true,
        });
        if (!result) continue; // The pattern was deleted; its copies stay as they are.
        found.push(...result.insertions.map((insertion) => ({
          ...insertion,
          patternName: result.patternName,
          elements: ofPattern
            .filter((node) => originOf(node.data)!.insertionId === insertion.insertionId)
            .map((node) => node.data?.label?.trim() || "an unnamed element"),
        })));
      }
      const withChanges = found.filter((review) => review.changes.length > 0);
      if (withChanges.length === 0) {
        toast({ title: "Up to date", description: "The copies match their patterns." });
        return;
      }
      setReviews(withChanges);
      setTicked(new Set(withChanges.flatMap((review) => review.changes.filter((c) => c.recommended).map((c) => c.id))));
    } catch (error) {
      toast({
        variant: "destructive",
        title: "Could not compare with the pattern",
        description: error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setLoading(false);
    }
  }, [diagramStore, toast, viewId]);

  const toggle = useCallback((changeId: string, on: boolean) => {
    setTicked((current) => {
      const next = new Set(current);
      if (on) next.add(changeId);
      else next.delete(changeId);
      return next;
    });
  }, []);

  const close = useCallback(() => setReviews(null), []);

  /** Applies the ticked changes; every reviewed copy takes the pattern as it is now as its base. */
  const apply = useCallback(() => {
    if (!reviews) return;
    const chosen = reviews.flatMap((review) => review.changes.filter((change) => ticked.has(change.id)));
    const reviewOf = new Map(reviews.map((review) => [review.insertionId, review]));
    const pick = (action: PatternChange["action"], target: PatternChange["target"]) =>
      chosen.filter((change) => change.action === action && change.target === target);

    const removedNodes = new Set(pick("remove", "element").map((change) => change.copyId!));
    const nodeUpdates = byCopy(pick("update", "element"));
    const added = toCanvasGraph({
      nodes: pick("add", "element").map((change) => ({ ...change.node!, projectId: 0, createdAt: null })),
      edges: [],
    } as unknown as FlowData).nodes;

    const sync = <T extends { id: string; data?: unknown }>(item: T): T => {
      const origin = originOf(item.data);
      const review = origin ? reviewOf.get(origin.insertionId) : undefined;
      if (!review) return item;
      return { ...item, data: syncedOrigin(item.data, review, item.id) ?? item.data };
    };

    const { nodes: current, edges: currentEdges } = diagramStore.getState();
    const kept = current.filter((node) => !removedNodes.has(node.id));
    // Each new element goes where the pattern has it beside the copy, unless another is there (#516).
    const occupied = occupiedBy(kept);
    const placed = added.map((node) => {
      const [place] = occupiedBy([node]);
      if (!place) return node;
      const free = occupied.some((other) => covers(place, other)) ? movedToFreeSpot([node], occupied)[0] : node;
      occupied.push(...occupiedBy([free]));
      return free;
    });
    const nextNodes: DiagramNode[] = [
      ...kept
        .map((node) => ({ ...node, selected: false, ...(nodeUpdates.has(node.id) ? { data: updated(node.data, nodeUpdates.get(node.id)!) } : {}) })),
      ...placed.map((node) => ({ ...node, selected: true })),
    ].map(sync);
    const present = new Set(nextNodes.map((node) => node.id));

    const removedEdges = new Set(pick("remove", "relationship").map((change) => change.copyId!));
    const edgeUpdates = byCopy(pick("update", "relationship"));
    const asCanvasEdge = (edge: { id: string; source: string; target: string; edgeType?: string | null; sourceHandle?: string | null; targetHandle?: string | null; data?: unknown }) =>
      toCanvasGraph({ nodes: [], edges: [edge] } as unknown as FlowData).edges[0];
    const nextEdges: DiagramEdge[] = [
      ...currentEdges
        .filter((edge) => !removedEdges.has(edge.id))
        .map((edge) => {
          const updates = edgeUpdates.get(edge.id);
          if (!updates) return edge;
          const rebuilt = asCanvasEdge({
            id: edge.id,
            source: edge.source,
            target: edge.target,
            edgeType: updates.find((change) => change.edgeType)?.edgeType ?? edge.type,
            sourceHandle: edge.sourceHandle,
            targetHandle: edge.targetHandle,
            data: updated(edge.data, updates),
          });
          return { ...edge, ...rebuilt, selected: edge.selected };
        }),
      ...pick("add", "relationship").map((change) => asCanvasEdge(change.edge!)),
    ]
      // Relationships whose ends are gone go with them.
      .filter((edge) => present.has(edge.source) && present.has(edge.target))
      .map(sync);

    takeSnapshot();
    setNodes(nextNodes);
    setEdges(nextEdges);
    setReviews(null);
    toast({
      title: chosen.length === 0 ? "Kept the copies as they are" : `Applied ${chosen.length} change${chosen.length === 1 ? "" : "s"}`,
      description: "Changes declined now are not offered again.",
    });
  }, [diagramStore, reviews, setEdges, setNodes, takeSnapshot, ticked, toast]);

  /** Makes an insert's copies ordinary elements: they no longer follow the pattern. */
  const detach = useCallback(
    (insertionId: string) => {
      const strip = <T extends { data?: unknown }>(item: T): T => {
        if (originOf(item.data)?.insertionId !== insertionId) return item;
        const { pattern: _origin, ...rest } = item.data as Record<string, unknown>;
        return { ...item, data: rest };
      };
      const { nodes: current, edges: currentEdges } = diagramStore.getState();
      takeSnapshot();
      setNodes(current.map(strip));
      setEdges(currentEdges.map(strip));
      setReviews((list) => {
        const rest = list?.filter((review) => review.insertionId !== insertionId) ?? [];
        return rest.length > 0 ? rest : null;
      });
    },
    [diagramStore, setEdges, setNodes, takeSnapshot],
  );

  return {
    hasCopies,
    loading,
    start,
    dialog: { reviews, ticked, toggle, apply, detach, close },
  };
}
