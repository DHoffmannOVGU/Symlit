import { useCallback } from "react";
import { useToast } from "@/hooks/use-toast";
import { useDiagramModel } from "../state/DiagramModelProvider";
import { useDiagramStoreApi } from "../state/DiagramStoreProvider";
import type { DiagramEdge, DiagramNode } from "../types";
import { movedNotice, movedRelationship } from "../utils/moved-relationship";
import { typeIdOf } from "../utils/relationship-defaults";

/**
 * Settles a relationship whose end was let go on another element: what it is there, by the
 * metamodel, and says so. Part of the drag's undo step.
 */
export function useMovedEnd() {
  const store = useDiagramStoreApi();
  const { toast } = useToast();
  const { relationChoiceBetween, typeMetaById } = useDiagramModel();
  return useCallback(
    (before: DiagramEdge) => {
      const { nodes, edges, setEdges } = store.getState();
      const current = edges.find((edge) => edge.id === before.id);
      if (!current || (current.source === before.source && current.target === before.target)) return;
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
    [relationChoiceBetween, store, toast, typeMetaById],
  );
}
