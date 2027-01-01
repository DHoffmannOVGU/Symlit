import type { Edge, FitViewOptions, Node } from "@xyflow/react";
import { shownElements, shownLines, type Folding } from "@shared/interfaces";
import { nodeSize } from "./node-size";

/** Fitting never zooms in beyond 100%: a diagram with few elements keeps its real size. */
export const FIT_MAX_ZOOM = 1;
/** The canvas zooms out no further. */
export const MIN_ZOOM = 0.1;
const MARGIN = 48;

/** Down to where the toolbar reaches while it is not drawn yet, and the space under it. */
const TOOLBAR = 52;
const TOOLBAR_GAP = 16;

const NONE = { top: 0, right: 0, bottom: 0, left: 0 };

/**
 * How far the routes Auto layout drew (and their labels) reach beyond the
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
 * What floats over the canvas, in screen pixels: how far down the toolbar reaches, and how much of the
 * right side the tutorial coach or Validate's list covers. A canvas without them, such as the timeline's, has all its room.
 */
function coveredSides(canvas: HTMLElement | null): { toolbar: number; right: number } {
  // Not drawn yet.
  if (!canvas) return { toolbar: TOOLBAR, right: 0 };
  const area = canvas.getBoundingClientRect();
  const bars = Array.from(canvas.querySelectorAll("[data-canvas-toolbar]"), (bar) => bar.getBoundingClientRect().bottom - area.top);
  const covered = Array.from(document.querySelectorAll('[data-testid="tutorial-coach"], [data-testid="validation-results"]'), (element) => {
    const overlay = element.getBoundingClientRect();
    return overlay.width > 0 && overlay.top < area.bottom ? area.right - overlay.left : 0;
    // Only when it sits over the canvas and leaves room for the diagram.
  }).filter((width) => width > 0 && width < area.width * 0.6);
  return { toolbar: Math.max(0, ...bars), right: Math.max(0, ...covered) };
}

/** The part of the canvas nothing floats over, on the screen; null without a canvas. */
export function clearCanvasArea(): { left: number; top: number; right: number; bottom: number } | null {
  const canvas = document.querySelector<HTMLElement>(".react-flow");
  if (!canvas) return null;
  const area = canvas.getBoundingClientRect();
  const { toolbar, right } = coveredSides(canvas);
  return { left: area.left, top: area.top + toolbar, right: area.right - right, bottom: area.bottom };
}

/** At the smallest zoom it needs the canvas's whole height: moved down from the toolbar, its last rows would be cut off. */
function isLargerThanAnyFit(nodes: Node[] | undefined, canvas: HTMLElement | null): boolean {
  if (!nodes?.length) return false;
  const top = nodes.filter((node) => !node.parentId);
  const height = Math.max(...top.map((node) => node.position.y + nodeSize(node).height)) - Math.min(...top.map((node) => node.position.y));
  const room = (canvas?.getBoundingClientRect().height ?? window.innerHeight) - TOOLBAR - TOOLBAR_GAP - MARGIN;
  return height * MIN_ZOOM > room;
}

/**
 * Options for fitting the diagram into the canvas. Overlays that float over
 * the canvas (the toolbar, the tutorial coach, Validate's list) are kept clear: the side they cover gets
 * extra padding, so elements are not fitted underneath them.
 */
export function canvasFitOptions(duration?: number, whole?: { nodes: Node[]; edges: Edge[]; folding?: Folding }): FitViewOptions {
  // Interfaces folded into their part are not drawn: where they would be does not matter.
  const diagram = whole?.folding ? { nodes: shownElements(whole.nodes, whole.folding), edges: shownLines(whole.edges, whole.folding) } : whole;
  const canvas = typeof document === "undefined" ? null : document.querySelector<HTMLElement>(".react-flow");
  // React Flow fits the elements. Routes that run outside them get the room as padding.
  const beyond = diagram && canvas ? routesBeyondElements(diagram.nodes, diagram.edges, canvas.getBoundingClientRect()) : NONE;
  const { toolbar, right } = coveredSides(canvas);
  const room = toolbar > 0 && !isLargerThanAnyFit(diagram?.nodes, canvas) ? toolbar + TOOLBAR_GAP : 0;
  const padding = {
    top: `${Math.round(Math.max(MARGIN, room) + beyond.top)}px`,
    right: `${MARGIN + beyond.right}px`,
    bottom: `${MARGIN + beyond.bottom}px`,
    left: `${MARGIN + beyond.left}px`,
  } as const;
  const options: FitViewOptions = { maxZoom: FIT_MAX_ZOOM, padding: { ...padding }, ...(duration ? { duration } : {}) };
  if (right > 0) options.padding = { ...padding, right: `${Math.round(right + 24 + beyond.right)}px` };
  return options;
}

/** Sent on `window` when an overlay over the canvas appears, grows or shrinks. */
export const CANVAS_OVERLAY_CHANGED = "symlit:canvas-overlay-changed";
export const announceCanvasOverlayChange = () => {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CANVAS_OVERLAY_CHANGED));
};
