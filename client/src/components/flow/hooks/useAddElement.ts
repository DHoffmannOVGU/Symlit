import { useCallback, useEffect, useRef } from "react";
import { useReactFlow } from "@xyflow/react";
import { magicNodeTypeCatalog, type MagicNodeType } from "@shared/metamodel-setup";
import { dispatchDiagramEvent } from "@/lib/diagram-events";
import { newNodeId } from "@/lib/ids";
import { applyTypeStyle, pickElementStyle } from "@shared/element-style";
import { attributesForElementOfType } from "@/lib/type-attributes";
import type { DiagramNode, NodeData } from "../types";
import { useDiagramStore, useDiagramStoreApi } from "../state/DiagramStoreProvider";
import { useDiagramModel } from "../state/DiagramModelProvider";
import { shownElements } from "@shared/interfaces";
import { useNewInterfaces } from "./useNewInterfaces";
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

/** What a new element of a type starts with: the type's style, and copies of its attributes and of those of the types it specializes. */
export function startOfType(
  data: NodeData,
  typeId: string,
  { availablePartDefNodes, parentMap, partDefStyleById }: Pick<ReturnType<typeof useDiagramModel>, "availablePartDefNodes" | "parentMap" | "partDefStyleById">,
  otherStyle: Pick<AddElementOptions, "icon" | "color"> = {},
): NodeData {
  const style = partDefStyleById.get(typeId) ?? otherStyle;
  return { ...applyTypeStyle(data, pickElementStyle(style)), attributes: attributesForElementOfType(typeId, availablePartDefNodes, parentMap) };
}

/** Adds a new element to the open diagram, with the interfaces its type must have (undoable), and gives its id. */
export function useAddElement() {
  const { viewId, projectType, partDefStyleById, availablePartDefNodes, parentMap, folding } = useDiagramModel();
  const newInterfaces = useNewInterfaces();
  const diagramStore = useDiagramStoreApi();
  const setNodes = useDiagramStore((state) => state.setNodes);
  const setEdges = useDiagramStore((state) => state.setEdges);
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
    const interfaces = newInterfaces(diagramStore.getState().nodes.filter((node) => typeOf.get(node.id) === node.data.typeId && typeOf.has(node.id)));
    if (interfaces.nodes.length > 0) {
      setNodes((current) => [...current, ...interfaces.nodes]);
      setEdges((current) => [...current, ...interfaces.edges]);
    }
  }, [availablePartDefNodes, diagramStore, newInterfaces, parentMap, partDefStyleById, setEdges, setNodes]);

  return useCallback(
    (options?: AddElementOptions) => {
      takeSnapshot();
      const id = newNodeId();
      const nodeType = projectType === "metamodel" ? (options?.nodeType ?? "partdef") : "part";
      const kind = magicNodeTypeCatalog.find((entry) => entry.id === nodeType) ?? magicNodeTypeCatalog[0];
      const typeLabel = options?.typeLabel || kind.label;
      const center =
        options?.position ?? screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
      const shown = shownElements(diagramStore.getState().nodes, folding);
      const count = shown.length;
      const label = `New ${typeLabel} ${count + 1}`;

      // Dropped: where the user let go. Placed by click: the nearest free spot
      // to the middle of the screen, so it covers no other element.
      const size = { width: estimatedWidth(label), height: NODE_HEIGHT };
      const occupied = options?.position
        ? []
        : [...shown.map((other) => ({ ...other.position, ...nodeSize(other) })), ...balanceSpaceRects(screenToFlowPosition)];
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
        node.data = startOfType(node.data, options.typeId, { availablePartDefNodes, parentMap, partDefStyleById }, { icon: options.icon, color: options.color });
        if (!availablePartDefNodes.some((type) => type.id === options.typeId)) awaitingType.current.set(id, options.typeId);
      }

      const interfaces = newInterfaces([node]);
      setNodes((current) => [...current, node, ...interfaces.nodes]);
      if (interfaces.edges.length > 0) setEdges((current) => [...current, ...interfaces.edges]);
      dispatchDiagramEvent("diagram-model-node-created", {
        viewId,
        nodeId: id,
        ...(options?.typeId ? { typeId: options.typeId } : {}),
      });
      return id;
    },
    [availablePartDefNodes, diagramStore, folding, newInterfaces, parentMap, partDefStyleById, projectType, getZoom, screenToFlowPosition, setCenter, setEdges, setNodes, takeSnapshot, viewId],
  );
}
