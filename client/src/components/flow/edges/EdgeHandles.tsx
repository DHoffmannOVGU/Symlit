import { useRef, useState, type PointerEvent } from "react";
import { useStoreApi } from "@xyflow/react";
import { EdgeLabelRenderer } from "./EdgeLabelPortal";
import {
  anchorSides,
  getAnchorPoint,
  getClosestAnchor,
  getHandleIdForSide,
  getNodeRect,
  getSnapPoint,
  getSnapSide,
  type AnchorSide,
  type EdgeAnchor,
  type NodeRect,
} from "../utils/edge-utils";
import { useDiagramModel } from "../state/DiagramModelProvider";
import { useDiagramStoreApi } from "../state/DiagramStoreProvider";
import type { DiagramEdge } from "../types";
import { elementForEnd } from "../utils/moved-relationship";
import { useEdgeDrag } from "./useEdgeDrag";
import { useMovedEnd } from "./useMovedEnd";

interface AnchorHandlesProps {
  edgeId: string;
  sourceRect: NodeRect | null;
  targetRect: NodeRect | null;
  sourceAnchor: EdgeAnchor;
  targetAnchor: EdgeAnchor;
  onDraggingChange?: (dragging: boolean) => void;
}

/**
 * The round handles at the ends of a selected relationship. Dragged, an end slides along the edge
 * of its element; over another element it goes to that one (#658), and back when the pointer leaves it.
 */
export const AnchorHandles = ({ selected, ...props }: AnchorHandlesProps & { selected: boolean }) =>
  selected ? <SelectedAnchorHandles {...props} /> : null;

const SelectedAnchorHandles = ({ edgeId, sourceRect, targetRect, sourceAnchor, targetAnchor, onDraggingChange }: AnchorHandlesProps) => {
  const flowStore = useStoreApi();
  const diagramStore = useDiagramStoreApi();
  const settleMovedEnd = useMovedEnd();
  const { folding } = useDiagramModel();
  /** The relationship as it was when the drag began. */
  const before = useRef<DiagramEdge | null>(null);
  const [end, setEnd] = useState<"source" | "target">("source");
  const [activeSnapSide, setActiveSnapSide] = useState<AnchorSide | null>(null);
  const activeRect = end === "source" ? sourceRect : targetRect;

  const { dragging, start } = useEdgeDrag(
    edgeId,
    (point) => {
      const original = before.current;
      if (!original) return null;
      const { nodeLookup, transform } = flowStore.getState();
      const zoom = transform[2] || 1;
      // An interface folded into its part is not on the canvas: its end is at the part.
      const shown = (id: string) => folding.shownAt.get(id) ?? id;
      const from = shown(original[end]);
      const rects = Array.from(nodeLookup, ([id, node]) => [id, getNodeRect(node)] as const);
      const element = elementForEnd(point, rects, from, shown(original[end === "source" ? "target" : "source"]), 8 / zoom) ?? from;
      const rect = getNodeRect(nodeLookup.get(element));
      if (!rect) return null;
      const snapSide = getSnapSide(rect, point, 16 / zoom);
      setActiveSnapSide(snapSide);
      const anchor: EdgeAnchor = snapSide ? { side: snapSide, offset: 0.5 } : getClosestAnchor(rect, point);
      // Away from a side's centre the end belongs to no handle.
      const handle = snapSide ? getHandleIdForSide(end, snapSide) : undefined;
      const to = element === from ? original[end] : element;
      return end === "source"
        ? { source: to, data: { sourceAnchor: anchor }, sourceHandle: handle }
        : { target: to, data: { targetAnchor: anchor }, targetHandle: handle };
    },
    onDraggingChange,
    () => before.current && settleMovedEnd(before.current),
  );

  if (!sourceRect || !targetRect) return null;

  const grab = (grabbed: "source" | "target") => (event: PointerEvent) => {
    before.current = diagramStore.getState().edges.find((edge) => edge.id === edgeId) ?? null;
    setEnd(grabbed);
    setActiveSnapSide(null);
    start(event);
  };

  const sourcePoint = getAnchorPoint(sourceRect, sourceAnchor);
  const targetPoint = getAnchorPoint(targetRect, targetAnchor);

  return (
    <EdgeLabelRenderer>
      {dragging && activeRect && (
        <>
          {anchorSides.map((side) => {
            const snapPoint = getSnapPoint(activeRect, side);
            const isActive = activeSnapSide === side;
            return (
              <div
                key={side}
                className={`nodrag nopan edge-anchor-snap-point${isActive ? " is-active" : ""}`}
                style={{
                  transform: `translate(-50%, -50%) translate(${snapPoint.x}px,${snapPoint.y}px)`,
                }}
              />
            );
          })}
        </>
      )}
      <div
        className="nodrag nopan edge-anchor-handle"
        style={{
          transform: `translate(-50%, -50%) translate(${sourcePoint.x}px,${sourcePoint.y}px)`,
        }}
        onPointerDown={grab("source")}
      />
      <div
        className="nodrag nopan edge-anchor-handle"
        style={{
          transform: `translate(-50%, -50%) translate(${targetPoint.x}px,${targetPoint.y}px)`,
        }}
        onPointerDown={grab("target")}
      />
    </EdgeLabelRenderer>
  );
};
