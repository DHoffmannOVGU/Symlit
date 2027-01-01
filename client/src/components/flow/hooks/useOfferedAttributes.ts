import { useCallback, useMemo } from "react";
import { missingFrom } from "@/lib/type-attributes";
import type { DiagramNode, NodeAttribute } from "../types";
import { useDiagramModel } from "../state/DiagramModelProvider";
import { useDiagramStore } from "../state/DiagramStoreProvider";
import { attributesByKind } from "../utils/attribute-suggestions";
import { isWithoutType } from "@shared/model-validation";
import { useAddToAll, useMissingTypeAttributes } from "./useMissingTypeAttributes";

/**
 * What the table offers an element that does not have an attribute yet: those
 * its type defines (#582), and without a type those that others of its kind
 * got by hand, so that a list of boats fills a column after its first row (#657).
 */
export function useOfferedAttributes() {
  const { missingOf } = useMissingTypeAttributes();
  const { projectType, isExternalNode } = useDiagramModel();
  const nodes = useDiagramStore((state) => state.nodes);
  const byKind = useMemo(() => attributesByKind(projectType === "instance" ? nodes : []), [nodes, projectType]);

  const offeredTo = useCallback(
    (node: DiagramNode): NodeAttribute[] =>
      node.type === "part" && isWithoutType(node.data) && !isExternalNode(node.id)
        ? missingFrom(node.data?.attributes ?? [], byKind(node))
        : missingOf(node),
    [byKind, isExternalNode, missingOf],
  );

  return { offeredTo, addToAll: useAddToAll(offeredTo) };
}
