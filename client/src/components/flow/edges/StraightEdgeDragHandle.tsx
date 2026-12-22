import { useRef } from "react";
import { EdgeLabelRenderer } from "./EdgeLabelPortal";
import {
  clamp,
  getAnchorPoint,
  type EdgeAnchor,
  type NodeRect,
} from "../utils/edge-utils";
import { useEdgeDrag } from "./useEdgeDrag";

export const StraightEdgeDragHandle = ({
  edgeId,
  selected,
  sourceRect,
  targetRect,
  sourceAnchor,
  targetAnchor,
  midX,
  midY,
  pathType,
  onDraggingChange,
}: {
  edgeId: string;
  selected: boolean;
  sourceRect: NodeRect | null;
  targetRect: NodeRect | null;
  sourceAnchor: EdgeAnchor;
  targetAnchor: EdgeAnchor;
  midX: number;
  midY: number;
  pathType?: string;
  onDraggingChange?: (dragging: boolean) => void;
}) => {
  const dragState = useRef<{
    startPoint: { x: number; y: number };
    sourceOffset: number;
    targetOffset: number;
  } | null>(null);

  const isStraight = pathType === "straight";
  const sourceSide = sourceAnchor.side;
  const targetSide = targetAnchor.side;
  const isVerticalSides =
    (sourceSide === "top" || sourceSide === "bottom") &&
    (targetSide === "top" || targetSide === "bottom");
  const isHorizontalSides =
    (sourceSide === "left" || sourceSide === "right") &&
    (targetSide === "left" || targetSide === "right");

  const anchoredSource = sourceRect
    ? getAnchorPoint(sourceRect, sourceAnchor)
    : null;
  const anchoredTarget = targetRect
    ? getAnchorPoint(targetRect, targetAnchor)
    : null;

  const dx =
    anchoredSource && anchoredTarget ? anchoredTarget.x - anchoredSource.x : 0;
  const dy =
    anchoredSource && anchoredTarget ? anchoredTarget.y - anchoredSource.y : 0;

  const isVertical = isVerticalSides;
  const isHorizontal = isHorizontalSides;

  const { start } = useEdgeDrag(
    edgeId,
    (point) => {
      const from = dragState.current;
      if (!from || !sourceRect || !targetRect || (!isVertical && !isHorizontal)) return null;
      const [delta, sourceLength, targetLength] = isVertical
        ? [point.x - from.startPoint.x, sourceRect.width, targetRect.width]
        : [point.y - from.startPoint.y, sourceRect.height, targetRect.height];
      return {
        data: {
          sourceAnchor: { ...sourceAnchor, offset: clamp(from.sourceOffset + delta / (sourceLength || 1)) },
          targetAnchor: { ...targetAnchor, offset: clamp(from.targetOffset + delta / (targetLength || 1)) },
        },
      };
    },
    onDraggingChange,
  );

  if (
    !selected ||
    !isStraight ||
    !sourceRect ||
    !targetRect ||
    (!isVertical && !isHorizontal)
  ) {
    return null;
  }

  const cursor = isVertical ? "ew-resize" : "ns-resize";
  const angle =
    anchoredSource && anchoredTarget ? (Math.atan2(dy, dx) * 180) / Math.PI : 0;
  const rotation = ` rotate(${angle}deg)`;

  return (
    <EdgeLabelRenderer>
      <div
        className="nodrag nopan edge-drag-handle"
        style={{
          transform: `translate(-50%, -50%) translate(${midX}px,${midY}px)${rotation}`,
          cursor,
        }}
        onPointerDown={(event) => {
          dragState.current = {
            startPoint: start(event),
            sourceOffset: sourceAnchor.offset,
            targetOffset: targetAnchor.offset,
          };
        }}
      />
    </EdgeLabelRenderer>
  );
};
