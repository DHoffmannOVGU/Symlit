import { useEffect, useMemo, useRef } from "react";
import { useStore, type ReactFlowState } from "@xyflow/react";
import { useDiagramStore } from "../state/DiagramStoreProvider";
import type { DiagramEdge, DiagramNode } from "../types";
import type { CustomEdgeData } from "../edges/CustomEdges";
import {
  DEFAULT_EDGE_STROKE_COLOR,
  getAnchorPoint,
  getLineStyle,
  getPathFunctionForAnchors,
  normalizeHandleId,
  sideToPosition,
  type EdgeAnchor,
  type NodeRect,
} from "../utils/edge-utils";
import { fitRoute, routePath } from "@shared/edge-route";

const anchorOf = (anchor: EdgeAnchor | undefined, handle: string | null | undefined, end: "source" | "target"): EdgeAnchor =>
  anchor ?? { side: normalizeHandleId(end, handle) ?? (end === "source" ? "bottom" : "top"), offset: 0.5 };

/** Where every measured element is in the diagram (nested ones are stored relative to their parent). */
function nodeRects(nodes: DiagramNode[]): Map<string, NodeRect> {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const origins = new Map<string, { x: number; y: number }>();
  const originOf = (node: DiagramNode, depth = 0): { x: number; y: number } => {
    const known = origins.get(node.id);
    if (known) return known;
    const parent = node.parentId && depth < 50 ? byId.get(node.parentId) : undefined;
    const base = parent ? originOf(parent, depth + 1) : { x: 0, y: 0 };
    const origin = { x: base.x + node.position.x, y: base.y + node.position.y };
    origins.set(node.id, origin);
    return origin;
  };
  const rects = new Map<string, NodeRect>();
  for (const node of nodes) {
    const width = node.measured?.width ?? node.width;
    const height = node.measured?.height ?? node.height;
    if (!width || !height) continue;
    rects.set(node.id, { ...originOf(node), width, height });
  }
  return rects;
}

export interface OverviewLineGroup {
  key: string;
  stroke: string;
  strokeWidth: number;
  dash?: string;
  d: string;
}

/**
 * The relationships as a few SVG paths: one per combination of colour, width
 * and line style, each holding the lines of all relationships drawn that way.
 * Same routes as the real edges (same anchors and path functions).
 */
export function overviewLineGroups(
  nodes: DiagramNode[],
  edges: DiagramEdge[],
  skip?: ReadonlySet<string>,
): OverviewLineGroup[] {
  const rects = nodeRects(nodes);
  const groups = new Map<string, OverviewLineGroup & { parts: string[] }>();
  for (const edge of edges) {
    if (edge.hidden || skip?.has(edge.id)) continue;
    const sourceRect = rects.get(edge.source);
    const targetRect = rects.get(edge.target);
    if (!sourceRect || !targetRect) continue;
    const data = edge.data as CustomEdgeData | undefined;
    const sourceAnchor = anchorOf(data?.sourceAnchor, edge.sourceHandle, "source");
    const targetAnchor = anchorOf(data?.targetAnchor, edge.targetHandle, "target");
    const source = getAnchorPoint(sourceRect, sourceAnchor);
    const target = getAnchorPoint(targetRect, targetAnchor);
    const routed = fitRoute(data?.route, source, sourceAnchor.side, target, targetAnchor.side);
    const path = routed
      ? routePath(routed, 0)
      : getPathFunctionForAnchors(data?.pathType, sourceAnchor, targetAnchor)({
          sourceX: source.x,
          sourceY: source.y,
          sourcePosition: sideToPosition(sourceAnchor.side),
          targetX: target.x,
          targetY: target.y,
          targetPosition: sideToPosition(targetAnchor.side),
        })[0];
    const stroke = data?.strokeColor || DEFAULT_EDGE_STROKE_COLOR;
    const strokeWidth = data?.strokeWidth ?? 2;
    const dash = getLineStyle(data?.lineStyle);
    const key = `${stroke}|${strokeWidth}|${dash ?? ""}`;
    let group = groups.get(key);
    if (!group) {
      group = { key, stroke, strokeWidth, dash, d: "", parts: [] };
      groups.set(key, group);
    }
    group.parts.push(path);
  }
  return Array.from(groups.values(), ({ parts, ...group }) => ({ ...group, d: parts.join(" ") }));
}

const transformOf = (state: ReactFlowState) => state.transform;
const widthOf = (state: ReactFlowState) => state.width;
const heightOf = (state: ReactFlowState) => state.height;

/**
 * The relationships of a large diagram zoomed far out, drawn as lines on one
 * canvas instead of as one React Flow edge each (see DiagramCanvas: in the
 * overview, React Flow only gets the selected relationships). Thousands of
 * edge components each watched the canvas store and had their own SVG, which
 * made every drag and pan step slow; drawing all the lines takes a few
 * milliseconds. No labels, arrowheads or interaction: zoom in for those.
 * (One big SVG path was tried too: the browser redraws all of it whenever a
 * single line changes, which was slower than the real edges.)
 */
export function OverviewEdges({ skip }: { skip?: ReadonlySet<string> }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const transform = useStore(transformOf);
  const width = useStore(widthOf);
  const height = useStore(heightOf);
  const nodes = useDiagramStore((state) => state.nodes);
  const edges = useDiagramStore((state) => state.edges);
  const paths = useMemo(
    () => overviewLineGroups(nodes, edges, skip).map((group) => ({ ...group, path: new Path2D(group.d) })),
    [edges, nodes, skip],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    // Once per frame, however many changes arrive.
    const frame = requestAnimationFrame(() => {
      const ratio = window.devicePixelRatio || 1;
      if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
      }
      const context = canvas.getContext("2d");
      if (!context) return;
      const [x, y, zoom] = transform;
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.setTransform(zoom * ratio, 0, 0, zoom * ratio, x * ratio, y * ratio);
      // The default colour is a theme variable, which a canvas cannot use directly.
      const themeColor = `hsl(${getComputedStyle(canvas).getPropertyValue("--muted-foreground").trim() || "0 0% 45%"})`;
      for (const group of paths) {
        context.strokeStyle = group.stroke === DEFAULT_EDGE_STROKE_COLOR ? themeColor : group.stroke;
        context.lineWidth = group.strokeWidth;
        // Dashed and dotted lines are drawn solid but fainter: at this zoom the dashes are about a
        // pixel long, and stroking thousands of dashed curves cost more than everything else together.
        context.globalAlpha = group.dash ? 0.5 : 1;
        context.stroke(group.path);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [height, paths, transform, width]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="overview-edges"
      data-lines={paths.length}
      className="pointer-events-none absolute left-0 top-0"
      style={{ width, height, zIndex: 1 }}
    />
  );
}
