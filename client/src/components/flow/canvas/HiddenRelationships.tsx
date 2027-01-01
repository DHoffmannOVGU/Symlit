import { createElement, useCallback, useMemo, useRef, type ReactNode } from "react";
import { HiddenRelationshipsContext, type HiddenRelationshipsValue } from "../nodes/hidden-relationships-context";
import { useQuery } from "@tanstack/react-query";
import { useShallow } from "zustand/react/shallow";
import { api, buildUrl } from "@shared/routes";
import { relationshipKey } from "@shared/relationship-copies";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { ToastAction } from "@/components/ui/toast";
import { withFoldedInterfaces } from "@shared/interfaces";
import { useDiagramModel } from "../state/DiagramModelProvider";
import { useDiagramStore, useDiagramStoreApi } from "../state/DiagramStoreProvider";
import { toCanvasGraph } from "../hooks/diagram-serialization";

/*
 * Relationships shown in other diagrams between elements this diagram shows,
 * that it does not show (#130). A badge on an element says how many it has,
 * and showing an element offers them. Shown, each is a linked copy: the same
 * relationship, kept in step with the other diagrams when saved.
 */

type Offered = { key: string; viewIds: number[]; copy: { id: string; source: string; target: string; data?: unknown } };

const fetchHidden = async (viewId: number, nodeId?: string): Promise<Offered[]> => {
  const url = buildUrl(api.flow.hiddenRelationships.path, { viewId });
  const res = await apiRequest("GET", nodeId ? `${url}?nodeId=${encodeURIComponent(nodeId)}` : url);
  return api.flow.hiddenRelationships.responses[200].parse(await res.json()).relationships as Offered[];
};

/** Adds the offered copies the diagram can take: both ends here, not shown yet. */
function useAddCopies() {
  const store = useDiagramStoreApi();
  return useCallback(
    (offered: Offered[]) => {
      const { nodes, edges, setEdges, takeSnapshot } = store.getState();
      const placed = new Set(nodes.map((node) => node.id));
      const shown = new Set(edges.map((edge) => relationshipKey(edge)));
      const fresh = offered.filter(
        (item) => placed.has(item.copy.source) && placed.has(item.copy.target) && !shown.has(item.key),
      );
      if (fresh.length === 0) return 0;
      const graph = toCanvasGraph({ nodes: [], edges: fresh.map((item) => item.copy) } as never);
      takeSnapshot();
      setEdges([...edges, ...graph.edges]);
      return fresh.length;
    },
    [store],
  );
}

export function HiddenRelationshipsProvider({ children }: { children: ReactNode }) {
  const { viewId, folding } = useDiagramModel();
  const revision = useDiagramStore((state) => state.revision);
  // Which elements and relationships are here, not where they are: every element card reads
  // this provider, so a value that changed with each drag step or selection re-rendered all of them.
  const nodeIds = useDiagramStore(useShallow((state) => state.nodes.map((node) => node.id)));
  const edgeKeys = useDiagramStore(useShallow((state) => state.edges.map(relationshipKey)));
  const addCopies = useAddCopies();
  const query = useQuery({
    queryKey: [api.flow.hiddenRelationships.path, viewId, revision],
    queryFn: () => fetchHidden(viewId),
    enabled: Number.isFinite(viewId),
    staleTime: 30_000,
    // Each save makes a new revision: keep the last answer for this diagram
    // until the new one arrives, so the badges do not blink out meanwhile.
    placeholderData: (previous, previousQuery) => (previousQuery?.queryKey[1] === viewId ? previous : undefined),
  });

  // As the diagram is now: its elements and the relationships it shows.
  const hidden = useMemo(() => {
    const placed = new Set(nodeIds);
    const shown = new Set(edgeKeys);
    return (query.data ?? []).filter(
      (item) => placed.has(item.copy.source) && placed.has(item.copy.target) && !shown.has(item.key),
    );
  }, [edgeKeys, nodeIds, query.data]);

  // The value below changes only when a badge's count does: every element
  // card reads it, and the list is fetched again after each save.
  const lastCounts = useRef(new Map<string, number>());
  const counts = useMemo(() => {
    const result = new Map<string, number>();
    for (const item of hidden) {
      // One of a folded interface is counted on the part it is folded into.
      const [source, target] = [item.copy.source, item.copy.target].map((id) => folding.shownAt.get(id) ?? id);
      result.set(source, (result.get(source) ?? 0) + 1);
      if (target !== source) result.set(target, (result.get(target) ?? 0) + 1);
    }
    const previous = lastCounts.current;
    const same = previous.size === result.size && Array.from(result).every(([nodeId, count]) => previous.get(nodeId) === count);
    if (!same) lastCounts.current = result;
    return lastCounts.current;
  }, [folding, hidden]);
  const latestHidden = useRef(hidden);
  latestHidden.current = hidden;

  const value = useMemo<HiddenRelationshipsValue>(
    () => ({
      countFor: (nodeId) => counts.get(nodeId) ?? 0,
      show: (nodeId) => {
        const offered = latestHidden.current;
        const own = nodeId ? withFoldedInterfaces([nodeId], folding) : null;
        return addCopies(own ? offered.filter((item) => own.has(item.copy.source) || own.has(item.copy.target)) : offered);
      },
    }),
    [addCopies, counts, folding],
  );
  return createElement(HiddenRelationshipsContext.Provider, { value }, children);
}

/**
 * After an element is shown in the diagram: offers the relationships it has
 * in other diagrams to elements shown here. `nodeIds`: the element, and the
 * interfaces that came with it.
 */
export function useOfferRelationships() {
  const { viewId } = useDiagramModel();
  const { toast } = useToast();
  const addCopies = useAddCopies();
  return useCallback(
    async (nodeIds: string[], label: string) => {
      let offered: Offered[];
      try {
        offered =
          nodeIds.length === 1
            ? await fetchHidden(viewId, nodeIds[0])
            : (await fetchHidden(viewId)).filter((item) => nodeIds.includes(item.copy.source) || nodeIds.includes(item.copy.target));
      } catch {
        return;
      }
      if (offered.length === 0) return;
      const count = offered.length;
      toast({
        title: `${label} has ${count} relationship${count === 1 ? "" : "s"} to elements here`,
        description: "They are shown in other diagrams. Show them here too, as the same relationships.",
        action: createElement(
          ToastAction,
          {
            altText: "Show the relationships",
            onClick: () => addCopies(offered),
            "data-testid": "button-show-hidden-relationships",
          } as never,
          "Show",
        ) as never,
      });
    },
    [addCopies, toast, viewId],
  );
}
