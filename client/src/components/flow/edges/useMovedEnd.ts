import { useCallback } from "react";
import { useToast } from "@/hooks/use-toast";
import { useDiagramModel } from "../state/DiagramModelProvider";
import { useDiagramStoreApi } from "../state/DiagramStoreProvider";
import type { DiagramEdge, DiagramNode } from "../types";
import { movedNotice, movedRelationship } from "../utils/moved-relationship";
import { useConnectionWays } from "../hooks/useConnections";
import { typeIdOf } from "../utils/relationship-defaults";

/**
 * Settles a relationship whose end was let go on another element: what it is there, by the
 * metamodel, and says so. Part of the drag's undo step.
 */
export function useMovedEnd() {
  const store = useDiagramStoreApi();
  const { toast } = useToast();
  const { relationChoiceBetween, typeMetaById } = useDiagramModel();
  const waysBetween = useConnectionWays();
  return useCallback(
    (before: DiagramEdge) => {
      const { nodes, edges, setEdges } = store.getState();
      const dropped = edges.find((edge) => edge.id === before.id);
      if (!dropped || (dropped.source === before.source && dropped.target === before.target)) return;
      // Let go on a part whose interfaces are folded, it goes to the one it fits, if it fits one (#217).
      const end = (id: string) => nodes.find((node) => node.id === id);
      const ways = waysBetween(end(dropped.source), end(dropped.target))?.ways.filter(
        (way) => (way.source === dropped.source || way.target === dropped.target) && !way.turned,
      );
      const way = ways?.find((each) => each.relation.label === dropped.data?.label) ?? ways?.[0];
      const current = way ? { ...dropped, source: way.source, target: way.target } : dropped;
      const source = nodes.find((node) => node.id === current.source);
      const target = nodes.find((node) => node.id === current.target);
      const choice = relationChoiceBetween(source, target);
      const { edge, allowed } = movedRelationship(current, choice);
      setEdges((all) => all.map((other) => (other.id === edge.id ? edge : other)));
      const nameOf = (node: DiagramNode | undefined) => node?.data?.label?.trim() || "an unnamed element";
      const typeOf = (node: DiagramNode | undefined) => typeMetaById.get(typeIdOf(node, typeMetaById) ?? "")?.label || nameOf(node);
      toast(
        movedNotice(
          { before: before.data?.label, after: edge.data?.label },
          allowed,
          { source: nameOf(source), target: nameOf(target), sourceType: typeOf(source), targetType: typeOf(target) },
          choice.free ? [] : choice.relations,
        ),
      );
    },
    [relationChoiceBetween, store, toast, typeMetaById, waysBetween],
  );
}
