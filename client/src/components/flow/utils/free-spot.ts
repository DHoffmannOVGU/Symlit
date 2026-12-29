import type { Node } from "@xyflow/react";
import { nodeSize } from "./node-size";

/**
 * Where to put a new element so it does not cover another one: the wanted
 * spot if it is free, else the nearest free spot on rings around it.
 */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const GAP = 24;
/** Between a new element and the others: room for a line and its label (#495). */
export const NEW_ELEMENT_GAP = 80;

/** The places of the elements that stand on the canvas itself; what is inside a container is covered by it. */
export const occupiedBy = (nodes: Node[]): Rect[] =>
  nodes.filter((node) => !node.parentId).map((node) => ({ ...node.position, ...nodeSize(node) }));

/** The smallest rectangle around these. */
export function boundsOf(rects: Rect[]): Rect {
  const x = Math.min(...rects.map((rect) => rect.x));
  const y = Math.min(...rects.map((rect) => rect.y));
  return {
    x,
    y,
    width: Math.max(...rects.map((rect) => rect.x + rect.width)) - x,
    height: Math.max(...rects.map((rect) => rect.y + rect.height)) - y,
  };
}

/** Whether two rectangles lie over each other; `gap`: or closer together than that. */
export const covers = (a: Rect, b: Rect, gap = 0) =>
  a.x < b.x + b.width + gap && a.x + a.width + gap > b.x && a.y < b.y + b.height + gap && a.y + a.height + gap > b.y;

/**
 * Elements moved together, as they stand to each other, to the nearest place where they cover none
 * of `occupied` (#516). What is inside a container moves with it.
 */
export function movedToFreeSpot<N extends Node>(nodes: N[], occupied: Rect[]): N[] {
  const own = occupiedBy(nodes);
  if (own.length === 0) return nodes;
  const block = boundsOf(own);
  const spot = findFreeSpot({ x: block.x + block.width / 2, y: block.y + block.height / 2 }, block, occupied);
  const [dx, dy] = [Math.round(spot.x - block.x), Math.round(spot.y - block.y)];
  if (dx === 0 && dy === 0) return nodes;
  return nodes.map((node) => (node.parentId ? node : { ...node, position: { x: node.position.x + dx, y: node.position.y + dy } }));
}

/** Top-left position for a `size` element centred on `center`, moved off any of `occupied`. */
export const findFreeSpot = (...where: Parameters<typeof freeSpot>): { x: number; y: number } =>
  freeSpot(...where) ?? { x: where[0].x - where[1].width / 2, y: where[0].y - where[1].height / 2 };

/** The same, or null when there is none; `within`: one that lies in there. */
export function freeSpot(
  center: { x: number; y: number },
  size: { width: number; height: number },
  occupied: Rect[],
  gap = GAP,
  within?: Rect,
): { x: number; y: number } | null {
  const start = { x: center.x - size.width / 2, y: center.y - size.height / 2 };
  const inside = (x: number, y: number) =>
    !within || (x >= within.x && y >= within.y && x + size.width <= within.x + within.width && y + size.height <= within.y + within.height);
  const fits = (x: number, y: number) => inside(x, y) && !occupied.some((rect) => covers({ x, y, width: size.width, height: size.height }, rect, gap));
  if (fits(start.x, start.y)) return start;
  const stepX = size.width + gap;
  const stepY = size.height + gap;
  // Rings of candidate cells around the centre; on each ring, closest first.
  for (let ring = 1; ring <= 12; ring += 1) {
    const cells: Array<{ x: number; y: number; distance: number }> = [];
    for (let dx = -ring; dx <= ring; dx += 1) {
      for (let dy = -ring; dy <= ring; dy += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        cells.push({ x: start.x + dx * stepX, y: start.y + dy * stepY, distance: Math.hypot(dx * stepX, dy * stepY) });
      }
    }
    cells.sort((a, b) => a.distance - b.distance || a.y - b.y || a.x - b.x);
    const free = cells.find((cell) => fits(cell.x, cell.y));
    if (free) return { x: free.x, y: free.y };
  }
  return null;
}
