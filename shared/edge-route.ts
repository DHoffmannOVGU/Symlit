/*
 * A relationship's drawn route: the right-angled line Magic layout computed
 * for it. Browser-safe (no layout engine here): the editor draws routes, the
 * server computes them (server/services/magic-layout.ts).
 *
 * A route is a drawing hint, not model data. It belongs to the positions the
 * two elements had when it was computed, so the editor only follows it while
 * both ends are still (nearly) where the route expects them; after an element
 * was moved further, the relationship is drawn the ordinary way again.
 */
import { z } from "zod";

export type RoutePoint = { x: number; y: number };
export type RouteSide = "top" | "right" | "bottom" | "left";

const pointSchema = z.object({ x: z.number().finite(), y: z.number().finite() });

/**
 * `points` run from the source's side to the target's side; `label` is the
 * label's centre. `labelShared`: the line is a branch of a bus whose lines all
 * carry the same label, and the label is shown once, on the bus's trunk (by
 * another line of the bus); this line shows its own only while selected.
 */
export const edgeRouteSchema = z.object({
  points: z.array(pointSchema).min(2).max(64),
  label: pointSchema.optional(),
  labelShared: z.boolean().optional(),
});
export type EdgeRoute = z.infer<typeof edgeRouteSchema>;

/** How far an end may be from where the route expects it before the route counts as outdated. */
export const ROUTE_TOLERANCE = 48;

const isVerticalSide = (side: RouteSide) => side === "top" || side === "bottom";

/** Drops repeated points and points in the middle of a straight run. */
export function simplifyRoute(points: RoutePoint[]): RoutePoint[] {
  const out: RoutePoint[] = [];
  for (const point of points) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.x - point.x) < 0.5 && Math.abs(last.y - point.y) < 0.5) continue;
    const before = out[out.length - 2];
    if (
      before &&
      last &&
      ((Math.abs(before.x - last.x) < 0.5 && Math.abs(last.x - point.x) < 0.5) ||
        (Math.abs(before.y - last.y) < 0.5 && Math.abs(last.y - point.y) < 0.5))
    ) {
      out[out.length - 1] = point;
      continue;
    }
    out.push(point);
  }
  return out;
}

/**
 * Fits a stored route to where the two ends are now. The ends move onto the
 * actual attachment points and the neighbouring corners follow, so every
 * segment stays horizontal or vertical. Returns null when an end is further
 * than `ROUTE_TOLERANCE` from the route: it is outdated then.
 */
export function fitRoute(
  route: EdgeRoute | undefined,
  source: RoutePoint,
  sourceSide: RouteSide,
  target: RoutePoint,
  targetSide: RouteSide,
): RoutePoint[] | null {
  const stored = route?.points;
  if (!stored || stored.length < 2) return null;
  const first = stored[0];
  const last = stored[stored.length - 1];
  if (Math.hypot(first.x - source.x, first.y - source.y) > ROUTE_TOLERANCE) return null;
  if (Math.hypot(last.x - target.x, last.y - target.y) > ROUTE_TOLERANCE) return null;

  const points = stored.map((point) => ({ ...point }));
  if (points.length === 2) {
    // A straight line: when the ends no longer line up, it gets a step in the middle.
    const vertical = isVerticalSide(sourceSide);
    const aligned = vertical ? Math.abs(source.x - target.x) < 0.5 : Math.abs(source.y - target.y) < 0.5;
    if (aligned) return [source, target];
    if (vertical && isVerticalSide(targetSide)) {
      const midY = (source.y + target.y) / 2;
      return [source, { x: source.x, y: midY }, { x: target.x, y: midY }, target];
    }
    if (!vertical && !isVerticalSide(targetSide)) {
      const midX = (source.x + target.x) / 2;
      return [source, { x: midX, y: source.y }, { x: midX, y: target.y }, target];
    }
    return vertical
      ? [source, { x: source.x, y: target.y }, target]
      : [source, { x: target.x, y: source.y }, target];
  }
  points[0] = { ...source };
  points[points.length - 1] = { ...target };
  // The first and last segments leave their sides at a right angle.
  if (isVerticalSide(sourceSide)) points[1].x = source.x;
  else points[1].y = source.y;
  const beforeLast = points.length - 2;
  if (isVerticalSide(targetSide)) points[beforeLast].x = target.x;
  else points[beforeLast].y = target.y;
  if (points.length === 3) {
    // One corner serves both ends; it can only do so for one horizontal and one vertical side.
    if (isVerticalSide(sourceSide) === isVerticalSide(targetSide)) return null;
    points[1] = isVerticalSide(sourceSide) ? { x: source.x, y: target.y } : { x: target.x, y: source.y };
  }
  return simplifyRoute(points);
}

/** What Magic layout answers for one relationship: the sides and places it attaches at, and its route. */
interface EdgeLayout {
  sourceHandle: RouteSide;
  targetHandle: RouteSide;
  sourceAnchor: { side: RouteSide; offset: number };
  targetAnchor: { side: RouteSide; offset: number };
  route: EdgeRoute;
}

/**
 * A relationship with Magic layout's answer applied: the new sides and route.
 * Without an answer (one that ends inside another element) it stays as it is,
 * but for a route of an earlier layout, which no longer fits. Used by the
 * editor (the wand button) and by the server (a stored diagram).
 */
export function applyEdgeLayout<T extends { sourceHandle?: string | null; targetHandle?: string | null; data?: unknown }>(
  edge: T,
  layout: EdgeLayout | undefined,
): T {
  const { route: earlier, ...data } = (edge.data ?? {}) as Record<string, unknown>;
  if (!layout) return earlier === undefined ? edge : { ...edge, data };
  return {
    ...edge,
    sourceHandle: layout.sourceHandle,
    targetHandle: layout.targetHandle,
    // Right-angled also once an element is moved and the route no longer applies.
    data: { ...data, pathType: "smoothstep", sourceAnchor: layout.sourceAnchor, targetAnchor: layout.targetAnchor, route: layout.route },
  };
}

/** SVG path through the points, with rounded corners. */
export function routePath(points: RoutePoint[], radius = 8): string {
  if (points.length === 0) return "";
  let path = `M ${points[0].x},${points[0].y}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const prev = points[i - 1];
    const corner = points[i];
    const next = points[i + 1];
    const inLength = Math.hypot(corner.x - prev.x, corner.y - prev.y);
    const outLength = Math.hypot(next.x - corner.x, next.y - corner.y);
    const r = Math.min(radius, inLength / 2, outLength / 2);
    if (r < 0.5) {
      path += ` L ${corner.x},${corner.y}`;
      continue;
    }
    const start = { x: corner.x + ((prev.x - corner.x) / inLength) * r, y: corner.y + ((prev.y - corner.y) / inLength) * r };
    const end = { x: corner.x + ((next.x - corner.x) / outLength) * r, y: corner.y + ((next.y - corner.y) / outLength) * r };
    path += ` L ${start.x},${start.y} Q ${corner.x},${corner.y} ${end.x},${end.y}`;
  }
  const last = points[points.length - 1];
  if (points.length > 1) path += ` L ${last.x},${last.y}`;
  return path;
}

/** Where a label sits when the route names no place: the middle of its longest segment. */
export function routeLabelPoint(points: RoutePoint[]): RoutePoint {
  let best = { x: points[0].x, y: points[0].y };
  let bestLength = -1;
  for (let i = 1; i < points.length; i += 1) {
    const length = Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    if (length > bestLength) {
      bestLength = length;
      best = { x: (points[i].x + points[i - 1].x) / 2, y: (points[i].y + points[i - 1].y) / 2 };
    }
  }
  return best;
}
