import { useState } from "react";
import { useStoreApi } from "@xyflow/react";
import { EdgeLabelRenderer } from "./EdgeLabelPortal";
import {
  anchorSides,
  getAnchorPoint,
  getClosestAnchor,
  getHandleIdForSide,
  getSnapPoint,
  getSnapSide,
  type AnchorSide,
  type EdgeAnchor,
  type NodeRect,
} from "../utils/edge-utils";
import { useEdgeDrag } from "./useEdgeDrag";

export const AnchorHandles = ({
  edgeId,
  selected,
  sourceRect,
  targetRect,
  sourceAnchor,
  targetAnchor,
  onDraggingChange,
}: {
  edgeId: string;
  selected: boolean;
  sourceRect: NodeRect | null;
  targetRect: NodeRect | null;
  sourceAnchor: EdgeAnchor;
  targetAnchor: EdgeAnchor;
  onDraggingChange?: (dragging: boolean) => void;
}) => {
  const flowStore = useStoreApi();
  const [end, setEnd] = useState<"source" | "target">("source");
  const [activeSnapSide, setActiveSnapSide] = useState<AnchorSide | null>(null);
  const activeRect = end === "source" ? sourceRect : targetRect;

  const { dragging, start } = useEdgeDrag(
    edgeId,
    (point) => {
      if (!activeRect) return null;
      const snapSide = getSnapSide(activeRect, point, 16 / (flowStore.getState().transform[2] || 1));
      setActiveSnapSide(snapSide);
      const anchor: EdgeAnchor = snapSide ? { side: snapSide, offset: 0.5 } : getClosestAnchor(activeRect, point);
      // Away from a side's centre the end belongs to no handle.
      const handle = snapSide ? getHandleIdForSide(end, snapSide) : undefined;
      return end === "source"
        ? { data: { sourceAnchor: anchor }, sourceHandle: handle }
        : { data: { targetAnchor: anchor }, targetHandle: handle };
    },
    onDraggingChange,
  );

  if (!selected || !sourceRect || !targetRect) return null;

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
        onPointerDown={(event) => {
          setEnd("source");
          setActiveSnapSide(null);
          start(event);
        }}
      />
      <div
        className="nodrag nopan edge-anchor-handle"
        style={{
          transform: `translate(-50%, -50%) translate(${targetPoint.x}px,${targetPoint.y}px)`,
        }}
        onPointerDown={(event) => {
          setEnd("target");
          setActiveSnapSide(null);
          start(event);
        }}
      />
    </EdgeLabelRenderer>
  );
};
