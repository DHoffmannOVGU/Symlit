import { useCallback, useMemo, useState } from "react";
import { EdgeLabelRenderer } from "./EdgeLabelPortal";
import {
  BaseEdge,
  type EdgeProps,
  useStore,
} from "@xyflow/react";
import { getNodeIcon } from "@/lib/node-icons";
import { Pencil as PencilIcon, RefreshCw as RefreshCwIcon, Trash2 as Trash2Icon } from "lucide-react";
import { dispatchDiagramEvent } from "@/lib/diagram-events";
import { AnchorHandles } from "./EdgeHandles";
import { StraightEdgeDragHandle } from "./StraightEdgeDragHandle";
import {
  getAnchorPoint,
  getLineStyle,
  getNodeRect,
  getPathFunctionForAnchors,
  getEdgeMarkerOverrides,
  positionToAnchor,
  sideToPosition,
  DEFAULT_EDGE_STROKE_COLOR,
  type CustomEdgeData,
} from "../utils/edge-utils";
import { EdgeRelationConfirmationControl } from "./EdgeRelationConfirmation";
import { fitRoute, routeLabelPoint, routePath } from "@shared/edge-route";
import { quantityLabel, relationshipQuantity } from "@shared/relationships";

export type EdgeAction =
  | "edit"
  | "delete"
  | "toggle-type"
  | "reverse-direction";

export interface CustomEdgeConfig {
  /** Lucide icon name used for the "switch edge type" toolbar button. */
  toolbarIconName: string;
  /** Optional override for `markerStart` (e.g. aggregation diamond). */
  markerStartOverride?: string;
  /** When set, applied as inline `zIndex` on the label/toolbar containers. */
  labelZIndex?: number;
  /** Shown, muted, where the relationship has no label of its own. */
  fallbackLabel?: string;
}

export const dispatchEdgeAction = (edgeId: string, action: EdgeAction) => {
  dispatchDiagramEvent("diagram-edge-action-request", { edgeId, action });
};

interface BaseCustomEdgeProps extends EdgeProps {
  config: CustomEdgeConfig;
}

