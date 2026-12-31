import { useCallback, useMemo } from "react";
import { missingFrom, typeAttributesByType, withAddedAttributes } from "@/lib/type-attributes";
import type { DiagramNode, NodeAttribute } from "../types";
import { useDiagramModel } from "../state/DiagramModelProvider";
import { useDiagramStore } from "../state/DiagramStoreProvider";

/**
 * What the elements of the open diagram lack of the attributes their types
 * define: made before the type got them, or imported without (#582).
 */
export function useMissingTypeAttributes() {
  const { availablePartDefNodes, parentMap, isExternalNode } = useDiagramModel();
  const attributesOf = useMemo(() => typeAttributesByType(availablePartDefNodes, parentMap), [availablePartDefNodes, parentMap]);

  const missingOf = useCallback(
    (node: DiagramNode): NodeAttribute[] =>
      node.type === "part" && node.data?.typeId && !isExternalNode(node.id)
        ? missingFrom(node.data.attributes ?? [], attributesOf(node.data.typeId))
        : [],
    [attributesOf, isExternalNode],
  );

  return { missingOf, addToAll: useAddToAll(missingOf) };
}

/** Gives every element that lacks one of the wanted attributes a copy of it, as one undo step. */
export function useAddToAll(missingOf: (node: DiagramNode) => NodeAttribute[]) {
  const setNodes = useDiagramStore((state) => state.setNodes);
  const takeSnapshot = useDiagramStore((state) => state.takeSnapshot);
  return useCallback(
    (wanted: (attribute: NodeAttribute) => boolean) => {
      takeSnapshot();
      setNodes((current) =>
        current.map((node) => {
          const missing = missingOf(node).filter(wanted);
          return missing.length > 0
            ? { ...node, data: { ...node.data, attributes: withAddedAttributes(node.data.attributes ?? [], missing) } }
            : node;
        }),
      );
    },
    [missingOf, setNodes, takeSnapshot],
  );
}
