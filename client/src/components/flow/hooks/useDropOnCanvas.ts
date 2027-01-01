import { attributesFromRelation } from "@/lib/type-attributes";
import { useCallback, useEffect, useRef, useState } from "react";
import { useReactFlow } from "@xyflow/react";
import { normalizeHandleId } from "@shared/relationships";
import { dispatchDiagramEvent } from "@/lib/diagram-events";
import { newEdgeId, newNodeId } from "@/lib/ids";
import { magicNodeTypeCatalog } from "@shared/metamodel-setup";
import { applyTypeStyle, pickElementStyle } from "@shared/element-style";
import { attributesForElementOfType } from "@/lib/type-attributes";
import type { NodeData } from "../types";
import { useDiagramStore, useDiagramStoreApi } from "../state/DiagramStoreProvider";
import { useDiagramModel } from "../state/DiagramModelProvider";
import { OPPOSITE_SIDE } from "../utils/edge-utils";
import { EDGE_CREATE_DISTANCE_PX, EDGE_CREATE_MARKER_DELAY_MS, EDGE_CREATE_MARKER_MOVE_THRESHOLD_PX } from "../utils/edge-create";
import { NODE_HEIGHT, NODE_WIDTH } from "../utils/node-size";
import { defaultRelation, newRelationshipEdge, relationsToDraw, typeIdOf } from "../utils/relationship-defaults";
import { useNewInterfaces } from "./useNewInterfaces";
import { useAddRelationship, useDrawnNotice } from "./useConnectElements";

type ConnectionSource = { nodeId: string; handleId?: string | null };
type NewElementOptions = { typeId?: string; typeLabel?: string; icon?: string; color?: string };

/** Space the menu for the new element needs, to keep it on screen. */
const MENU_SIZE = { width: 240, height: 260 };

/**
 * Dragging a relationship from an element onto empty canvas: let go
 * away from the element, or after a short rest near it, a placeholder element
 * appears with a menu asking which type of element to create. Choosing one turns the placeholder into
 * that element and connects it (one undo step); cancelling removes it.
 */