export const BaseCustomEdge = ({
  id,
  source,
  target,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  style = {},
  data,
  selected,
  markerStart,
  markerEnd,
  type,
  config,
}: BaseCustomEdgeProps) => {
  const [isManipulating, setIsManipulating] = useState(false);
  // React Flow's EdgeTypes registry erases each custom edge's data generic.
  // Diagram state is typed as DiagramEdge, so this is the renderer boundary.
  const edgeData = data as CustomEdgeData | undefined;
  const quantity = relationshipQuantity(edgeData);
  const correspondenceCount = Array.isArray(edgeData?.correspondences) ? edgeData.correspondences.length : 0;
  const relationCorrespondenceCount = Array.isArray(edgeData?.relationCorrespondences) ? edgeData.relationCorrespondences.length : 0;
  const nodeLookup = useStore((state) => state?.nodeLookup) || new Map();
  const sourceRect = getNodeRect(nodeLookup.get(source));
  const targetRect = getNodeRect(nodeLookup.get(target));

  const fallbackSourceAnchor = useMemo(
    () => positionToAnchor(sourcePosition),
    [sourcePosition],
  );
  const fallbackTargetAnchor = useMemo(
    () => positionToAnchor(targetPosition),
    [targetPosition],
  );

  const resolvedSourceAnchor = edgeData?.sourceAnchor || fallbackSourceAnchor;
  const resolvedTargetAnchor = edgeData?.targetAnchor || fallbackTargetAnchor;

  const anchoredSource = sourceRect
    ? getAnchorPoint(sourceRect, resolvedSourceAnchor)
    : { x: sourceX, y: sourceY };
  const anchoredTarget = targetRect
    ? getAnchorPoint(targetRect, resolvedTargetAnchor)
    : { x: targetX, y: targetY };

  const anchoredSourcePosition = sideToPosition(resolvedSourceAnchor.side);
  const anchoredTargetPosition = sideToPosition(resolvedTargetAnchor.side);

  // A route from Auto layout is followed while both ends are where it expects them.
  const routed = fitRoute(
    edgeData?.route,
    anchoredSource,
    resolvedSourceAnchor.side,
    anchoredTarget,
    resolvedTargetAnchor.side,
  );
  let edgePath: string;
  let labelX: number;
  let labelY: number;
  if (routed) {
    edgePath = routePath(routed);
    ({ x: labelX, y: labelY } = edgeData?.route?.label ?? routeLabelPoint(routed));
  } else {
    const pathFn = getPathFunctionForAnchors(
      edgeData?.pathType,
      resolvedSourceAnchor,
      resolvedTargetAnchor,
    );
    [edgePath, labelX, labelY] = pathFn({
      sourceX: anchoredSource.x,
      sourceY: anchoredSource.y,
      sourcePosition: anchoredSourcePosition,
      targetX: anchoredTarget.x,
      targetY: anchoredTarget.y,
      targetPosition: anchoredTargetPosition,
    });
  }

  // A branch of a bus: the bus's trunk shows the label all its lines share.
  // An outcome of a decision is always shown, on a bus branch too: it differs per line (#219).
  const outcome = typeof edgeData?.outcome === "string" ? edgeData.outcome.trim() : "";
  // Not followed: its decision took another outcome, or no sequence gets to where it starts.
  const notFollowed = edgeData?.notFollowed === true && !selected;
  const labelShown = outcome !== "" || !(routed && edgeData?.route?.labelShared && !selected);

  const finalStrokeWidth = edgeData?.strokeWidth ?? (selected ? 3 : 2);
  const finalStrokeColor =
    edgeData?.strokeColor || (selected ? "hsl(var(--primary))" : DEFAULT_EDGE_STROKE_COLOR);
  const finalLineStyle = edgeData?.lineStyle;
  const finalAnimated = edgeData?.animated;
  const showToolbar = selected && !isManipulating;
  const isMostlyHorizontal =
    Math.abs(anchoredTarget.x - anchoredSource.x) >=
    Math.abs(anchoredTarget.y - anchoredSource.y);
  const toolbarPosition = isMostlyHorizontal
    ? {
        x: labelX,
        y: labelY - (edgeData?.pathType === "straight" ? 34 : 22),
      }
    : {
        x: labelX + (edgeData?.pathType === "straight" ? 58 : 46),
        y: labelY,
      };

  const handleEdgeAction = useCallback(
    (action: EdgeAction) => dispatchEdgeAction(id, action),
    [id],
  );

  const labelOverlayStyle = config.labelZIndex
    ? { zIndex: config.labelZIndex }
    : undefined;

  const ToolbarIcon = getNodeIcon(config.toolbarIconName);
  const relationMarkers = getEdgeMarkerOverrides(edgeData?.edgeType ?? type);
  const resolvedMarkerStart =
    config.markerStartOverride ?? relationMarkers.markerStart ?? markerStart;
  const resolvedMarkerEnd = relationMarkers.markerEnd ?? markerEnd;

  return (
    <>
      <BaseEdge
        path={edgePath}
        markerEnd={resolvedMarkerEnd}
        markerStart={resolvedMarkerStart}
        style={{
          ...style,
          ...(notFollowed ? { opacity: 0.3 } : {}),
          strokeWidth: finalStrokeWidth,
          stroke: finalStrokeColor,
          strokeDasharray: getLineStyle(finalLineStyle),
        }}
        interactionWidth={20}
      />
      {finalAnimated && (
        <path
          d={edgePath}
          fill="none"
          stroke={finalStrokeColor}
          strokeWidth={finalStrokeWidth}
          strokeDasharray="5,5"
          className="animate-edge-flow"
        />
      )}
      {labelShown && (edgeData?.label || edgeData?.multiplicity || quantity !== undefined || outcome || config.fallbackLabel) && (
        <EdgeLabelRenderer>
          {(() => {
            const labelOffsetY =
              edgeData?.pathType === "straight" && selected ? -16 : 0;
            return (
              <div
                style={{
                  position: "absolute",
                  transform: `translate(-50%, -50%) translate(${labelX}px,${labelY + labelOffsetY}px)`,
                  pointerEvents: "all",
                  ...labelOverlayStyle,
                  ...(notFollowed ? { opacity: 0.45 } : {}),
                }}
                className="nodrag nopan px-2 py-1 bg-edge-label border border-border rounded text-xs shadow-sm"
                data-not-followed={notFollowed ? "true" : undefined}
              >
                {edgeData?.label && (
                  <span className="font-medium">{edgeData.label}</span>
                )}
                {!edgeData?.label && config.fallbackLabel && (
                  <span className="italic text-muted-foreground">{config.fallbackLabel}</span>
                )}
                {correspondenceCount > 0 && (
                  <span className="ml-1 text-muted-foreground" data-testid="edge-correspondence-count">
                    · {correspondenceCount} {correspondenceCount === 1 ? "attribute" : "attributes"}
                  </span>
                )}
                {relationCorrespondenceCount > 0 && (
                  <span className="ml-1 text-muted-foreground" data-testid="edge-relation-correspondence-count">
                    · {relationCorrespondenceCount} {relationCorrespondenceCount === 1 ? "relationship" : "relationships"}
                  </span>
                )}
                {edgeData?.label && edgeData?.multiplicity && (
                  <span className="mx-1">·</span>
                )}
                {edgeData?.multiplicity && (
                  <span className="text-muted-foreground">
                    [{edgeData.multiplicity}]
                  </span>
                )}
                {quantity !== undefined && (
                  <>
                    {(edgeData?.label || edgeData?.multiplicity) && <span className="mx-1">·</span>}
                    <span className="font-semibold" data-testid="edge-quantity">{quantityLabel(quantity)}</span>
                  </>
                )}
                {outcome && (
                  <>
                    {(edgeData?.label || edgeData?.multiplicity || quantity !== undefined) && <span className="mx-1">·</span>}
                    <span className="font-mono text-[11px] text-primary" data-testid="edge-outcome-label">{outcome}</span>
                  </>
                )}
                {edgeData?.label && (
                  <div className="absolute bottom-full left-full mb-1 -ml-2">
                    <EdgeRelationConfirmationControl edgeId={id} />
                  </div>
                )}
              </div>
            );
          })()}
        </EdgeLabelRenderer>
      )}
      {!edgeData?.label && (
        <EdgeLabelRenderer>
          <div
            style={{
              position: "absolute",
              transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
              pointerEvents: "all",
              ...labelOverlayStyle,
            }}
          >
            <EdgeRelationConfirmationControl edgeId={id} />
          </div>
        </EdgeLabelRenderer>
      )}
      {showToolbar && (
        <EdgeLabelRenderer>
          <div
            style={{
              position: "absolute",
              transform: `translate(-50%, -50%) translate(${toolbarPosition.x}px,${toolbarPosition.y}px)`,
              pointerEvents: "all",
              ...labelOverlayStyle,
            }}
            className="nodrag nopan flex items-center gap-1 rounded-lg border border-slate-200 bg-card/96 p-1 shadow-lg backdrop-blur"
          >
            <button
              type="button"
              className="inline-flex h-5 w-5 items-center justify-center rounded-md text-slate-700 transition-colors hover:bg-slate-100"
              title="Switch relationship type"
              onMouseDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                handleEdgeAction("toggle-type");
              }}
            >
              <ToolbarIcon className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              className="inline-flex h-5 w-5 items-center justify-center rounded-md text-slate-700 transition-colors hover:bg-slate-100"
              title="Reverse direction"
              onMouseDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                handleEdgeAction("reverse-direction");
              }}
            >
              <RefreshCwIcon className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              className="inline-flex h-5 w-5 items-center justify-center rounded-md text-slate-700 transition-colors hover:bg-slate-100"
              title="Edit relationship"
              onMouseDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                handleEdgeAction("edit");
              }}
            >
              <PencilIcon className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              className="inline-flex h-5 w-5 items-center justify-center rounded-md text-rose-600 transition-colors hover:bg-rose-50"
              title="Delete relationship"
              onMouseDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                handleEdgeAction("delete");
              }}
            >
              <Trash2Icon className="h-3.5 w-3.5" />
            </button>
          </div>
        </EdgeLabelRenderer>
      )}
      <StraightEdgeDragHandle
        edgeId={id}
        selected={!!selected}
        sourceRect={sourceRect}
        targetRect={targetRect}
        sourceAnchor={resolvedSourceAnchor}
        targetAnchor={resolvedTargetAnchor}
        midX={labelX}
        midY={labelY}
        pathType={edgeData?.pathType}
        onDraggingChange={setIsManipulating}
      />
      <AnchorHandles
        edgeId={id}
        selected={!!selected}
        sourceRect={sourceRect}
        targetRect={targetRect}
        sourceAnchor={resolvedSourceAnchor}
        targetAnchor={resolvedTargetAnchor}
        onDraggingChange={setIsManipulating}
      />
    </>
  );
};
