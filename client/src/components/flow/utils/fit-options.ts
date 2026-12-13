import type { Edge, FitViewOptions, Node } from "@xyflow/react";
import { nodeSize } from "./node-size";

/** Fitting never zooms in beyond 100%: a diagram with few elements keeps its real size. */
export const FIT_MAX_ZOOM = 1;
const MARGIN = 48;

const NONE = { top: 0, right: 0, bottom: 0, left: 0 };

/**
 * How far the routes Magic layout drew (and their labels) reach beyond the
 * elements on each side, in screen pixels at the zoom the fit will end at.
 */
export function routesBeyondElements(nodes: Node[], edges: Edge[], canvas: { width: number; height: number }) {
  const top = nodes.filter((node) => !node.parentId);
  if (top.length === 0) return NONE;
  let left = Infinity;
  let right = -Infinity;
  let up = Infinity;
  let down = -Infinity;
  for (const node of top) {
    const { width, height } = nodeSize(node);
    left = Math.min(left, node.position.x);
    right = Math.max(right, node.position.x + width);
    up = Math.min(up, node.position.y);
    down = Math.max(down, node.position.y + height);
  }
  const all = { left, right, up, down };
  for (const edge of edges) {
    const route = (edge.data as { route?: { points?: Array<{ x: number; y: number }>; label?: { x: number; y: number } } } | undefined)?.route;
    if (!route?.points) continue;
    for (const point of route.points) {
      all.left = Math.min(all.left, point.x);
      all.right = Math.max(all.right, point.x);
      all.up = Math.min(all.up, point.y);
      all.down = Math.max(all.down, point.y);
    }
    if (route.label) {
      all.left = Math.min(all.left, route.label.x - 50);
      all.right = Math.max(all.right, route.label.x + 50);
      all.up = Math.min(all.up, route.label.y - 14);
      all.down = Math.max(all.down, route.label.y + 14);
    }
  }
  if (all.left === left && all.right === right && all.up === up && all.down === down) return NONE;
  const zoom = Math.min(
    FIT_MAX_ZOOM,
    (canvas.width - 2 * MARGIN) / Math.max(1, all.right - all.left),
    (canvas.height - 2 * MARGIN) / Math.max(1, all.down - all.up),
  );
  const scaled = (distance: number) => Math.max(0, Math.round(distance * zoom));
  return { top: scaled(up - all.up), right: scaled(all.right - right), bottom: scaled(all.down - down), left: scaled(left - all.left) };
}

/**
 * Options for fitting the diagram into the canvas. Overlays that float over
 * the canvas (the tutorial coach) are kept clear: the side they cover gets
 * extra padding, so elements are not fitted underneath them.
 */
export function canvasFitOptions(duration?: number, diagram?: { nodes: Node[]; edges: Edge[] }): FitViewOptions {
  const canvas = typeof document === "undefined" ? null : document.querySelector<HTMLElement>(".react-flow");
  // React Flow fits the elements. Routes that run outside them get the room as padding.
  const beyond = diagram && canvas ? routesBeyondElements(diagram.nodes, diagram.edges, canvas.getBoundingClientRect()) : NONE;
  const padding = {
    top: `${MARGIN + beyond.top}px`,
    right: `${MARGIN + beyond.right}px`,
    bottom: `${MARGIN + beyond.bottom}px`,
    left: `${MARGIN + beyond.left}px`,
  } as const;
  const options: FitViewOptions = { maxZoom: FIT_MAX_ZOOM, padding: { ...padding }, ...(duration ? { duration } : {}) };
  if (typeof document === "undefined") return options;
  const coach = document.querySelector<HTMLElement>('[data-testid="tutorial-coach"]');
  if (!canvas || !coach) return options;
  const area = canvas.getBoundingClientRect();
  const overlay = coach.getBoundingClientRect();
  const coveredRight = area.right - overlay.left;
  // Only when the coach sits over the canvas and leaves room for the diagram.
  if (coveredRight > 0 && coveredRight < area.width * 0.6 && overlay.top < area.bottom) {
    options.padding = { ...padding, right: `${Math.round(coveredRight + 24 + beyond.right)}px` };
  }
  return options;
}

/** Sent on `window` when an overlay over the canvas appears, grows or shrinks. */
export const CANVAS_OVERLAY_CHANGED = "symlit:canvas-overlay-changed";
export const announceCanvasOverlayChange = () => {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CANVAS_OVERLAY_CHANGED));
};