export function useDropOnCanvas() {
  const diagramStore = useDiagramStoreApi();
  const setNodes = useDiagramStore((state) => state.setNodes);
  const takeSnapshot = useDiagramStore((state) => state.takeSnapshot);
  const { viewId, projectType, relationEdges, typeMetaById, parentMap, fitMap, partDefStyleById, availablePartDefNodes } = useDiagramModel();
  const { screenToFlowPosition } = useReactFlow();
  const addRelationship = useAddRelationship();
  const sayHowDrawn = useDrawnNotice();
  const newInterfaces = useNewInterfaces();
  const setEdges = useDiagramStore((state) => state.setEdges);

  /** The element a relationship is being dragged from (drives canvas highlighting). */
  const [connectingFromNodeId, setConnectingFromNodeId] = useState<string | null>(null);
  const [pendingSource, setPendingSource] = useState<ConnectionSource | null>(null);
  const pendingSourceRef = useRef<ConnectionSource | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; ghostId: string } | null>(null);
  const startPointRef = useRef<{ x: number; y: number } | null>(null);
  const lastMoveAtRef = useRef<number | null>(null);
  const lastMovePointRef = useRef<{ x: number; y: number } | null>(null);

  const setSource = (source: ConnectionSource | null) => {
    pendingSourceRef.current = source;
    setPendingSource(source);
  };

  const removePlaceholder = useCallback(
    (ghostId: string) => setNodes((current) => current.filter((node) => node.id !== ghostId)),
    [setNodes],
  );

  const closeMenu = useCallback(() => {
    if (!menu) return;
    removePlaceholder(menu.ghostId);
    setMenu(null);
    setSource(null);
  }, [menu, removePlaceholder]);

  useEffect(() => {
    if (!menu) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      closeMenu();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [menu, closeMenu]);

  const handleConnectStart = useCallback(
    (event: MouseEvent | TouchEvent, params: { nodeId?: string | null; handleId?: string | null }) => {
      const at = "touches" in event ? event.touches[0] : event;
      startPointRef.current = at ? { x: at.clientX, y: at.clientY } : null;
      lastMoveAtRef.current = Date.now();
      lastMovePointRef.current = null;
      setConnectingFromNodeId(params?.nodeId ?? null);
      setSource(params?.nodeId ? { nodeId: params.nodeId, handleId: params.handleId } : null);
    },
    [],
  );

  // Near its element the menu only opens when the pointer has rested, so a slip does nothing.
  useEffect(() => {
    if (!connectingFromNodeId) return;
    const onPointerMove = (event: PointerEvent) => {
      const point = { x: event.clientX, y: event.clientY };
      const last = lastMovePointRef.current;
      if (!last || Math.hypot(point.x - last.x, point.y - last.y) > EDGE_CREATE_MARKER_MOVE_THRESHOLD_PX) {
        lastMoveAtRef.current = Date.now();
        lastMovePointRef.current = point;
      }
    };
    window.addEventListener("pointermove", onPointerMove);
    return () => window.removeEventListener("pointermove", onPointerMove);
  }, [connectingFromNodeId]);

  const handleConnectEnd = useCallback(
    (event: MouseEvent | TouchEvent, connected = false) => {
      setConnectingFromNodeId(null);
      const target = event?.target as Element | null;
      const overCanvas = !!target?.closest?.(".react-flow, .react-flow__renderer, .react-flow__pane");
      const overElement = !!target?.closest?.(".react-flow__node, .react-flow__handle");
      const source = pendingSourceRef.current;
      const rested = Date.now() - (lastMoveAtRef.current ?? Date.now()) >= EDGE_CREATE_MARKER_DELAY_MS;
      const at = "changedTouches" in event && event.changedTouches?.[0] ? event.changedTouches[0] : (event as MouseEvent);
      const point = { x: at.clientX, y: at.clientY };
      const start = startPointRef.current;
      const led = !!start && Math.hypot(point.x - start.x, point.y - start.y) >= EDGE_CREATE_DISTANCE_PX;
      if (connected || !overCanvas || overElement || !source || !(rested || led)) {
        setSource(null);
        return;
      }

      const flowPoint = screenToFlowPosition(point);
      const ghostId = newNodeId();
      const count = diagramStore.getState().nodes.length;
      setNodes((current) => [
        ...current,
        {
          id: ghostId,
          type: projectType === "metamodel" ? "partdef" : "part",
          position: { x: flowPoint.x - NODE_WIDTH / 2, y: flowPoint.y - NODE_HEIGHT / 2 },
          data: {
            label: `New Object ${count + 1}`,
            description: "",
            attributes: [],
            isDraft: true,
          },
        },
      ]);
      setMenu({
        x: Math.min(Math.max(16, point.x + 8), window.innerWidth - MENU_SIZE.width - 16),
        y: Math.min(Math.max(16, point.y + 8), window.innerHeight - MENU_SIZE.height - 16),
        ghostId,
      });
    },
    [diagramStore, projectType, screenToFlowPosition, setNodes],
  );

  /** Turns the placeholder into an element of the chosen type and connects it. */
  const createFromMenu = useCallback(
    (options?: NewElementOptions) => {
      const source = pendingSourceRef.current;
      if (!menu || !source) return;
      const { ghostId } = menu;
      const { nodes, edges } = diagramStore.getState();
      const typeLabel = options?.typeLabel || "Object";
      const sourceNode = nodes.find((node) => node.id === source.nodeId);
      const drawn =
        projectType === "instance"
          ? relationsToDraw(typeIdOf(sourceNode, typeMetaById), options?.typeId, fitMap, relationEdges)
          : { matches: [], turned: false, refused: false };
      const suggested = defaultRelation(drawn.matches);

      // Undo returns to the diagram before the drag, without the placeholder element.
      takeSnapshot(nodes.filter((node) => node.id !== ghostId), edges);
      setNodes((current) =>
        current.map((node) => {
          if (node.id !== ghostId) return node;
          const data = (node.data as NodeData | undefined) ?? {};
          // The default is an Object, as the sidebar makes one (#538).
          const typeId = options?.typeId;
          const kindId = typeId ?? (projectType === "instance" ? magicNodeTypeCatalog[0].builtInTypeId : undefined);
          const nextData: NodeData = {
            ...data,
            label: data.label || `New ${typeLabel}`,
            type: projectType === "metamodel" || projectType === "instance" ? typeLabel : data.type,
            typeId: kindId,
            icon: projectType === "metamodel" ? options?.icon || data.icon : data.icon,
            color: projectType === "metamodel" ? options?.color || data.color : data.color,
            inheritStyle: undefined,
            isDraft: false,
          };
          return {
            ...node,
            type: projectType === "metamodel" ? "partdef" : node.type,
            // A typed element starts out matching its type's style, with copies of its attributes.
            data: typeId
              ? {
                  ...applyTypeStyle(
                    nextData,
                    pickElementStyle(partDefStyleById.get(typeId) ?? { icon: options?.icon, color: options?.color }),
                  ),
                  attributes: attributesForElementOfType(typeId, availablePartDefNodes, parentMap),
                }
              : nextData,
          };
        }),
      );
      const sourceSide = normalizeHandleId("source", source.handleId);
      addRelationship(
        newRelationshipEdge({
          id: newEdgeId(),
          source: drawn.turned ? ghostId : source.nodeId,
          target: drawn.turned ? source.nodeId : ghostId,
          sourceHandle: drawn.turned ? OPPOSITE_SIDE[sourceSide] : sourceSide,
          targetHandle: drawn.turned ? sourceSide : OPPOSITE_SIDE[sourceSide],
          edgeType: suggested?.edgeType ?? "association",
          label: suggested?.label,
          relationId: suggested?.id,
          attributes: attributesFromRelation(suggested),
        }),
      );
      const { nodes: created } = diagramStore.getState();
      const interfaces = newInterfaces(created.filter((node) => node.id === ghostId));
      if (interfaces.nodes.length > 0) {
        setNodes((current) => [...current, ...interfaces.nodes]);
        setEdges((current) => [...current, ...interfaces.edges]);
      }
      sayHowDrawn(drawn, sourceNode, created.find((node) => node.id === ghostId), suggested?.label);
      dispatchDiagramEvent("diagram-model-node-created", { viewId, nodeId: ghostId });
      setMenu(null);
      setSource(null);
    },
    [addRelationship, availablePartDefNodes, diagramStore, menu, newInterfaces, parentMap, fitMap, partDefStyleById, projectType, relationEdges, sayHowDrawn, setEdges, setNodes, takeSnapshot, typeMetaById, viewId],
  );

  return {
    connectingFromNodeId,
    pendingConnectionSource: pendingSource,
    edgeCreateMenu: menu,
    handleConnectStart,
    handleConnectEnd,
    closeEdgeCreateMenu: closeMenu,
    finalizeEdgeCreateNode: createFromMenu,
  };
}
