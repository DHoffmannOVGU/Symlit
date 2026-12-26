import { useCallback, useEffect, useRef } from "react";
import { useReactFlow } from "@xyflow/react";
import { magicNodeTypeCatalog, type MagicNodeType } from "@shared/metamodel-setup";
import { dispatchDiagramEvent } from "@/lib/diagram-events";
import { newNodeId } from "@/lib/ids";
import { applyTypeStyle, pickElementStyle } from "@/lib/element-style";
import { attributesForElementOfType } from "@/lib/type-attributes";
import type { DiagramNode } from "../types";
import { useDiagramStore, useDiagramStoreApi } from "../state/DiagramStoreProvider";
import { useDiagramModel } from "../state/DiagramModelProvider";
import { NODE_HEIGHT, NODE_WIDTH, nodeSize } from "../utils/node-size";
import { findFreeSpot } from "../utils/free-spot";

export interface AddElementOptions {
  /** Element kind in a metamodel (instance models always create `part`). */
  nodeType?: MagicNodeType;
  /** Type from a referenced metamodel the new element is an instance of. */
  typeId?: string;
  typeLabel?: string;
  icon?: string;
  color?: string;
  /** Where to place it (flow coordinates); defaults to the middle of the screen. */
  position?: { x: number; y: number };
}

/** Adds a new element to the open diagram (undoable) and gives its id. */
export function useAddElement() {
  const { viewId, projectType, partDefStyleById, availablePartDefNodes, parentMap } = useDiagramModel();
  const diagramStore = useDiagramStoreApi();
  const setNodes = useDiagramStore((state) => state.setNodes);
  const takeSnapshot = useDiagramStore((state) => state.takeSnapshot);
  const { screenToFlowPosition } = useReactFlow();

  // The palette can offer a type before the diagram has loaded the metamodels' types (they
  // load separately). An element added in that moment gets its type's style and attributes
  // as soon as the type is known, unless it has been given attributes meanwhile.
  const awaitingType = useRef(new Map<string, string>());
  useEffect(() => {
    if (awaitingType.current.size === 0) return;
    const known = new Set(availablePartDefNodes.map((type) => type.id));
    const ready = Array.from(awaitingType.current).filter(([, typeId]) => known.has(typeId));
    if (ready.length === 0) return;
    for (const [nodeId] of ready) awaitingType.current.delete(nodeId);
    const typeOf = new Map(ready);
    setNodes((current) =>
      current.map((node) => {
        const typeId = typeOf.get(node.id);
        if (!typeId || node.data.typeId !== typeId || (node.data.attributes?.length ?? 0) > 0) return node;
        const style = partDefStyleById.get(typeId);
        const data = style ? applyTypeStyle(node.data, pickElementStyle(style)) : node.data;
        return { ...node, data: { ...data, attributes: attributesForElementOfType(typeId, availablePartDefNodes, parentMap) } };
      }),
    );
  }, [availablePartDefNodes, parentMap, partDefStyleById, setNodes]);

  return useCallback(
    (options?: AddElementOptions) => {
      takeSnapshot();
      const id = newNodeId();
      const nodeType = projectType === "metamodel" ? (options?.nodeType ?? "partdef") : "part";
      const kind = magicNodeTypeCatalog.find((entry) => entry.id === nodeType) ?? magicNodeTypeCatalog[0];
      const typeLabel = options?.typeLabel || kind.label;
      const center =
        options?.position ?? screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
      const count = diagramStore.getState().nodes.length;

      const node: DiagramNode = {
        id,
        type: nodeType,
        // Dropped: where the user let go. Placed by click: the middle of the
        // screen, moved to the nearest free spot so it covers no other element.
        position: options?.position
          ? { x: center.x - NODE_WIDTH / 2, y: center.y - NODE_HEIGHT / 2 }
          : findFreeSpot(
              center,
              { width: NODE_WIDTH, height: NODE_HEIGHT },
              diagramStore.getState().nodes.map((other) => ({ ...other.position, ...nodeSize(other) })),
            ),
        data: {
          label: `New ${typeLabel} ${count + 1}`,
          attributes: [],
          ...(projectType === "metamodel"
            ? { type: typeLabel, icon: options?.icon ?? kind.iconName, ...(options?.color ? { color: options.color } : {}) }
            : {}),
          ...(options?.typeId ? { type: typeLabel, typeId: options.typeId } : {}),
        },
      };
      if (options?.typeId) {
        // A typed element starts out matching its type's style.
        const style = partDefStyleById.get(options.typeId) ?? { icon: options.icon, color: options.color };
        node.data = applyTypeStyle(node.data, pickElementStyle(style));
        // ...and with copies of its type's attributes, and of the types that type specializes.
        node.data.attributes = attributesForElementOfType(options.typeId, availablePartDefNodes, parentMap);
        if (!availablePartDefNodes.some((type) => type.id === options.typeId)) awaitingType.current.set(id, options.typeId);
      }

      setNodes((current) => [...current, node]);
      dispatchDiagramEvent("diagram-model-node-created", {
        viewId,
        nodeId: id,
        ...(options?.typeId ? { typeId: options.typeId } : {}),
      });
      return id;
    },
    [availablePartDefNodes, diagramStore, parentMap, partDefStyleById, projectType, screenToFlowPosition, setNodes, takeSnapshot, viewId],
  );
}
