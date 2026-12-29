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
import { estimatedWidth, NODE_HEIGHT, NODE_WIDTH, nodeSize } from "../utils/node-size";
import { clearCanvasArea } from "../utils/fit-options";
import { findFreeSpot, freeSpot, NEW_ELEMENT_GAP, type Rect } from "../utils/free-spot";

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

/** Where the frames and labels of balance spaces are: a new element behind a label is hard to find (#568). */
const balanceSpaceRects = (toFlow: (point: { x: number; y: number }) => { x: number; y: number }): Rect[] =>
  Array.from(document.querySelectorAll('.react-flow [data-balance-frame], .react-flow [data-testid^="balance-space-label-"]'), (element) => {
    const box = element.getBoundingClientRect();
    const start = toFlow({ x: box.left, y: box.top });
    const end = toFlow({ x: box.right, y: box.bottom });
    return { ...start, width: end.x - start.x, height: end.y - start.y };
  });

/** In sight: with room for a line to the elements around it, or closer to them where there is no such place. Null when the view is full. */
function freeSpotInView(center: { x: number; y: number }, size: { width: number; height: number }, occupied: Rect[], toFlow: (point: { x: number; y: number }) => { x: number; y: number }) {
  const area = clearCanvasArea();
  if (!area) return null;
  const [start, end] = [toFlow({ x: area.left, y: area.top }), toFlow({ x: area.right, y: area.bottom })];
  const view = { ...start, width: end.x - start.x, height: end.y - start.y };
  return freeSpot(center, size, occupied, NEW_ELEMENT_GAP, view) ?? freeSpot(center, size, occupied, undefined, view);
}

/** Adds a new element to the open diagram (undoable) and gives its id. */
export function useAddElement() {
  const { viewId, projectType, partDefStyleById, availablePartDefNodes, parentMap } = useDiagramModel();
  const diagramStore = useDiagramStoreApi();
  const setNodes = useDiagramStore((state) => state.setNodes);
  const takeSnapshot = useDiagramStore((state) => state.takeSnapshot);
  const { screenToFlowPosition, setCenter, getZoom } = useReactFlow();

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
      const label = `New ${typeLabel} ${count + 1}`;

      // Dropped: where the user let go. Placed by click: the nearest free spot
      // to the middle of the screen, so it covers no other element.
      const size = { width: estimatedWidth(label), height: NODE_HEIGHT };
      const occupied = options?.position
        ? []
        : [...diagramStore.getState().nodes.map((other) => ({ ...other.position, ...nodeSize(other) })), ...balanceSpaceRects(screenToFlowPosition)];
      const inView = options?.position
        ? { x: center.x - NODE_WIDTH / 2, y: center.y - NODE_HEIGHT / 2 }
        : freeSpotInView(center, size, occupied, screenToFlowPosition);
      const position = inView ?? findFreeSpot(center, size, occupied, NEW_ELEMENT_GAP);
      // The view is full: go to where it is.
      if (!inView && document.querySelector(".react-flow")) {
        void setCenter(position.x + size.width / 2, position.y + size.height / 2, { zoom: getZoom() });
      }

      const node: DiagramNode = {
        id,
        type: nodeType,
        position,
        data: {
          label,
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
    [availablePartDefNodes, diagramStore, parentMap, partDefStyleById, projectType, getZoom, screenToFlowPosition, setCenter, setNodes, takeSnapshot, viewId],
  );
}
