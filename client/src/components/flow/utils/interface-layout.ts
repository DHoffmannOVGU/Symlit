import { shownEnds, type Folding } from "@shared/interfaces";
import type { AnchorSide, DiagramEdge, DiagramNode } from "../types";
import { covers, findFreeSpot, type Rect } from "./free-spot";
import { nodeSize } from "./node-size";

/*
 * Drawing a part folded or unfolded: where its interfaces go, and on which
 * sides the relationships end, which are at the part when it is folded and at
 * the interfaces when it is not. Pure functions.
 */

/** Between a part and its interfaces: room for the line and its name. */
const GAP = 110;
/** From one interface to the next on the same side. */
const STEP = 40;
/** Cards not drawn yet are taken to be this high. */
const CARD_HEIGHT = 125;
/** An interface left further away than this is taken to its part again. */
const FAR = 700;

const rectOf = (node: DiagramNode): Rect => {
  const { width, height } = nodeSize(node);
  return { ...node.position, width, height: node.measured ? height : Math.max(height, CARD_HEIGHT) };
};
const centre = (rect: Rect) => ({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });

/** The side of an element that faces another one. */
function facing(from: Rect, to: Rect): AnchorSide {
  const [a, b] = [centre(from), centre(to)];
  // By the space between them: a wide card beside another one is not above it.
  const across = Math.abs(b.x - a.x) - (from.width + to.width) / 2;
  const along = Math.abs(b.y - a.y) - (from.height + to.height) / 2;
  if (across >= along) return b.x >= a.x ? "right" : "left";
  return b.y >= a.y ? "bottom" : "top";
}

/**
 * These relationships drawn between the sides that face each other, several
 * between the same two elements beside each other. Where they were drawn
 * before (dragged ends, a route of Auto layout) belonged to other elements.
 */
export function withFacingEnds(edges: DiagramEdge[], nodes: DiagramNode[], folding: Folding, which: (edge: DiagramEdge) => boolean): DiagramEdge[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const groups = new Map<string, DiagramEdge[]>();
  const endsOf = new Map<string, { source: string; target: string }>();
  for (const edge of edges) {
    const ends = shownEnds(edge, folding);
    if (!ends) continue;
    endsOf.set(edge.id, ends);
    const key = [ends.source, ends.target].sort().join("\u0000");
    groups.set(key, [...(groups.get(key) ?? []), edge]);
  }
  const drawn = new Map<string, DiagramEdge>();
  for (const group of Array.from(groups.values())) {
    // One of several lines between two elements: all of them make room for each other.
    if (!group.some(which)) continue;
    group.forEach((edge, index) => {
      const ends = endsOf.get(edge.id)!;
      const [source, target] = [byId.get(ends.source), byId.get(ends.target)];
      if (!source || !target || source === target) return;
      const sides = { source: facing(rectOf(source), rectOf(target)), target: facing(rectOf(target), rectOf(source)) };
      const { sourceAnchor: _source, targetAnchor: _target, route: _route, ...data } = edge.data ?? { edgeType: "association" };
      const offset = (index + 1) / (group.length + 1);
      drawn.set(edge.id, {
        ...edge,
        sourceHandle: sides.source,
        targetHandle: sides.target,
        data: { ...data, ...(group.length > 1 ? { sourceAnchor: { side: sides.source, offset }, targetAnchor: { side: sides.target, offset } } : {}) },
      });
    });
  }
  return drawn.size === 0 ? edges : edges.map((edge) => drawn.get(edge.id) ?? edge);
}

/**
 * Where the interfaces of a part go when it is unfolded: each on the side
 * towards what it is connected to, beside each other, covering no element. One
 * that has a free place near its part already keeps it.
 */
export function unfoldedPositions(part: DiagramNode, interfaceIds: readonly string[], nodes: DiagramNode[], edges: DiagramEdge[], folding: Folding): Map<string, { x: number; y: number }> {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const own = new Set(interfaceIds);
  const partRect = rectOf(part);
  // Elements inside the same container have positions counted from it.
  const occupied = nodes.filter((node) => !folding.shownAt.has(node.id) && !own.has(node.id) && node.id !== part.parentId && node.parentId === part.parentId).map(rectOf);
  const result = new Map<string, { x: number; y: number }>();
  for (const id of interfaceIds) {
    const node = byId.get(id);
    if (!node) continue;
    const { width, height } = rectOf(node);
    const fits = (spot: { x: number; y: number }) => !occupied.some((rect) => covers({ ...spot, width, height }, rect, 20));
    const now = { ...node.position, width, height };
    const [a, b] = [centre(now), centre(partRect)];
    let spot: { x: number; y: number } | undefined = node.parentId === part.parentId && Math.hypot(a.x - b.x, a.y - b.y) < FAR && fits(now) ? node.position : undefined;
    if (!spot) {
      const others = edges.flatMap((edge) => {
        const other = edge.source === id ? edge.target : edge.target === id ? edge.source : undefined;
        const shown = other === undefined ? undefined : byId.get(folding.shownAt.get(other) ?? other);
        return shown && shown.id !== part.id && shown.parentId === part.parentId ? [rectOf(shown)] : [];
      });
      const side = others.length > 0 ? facing(partRect, others[0]) : "bottom";
      spot = [0, 1, -1, 2, -2, 3, -3]
        .map((step) => beside(partRect, side, { width, height }, step))
        .find(fits);
    }
    spot ??= findFreeSpot({ x: b.x, y: partRect.y + partRect.height + GAP + height / 2 }, { width, height }, occupied, STEP);
    const placed = { x: Math.round(spot.x), y: Math.round(spot.y) };
    result.set(id, placed);
    occupied.push({ ...placed, width, height });
  }
  return result;
}

function beside(part: Rect, side: AnchorSide, size: { width: number; height: number }, step: number): { x: number; y: number } {
  const middle = centre(part);
  if (side === "left" || side === "right") {
    return {
      x: side === "right" ? part.x + part.width + GAP : part.x - GAP - size.width,
      y: middle.y - size.height / 2 + step * (size.height + STEP),
    };
  }
  return {
    x: middle.x - size.width / 2 + step * (size.width + STEP),
    y: side === "bottom" ? part.y + part.height + GAP : part.y - GAP - size.height,
  };
}
