import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useReactFlow } from "@xyflow/react";
import type { CustomEdgeData, DiagramEdge } from "../types";
import { useDiagramStoreApi } from "../state/DiagramStoreProvider";

type Point = { x: number; y: number };

/** What a move changes: these fields of the relationship's data, the handles its ends are on, and its elements. */
type EdgeChange = Pick<Partial<DiagramEdge>, "sourceHandle" | "targetHandle" | "source" | "target"> & { data: Partial<CustomEdgeData> };

/**
 * Dragging one of a relationship's handles. `start` goes on the handle's pointer down; `move`
 * gets the pointer's place in the diagram on every move and says what changes on the relationship
 * (null: nothing). The drag is one undo step, recorded before its first change, so pressing a
 * handle without moving it records nothing. `onDropped` hears when a drag that changed something ends.
 */
export function useEdgeDrag(
  edgeId: string,
  move: (point: Point) => EdgeChange | null,
  onDraggingChange?: (dragging: boolean) => void,
  onDropped?: () => void,
) {
  const { screenToFlowPosition } = useReactFlow();
  const store = useDiagramStoreApi();
  const [dragging, setDragging] = useState(false);
  // The latest `move`: it reads where the elements are now, while the listeners stay for the whole drag.
  const latestMove = useRef(move);
  latestMove.current = move;
  const latestDropped = useRef(onDropped);
  latestDropped.current = onDropped;

  useEffect(() => {
    if (!dragging) return;
    let recorded = false;

    const handleMove = (event: PointerEvent) => {
      const change = latestMove.current(screenToFlowPosition({ x: event.clientX, y: event.clientY }));
      if (!change) return;
      const { setEdges, takeSnapshot } = store.getState();
      if (!recorded) takeSnapshot();
      recorded = true;
      setEdges((edges) =>
        edges.map((edge) =>
          edge.id === edgeId ? { ...edge, ...change, data: { ...edge.data, ...change.data } as CustomEdgeData } : edge,
        ),
      );
    };
    const handleUp = () => {
      setDragging(false);
      if (recorded) latestDropped.current?.();
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
    };
  }, [dragging, edgeId, screenToFlowPosition, store]);

  useEffect(() => {
    onDraggingChange?.(dragging);
  }, [dragging, onDraggingChange]);

  const start = useCallback(
    (event: ReactPointerEvent): Point => {
      event.preventDefault();
      event.stopPropagation();
      setDragging(true);
      return screenToFlowPosition({ x: event.clientX, y: event.clientY });
    },
    [screenToFlowPosition],
  );

  return { dragging, start };
}
