/*
 * Magic layout: places a diagram's elements and routes its relationships so
 * that the picture reads well without any hand work.
 *
 *  - Elements are placed in layers with ELK (layered algorithm); the flow
 *    direction (top to bottom or left to right) is whichever gives the better
 *    picture for this diagram.
 *  - Relationships run in horizontal and vertical segments only, around the
 *    elements, and attach to the side that faces where they go. Several
 *    relationships on one side are spread along it instead of sharing a point.
 *  - Labels get a reserved place on their relationship.
 *  - Many elements of one type that all hang on the same elements (165 turbines
 *    of one wind farm) become a grid, and their relationships a bus: one trunk
 *    with a branch per row, instead of a fan of 165 lines.
 *
 * Pure: takes sizes and connections, returns positions and routes. The view
 * endpoint (routes/flow.ts) applies the result to a stored diagram.
 */
import ELK from "elkjs/lib/elk.bundled.js";
import type { ElkExtendedEdge, ElkNode } from "elkjs/lib/elk-api";
import { simplifyRoute, type EdgeRoute, type RoutePoint, type RouteSide } from "@shared/edge-route";

export type LayoutDirection = "DOWN" | "RIGHT";

export interface LayoutNodeInput {
  id: string;
  width: number;
  height: number;
  /** Elements with the same group (their type) and the same neighbours can form a grid. */
  group?: string;
  /** Orders the members of a grid. */
  label?: string;
  /** A Behavior or an Event: an element a flow runs through (flow mode plays these). */
  active?: boolean;
}

export interface LayoutEdgeInput {
  id: string;
  source: string;
  target: string;
  /** Drawn against the flow: the target sits above (before) the source, as a supertype does. */
  reversed?: boolean;
  /** Label text, to reserve room for it. */
  label?: string;
}

export interface LayoutEdgeResult {
  sourceSide: RouteSide;
  targetSide: RouteSide;
  /** Where along the side the relationship attaches, 0 to 1. */
  sourceOffset: number;
  targetOffset: number;
  route: EdgeRoute;
}

export interface LayoutResult {
  direction: LayoutDirection;
  positions: Map<string, RoutePoint>;
  edges: Map<string, LayoutEdgeResult>;
  /** Grids made of repeated elements: how many elements each holds. */
  grids: number[];
  /** The diagram holds a flow, laid out along the main direction. */
  flow: boolean;
}

export interface LayoutOptions {
  /** Leave out to let the layout pick the better one. */
  direction?: LayoutDirection;
  /** Where the layout's top-left corner goes. */
  origin?: RoutePoint;
}

/** From this many like elements on, a fan becomes a grid. */
const GRID_MIN_MEMBERS = 8;
/** Distance between two bus lines running side by side. */
const TRACK = 14;
const LABEL_HEIGHT = 24;
const GRID_GAP_X = 36;

type Rect = { x: number; y: number; width: number; height: number };

interface Grid {
  id: string;
  /** In reading order; with connections among the members, in the order of the chain they form. */
  members: LayoutNodeInput[];
  /** The elements outside the grid the members hang on. */
  hubs: string[];
  /** Members are connected to each other: rows run alternately right and left, so the chain never jumps back. */
  chained: boolean;
  columns: number;
  cellWidth: number;
  cellHeight: number;
  gapX: number;
  /** Room above every row for the branches and the labels. */
  gutter: number;
  padding: number;
  width: number;
  height: number;
}

const labelWidth = (text: string) => Math.round(text.length * 6.4 + 20);

const naturalCompare = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

/**
 * Finds the fans: elements that hang on the same much-connected elements
 * (hubs) and are otherwise connected only to each other.
 */
function findGrids(nodes: LayoutNodeInput[], edges: LayoutEdgeInput[]): Grid[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const neighbours = new Map<string, Set<string>>();
  for (const node of nodes) neighbours.set(node.id, new Set());
  for (const edge of edges) {
    if (edge.source === edge.target) continue;
    neighbours.get(edge.source)?.add(edge.target);
    neighbours.get(edge.target)?.add(edge.source);
  }
  const isHub = (id: string) => (neighbours.get(id)?.size ?? 0) >= GRID_MIN_MEMBERS;
  const hubsOf = (id: string) => Array.from(neighbours.get(id)!).filter(isHub);
  // Candidates hang on a hub; chains of candidates stay together.
  const candidate = (id: string) => !isHub(id) && hubsOf(id).length > 0;
  const seen = new Set<string>();
  const families = new Map<string, Set<string>>();
  for (const node of nodes) {
    if (seen.has(node.id) || !candidate(node.id)) continue;
    const chain: string[] = [];
    const queue = [node.id];
    let simple = true;
    while (queue.length > 0) {
      const id = queue.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      chain.push(id);
      const others = Array.from(neighbours.get(id)!).filter((other) => !isHub(other));
      // Only chains and rings: anything branching is a diagram of its own, not a row of like elements.
      if (others.length > 2 || others.some((other) => !candidate(other))) simple = false;
      queue.push(...others.filter((other) => candidate(other)));
    }
    if (!simple) continue;
    const hubs = Array.from(new Set(chain.flatMap(hubsOf))).sort();
    if (hubs.length > 4) continue;
    const key = hubs.join("\u0000");
    const family = families.get(key) ?? new Set<string>();
    chain.forEach((id) => family.add(id));
    families.set(key, family);
  }
  const grids: Grid[] = [];
  families.forEach((family, key) => {
    const hubs = key.split("\u0000");
    if (family.size < GRID_MIN_MEMBERS) return;
    const inner = edges.filter((edge) => family.has(edge.source) && family.has(edge.target) && edge.source !== edge.target);
    const chained = inner.length > 0;
    const sorted = Array.from(family)
      .map((id) => byId.get(id)!)
      .sort(
        (a, b) =>
          (chained ? 0 : naturalCompare(a.group ?? "", b.group ?? "")) || naturalCompare(a.label ?? a.id, b.label ?? b.id),
      );
    let members = sorted;
    if (chained) {
      // Walk along the connections, so neighbours in the chain become neighbours in the grid.
      const seen = new Set<string>();
      members = [];
      const linked = (id: string) => Array.from(neighbours.get(id)!).filter((other) => family.has(other));
      const starts = [...sorted].sort((a, b) => linked(a.id).length - linked(b.id).length);
      for (const start of starts) {
        const stack = [start.id];
        while (stack.length > 0) {
          const id = stack.pop()!;
          if (seen.has(id)) continue;
          seen.add(id);
          members.push(byId.get(id)!);
          const next = linked(id)
            .filter((other) => !seen.has(other))
            .sort((a, b) => naturalCompare(byId.get(b)!.label ?? b, byId.get(a)!.label ?? a));
          stack.push(...next);
        }
      }
    }
    const hubEdges = edges.filter((edge) => family.has(edge.source) !== family.has(edge.target));
    const stubs = new Map<string, number>();
    for (const edge of hubEdges) {
      const member = family.has(edge.source) ? edge.source : edge.target;
      stubs.set(member, (stubs.get(member) ?? 0) + 1);
    }
    const mostStubs = Math.max(1, ...Array.from(stubs.values()));
    const hubLabel = Math.max(0, ...hubEdges.filter((edge) => edge.label).map((edge) => labelWidth(edge.label!)));
    const innerLabel = Math.max(0, ...inner.filter((edge) => edge.label).map((edge) => labelWidth(edge.label!)));
    const cellWidth = Math.max(...members.map((member) => member.width), hubLabel + 8);
    const cellHeight = Math.max(...members.map((member) => member.height));
    const gapX = Math.max(GRID_GAP_X, chained ? innerLabel + 44 : 0);
    const gutter = (hubs.length + (chained ? 1 : 0)) * TRACK + mostStubs * (LABEL_HEIGHT + 4) + 12;
    // As many columns as make the grid about as wide as a screen is.
    const columns = Math.max(
      2,
      Math.min(members.length, Math.round(Math.sqrt((members.length * (cellHeight + gutter) * 1.7) / (cellWidth + gapX)))),
    );
    const rows = Math.ceil(members.length / columns);
    const padding = hubs.length * TRACK + 18;
    grids.push({
      id: `grid:${grids.length}`,
      members,
      hubs,
      chained,
      columns,
      cellWidth,
      cellHeight,
      gapX,
      gutter,
      padding,
      width: padding * 2 + columns * cellWidth + (columns - 1) * gapX,
      height: padding * 2 + rows * (cellHeight + gutter),
    });
  });
  return grids;
}

/** An element with the elements that hang on it alone, listed below it like an indented list. */
interface Stack {
  parent: LayoutNodeInput;
  leaves: LayoutNodeInput[];
  /** Where each leaf goes, relative to the parent's top-left corner. */
  places: Map<string, RoutePoint>;
  indent: number;
  /** Size of parent and leaves together, without the room for lines passing on the right. */
  width: number;
  height: number;
}

const STACK_TRUNK = 16;

/** Finds elements with two or more elements that are connected to nothing else. */
function findStacks(
  nodes: LayoutNodeInput[],
  edges: LayoutEdgeInput[],
  inGrid: Set<string>,
  /** Flow relationships: a step of a flow is not listed below the element before or after it. */
  flows: Set<string> = new Set(),
): Stack[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const neighbours = new Map<string, Set<string>>();
  for (const node of nodes) neighbours.set(node.id, new Set());
  const onFlow = new Set<string>();
  for (const edge of edges) {
    if (flows.has(edge.id)) onFlow.add(edge.source).add(edge.target);
    if (edge.source === edge.target) continue;
    neighbours.get(edge.source)?.add(edge.target);
    neighbours.get(edge.target)?.add(edge.source);
  }
  const leavesOf = new Map<string, LayoutNodeInput[]>();
  for (const node of nodes) {
    const around = neighbours.get(node.id)!;
    if (around.size !== 1 || inGrid.has(node.id) || onFlow.has(node.id)) continue;
    const parent = Array.from(around)[0];
    if (inGrid.has(parent) || neighbours.get(parent)!.size < 2) continue;
    leavesOf.set(parent, [...(leavesOf.get(parent) ?? []), node]);
  }
  const stacks: Stack[] = [];
  leavesOf.forEach((leaves, parentId) => {
    if (leaves.length < 2) return;
    const parent = byId.get(parentId)!;
    leaves.sort((a, b) => naturalCompare(a.group ?? "", b.group ?? "") || naturalCompare(a.label ?? a.id, b.label ?? b.id));
    const ids = new Set(leaves.map((leaf) => leaf.id));
    const own = edges.filter((edge) => ids.has(edge.source) || ids.has(edge.target));
    const label = Math.max(0, ...own.filter((edge) => edge.label).map((edge) => labelWidth(edge.label!)));
    const indent = STACK_TRUNK + label + 28;
    const places = new Map<string, RoutePoint>();
    let y = parent.height + 30;
    for (const leaf of leaves) {
      const lines = own.filter((edge) => edge.source === leaf.id || edge.target === leaf.id).length;
      const room = Math.max(leaf.height, lines * (LABEL_HEIGHT + 4));
      places.set(leaf.id, { x: indent, y: y + (room - leaf.height) / 2 });
      y += room + 24;
    }
    stacks.push({
      parent,
      leaves,
      places,
      indent,
      width: Math.max(parent.width, indent + Math.max(...leaves.map((leaf) => leaf.width))),
      height: y - 24,
    });
  });
  return stacks;
}

function sideOf(point: RoutePoint, rect: Rect): { side: RouteSide; offset: number } {
  const distances: Array<[RouteSide, number]> = [
    ["top", Math.abs(point.y - rect.y)],
    ["bottom", Math.abs(point.y - (rect.y + rect.height))],
    ["left", Math.abs(point.x - rect.x)],
    ["right", Math.abs(point.x - (rect.x + rect.width))],
  ];
  distances.sort((a, b) => a[1] - b[1]);
  const side = distances[0][0];
  const along = side === "top" || side === "bottom" ? (point.x - rect.x) / rect.width : (point.y - rect.y) / rect.height;
  return { side, offset: Math.min(1, Math.max(0, Math.round(along * 1000) / 1000)) };
}

type Segment = { a: RoutePoint; b: RoutePoint; edge: string };

/** Lower is better: crossings count most, then corners, line length and how far the shape is from a screen's. */
function score(
  routes: Map<string, RoutePoint[]>,
  endpoints: Map<string, [string, string]>,
  /** Relationships of one grid form a bus; where its lines cross each other is by design. */
  busOf: Map<string, string>,
  bounds: Rect,
) {
  const horizontal: Segment[] = [];
  const vertical: Segment[] = [];
  let corners = 0;
  let length = 0;
  routes.forEach((points, edge) => {
    corners += Math.max(0, points.length - 2);
    for (let i = 1; i < points.length; i += 1) {
      const a = points[i - 1];
      const b = points[i];
      length += Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
      (Math.abs(a.y - b.y) < 0.5 ? horizontal : vertical).push({ a, b, edge });
    }
  });
  let crossings = 0;
  for (const h of horizontal) {
    const [hx1, hx2] = h.a.x < h.b.x ? [h.a.x, h.b.x] : [h.b.x, h.a.x];
    for (const v of vertical) {
      if (v.edge === h.edge) continue;
      const [vy1, vy2] = v.a.y < v.b.y ? [v.a.y, v.b.y] : [v.b.y, v.a.y];
      if (v.a.x > hx1 + 1 && v.a.x < hx2 - 1 && h.a.y > vy1 + 1 && h.a.y < vy2 - 1) {
        // Lines of one element that part ways are a branch, not a crossing.
        const [hs, ht] = endpoints.get(h.edge)!;
        const [vs, vt] = endpoints.get(v.edge)!;
        if (hs === vs || hs === vt || ht === vs || ht === vt) continue;
        if (busOf.has(h.edge) && busOf.get(h.edge) === busOf.get(v.edge)) continue;
        crossings += 1;
      }
    }
  }
  const aspect = bounds.width / Math.max(1, bounds.height);
  const shape = Math.abs(Math.log(aspect / 1.6));
  const edgeCount = Math.max(1, routes.size);
  return { crossings, corners, aspect: Math.round(aspect * 100) / 100, value: crossings * 10 + corners + length / edgeCount / 150 + shape * edgeCount * 1.5 + shape * 4 };
}

const overlap = (a: Rect, b: Rect, margin = 0) =>
  a.x < b.x + b.width + margin && b.x < a.x + a.width + margin && a.y < b.y + b.height + margin && b.y < a.y + a.height + margin;

/**
 * Gives every label that has no place yet a place on its relationship: on a
 * segment long enough to hold it, clear of elements and of other labels, and
 * preferably where no other relationship passes.
 */
function placeLabels(edges: LayoutEdgeInput[], results: Map<string, LayoutEdgeResult>, nodeRects: Rect[]) {
  const placed: Rect[] = [];
  const segments: Array<{ a: RoutePoint; b: RoutePoint; edge: string }> = [];
  results.forEach((result, id) => {
    const points = result.route.points;
    for (let i = 1; i < points.length; i += 1) segments.push({ a: points[i - 1], b: points[i], edge: id });
    const label = edges.find((edge) => edge.id === id)?.label;
    if (result.route.label && label) {
      const width = labelWidth(label);
      placed.push({ x: result.route.label.x - width / 2, y: result.route.label.y - LABEL_HEIGHT / 2, width, height: LABEL_HEIGHT });
    }
  });
  const crossed = (box: Rect, own: string) =>
    segments.filter(
      (segment) =>
        segment.edge !== own &&
        overlap(box, {
          x: Math.min(segment.a.x, segment.b.x),
          y: Math.min(segment.a.y, segment.b.y),
          width: Math.abs(segment.a.x - segment.b.x),
          height: Math.abs(segment.a.y - segment.b.y),
        }),
    ).length;
  // Short relationships have the fewest places to choose from: they go first.
  const order = edges
    .filter((edge) => edge.label && results.has(edge.id) && !results.get(edge.id)!.route.label)
    .map((edge) => {
      const points = results.get(edge.id)!.route.points;
      let length = 0;
      for (let i = 1; i < points.length; i += 1) length += Math.abs(points[i].x - points[i - 1].x) + Math.abs(points[i].y - points[i - 1].y);
      return { edge, length };
    })
    .sort((a, b) => a.length - b.length);
  for (const { edge } of order) {
    const result = results.get(edge.id)!;
    const points = result.route.points;
    const width = labelWidth(edge.label!);
    let best: { box: Rect; cost: number } | undefined;
    for (let i = 1; i < points.length; i += 1) {
      const a = points[i - 1];
      const b = points[i];
      const horizontal = Math.abs(a.y - b.y) < 0.5;
      const length = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
      const needed = horizontal ? width + 12 : LABEL_HEIGHT + 12;
      const fits = length >= needed;
      for (const t of fits ? [0.5, 0.35, 0.65, 0.2, 0.8] : [0.5]) {
        // Keep the label clear of the ends, where the arrowhead and the element are.
        const room = fits ? Math.max(0, (length - needed) / 2) / Math.max(1, length) : 0;
        const at = 0.5 + (t - 0.5) * 2 * room;
        const centre = { x: a.x + (b.x - a.x) * at, y: a.y + (b.y - a.y) * at };
        const box = { x: centre.x - width / 2, y: centre.y - LABEL_HEIGHT / 2, width, height: LABEL_HEIGHT };
        const cost =
          (fits ? 0 : 40) +
          nodeRects.filter((rect) => overlap(box, rect, 2)).length * 200 +
          placed.filter((other) => overlap(box, other, 3)).length * 120 +
          crossed(box, edge.id) * 25 +
          Math.abs(t - 0.5) * 4 -
          Math.min(length, 400) / 100;
        if (!best || cost < best.cost) best = { box, cost };
      }
    }
    if (!best) continue;
    placed.push(best.box);
    result.route.label = { x: best.box.x + best.box.width / 2, y: best.box.y + LABEL_HEIGHT / 2 };
  }
}

/**
 * The relationships a flow runs along: between two Behaviors or Events, and
 * the object flows, where a Behavior hands an Object on to the next one (the
 * Object has a relationship from a Behavior and one to a Behavior). Each is
 * given as the direction it runs in, which is the direction it is drawn in.
 * Other relationships of a Behavior (where it happens, who performs it) are
 * not part of the flow: they must not decide the order of the steps.
 */
export function findFlowEdges(nodes: LayoutNodeInput[], edges: LayoutEdgeInput[]): Set<string> {
  const active = new Set(nodes.filter((node) => node.active).map((node) => node.id));
  const fromActive = new Set<string>();
  const toActive = new Set<string>();
  for (const edge of edges) {
    if (edge.source === edge.target || edge.reversed) continue;
    if (active.has(edge.source) && !active.has(edge.target)) fromActive.add(edge.target);
    if (active.has(edge.target) && !active.has(edge.source)) toActive.add(edge.source);
  }
  const handedOn = (id: string) => fromActive.has(id) && toActive.has(id);
  const flows = new Set<string>();
  for (const edge of edges) {
    if (edge.source === edge.target || edge.reversed) continue;
    const a = active.has(edge.source);
    const b = active.has(edge.target);
    if ((a && b) || (a && handedOn(edge.target)) || (b && handedOn(edge.source))) flows.add(edge.id);
  }
  // A shortcut past steps that a longer flow already connects (a batch that
  // "includes" each of its steps, which follow one another) is not a step of
  // the flow: it would pull every step next to the batch.
  const flowEdges = edges.filter((edge) => flows.has(edge.id));
  if (flowEdges.length > 1500) return flows;
  const next = new Map<string, LayoutEdgeInput[]>();
  for (const edge of flowEdges) next.set(edge.source, [...(next.get(edge.source) ?? []), edge]);
  for (const shortcut of flowEdges) {
    const seen = new Set<string>([shortcut.source]);
    const stack = [shortcut.source];
    let found = false;
    while (stack.length > 0 && !found) {
      for (const edge of next.get(stack.pop()!) ?? []) {
        if (edge.id === shortcut.id || !flows.has(edge.id) || seen.has(edge.target)) continue;
        if (edge.target === shortcut.target) {
          found = true;
          break;
        }
        seen.add(edge.target);
        stack.push(edge.target);
      }
    }
    if (found) flows.delete(shortcut.id);
  }
  return flows;
}

/** A diagram is a flow diagram when a flow links at least two Behaviors or Events. */
function isFlowDiagram(nodes: LayoutNodeInput[], edges: LayoutEdgeInput[], flows: Set<string>) {
  const active = new Set(nodes.filter((node) => node.active).map((node) => node.id));
  const onFlow = new Set<string>();
  for (const edge of edges) {
    if (!flows.has(edge.id)) continue;
    if (active.has(edge.source)) onFlow.add(edge.source);
    if (active.has(edge.target)) onFlow.add(edge.target);
  }
  return onFlow.size >= 2;
}

const elk = new ELK();

async function layoutOnce(
  nodes: LayoutNodeInput[],
  edges: LayoutEdgeInput[],
  grids: Grid[],
  direction: LayoutDirection,
  wrap: boolean,
  stacks: Stack[],
  /** From a first run: where along its element's side each line end was, to keep that order. */
  portOrder?: Map<string, number>,
  /** The relationships a flow runs along (see findFlowEdges): they point the main direction and stay short. */
  flows: Set<string> = new Set(),
) {
  const gridOf = new Map<string, Grid>();
  grids.forEach((grid) => grid.members.forEach((member) => gridOf.set(member.id, grid)));
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const stackOf = new Map(stacks.map((stack) => [stack.parent.id, stack]));
  const leafOf = new Map<string, Stack>();
  stacks.forEach((stack) => stack.leaves.forEach((leaf) => leafOf.set(leaf.id, stack)));

  // One line stands for all relationships between a hub and a grid; those
  // inside a grid or a stack are drawn afterwards.
  const elkEdges: ElkExtendedEdge[] = [];
  const elkLabels: string[] = [];
  const trunks = new Map<string, string>();
  /** Per stack parent: the lines that arrive at it and leave it (as ELK sees their direction). */
  const arriving = new Map<string, string[]>();
  const leaving = new Map<string, string[]>();
  const addElkEdge = (id: string, from: string, to: string) => {
    if (stackOf.has(from)) leaving.set(from, [...(leaving.get(from) ?? []), id]);
    if (stackOf.has(to)) arriving.set(to, [...(arriving.get(to) ?? []), id]);
    elkEdges.push({
      id,
      sources: [portOrder && stackOf.has(from) ? `${id}:out` : from],
      targets: [portOrder && stackOf.has(to) ? `${id}:in` : to],
      ...(flows.has(id)
        ? { layoutOptions: { "elk.layered.priority.direction": "10", "elk.layered.priority.shortness": "10", "elk.layered.priority.straightness": "10" } }
        : {}),
    });
  };
  for (const edge of edges) {
    if (!byId.has(edge.source) || !byId.has(edge.target)) continue;
    if (leafOf.has(edge.source) || leafOf.has(edge.target)) continue;
    const sourceGrid = gridOf.get(edge.source);
    const targetGrid = gridOf.get(edge.target);
    const grid = sourceGrid ?? targetGrid;
    if (grid) {
      if (sourceGrid && targetGrid) continue;
      const hub = sourceGrid ? edge.target : edge.source;
      const key = `${grid.id}\u0000${hub}`;
      if (trunks.has(key)) continue;
      // Hubs sit before their grid, whichever way the relationships point.
      trunks.set(key, `trunk:${trunks.size}`);
      addElkEdge(trunks.get(key)!, hub, grid.id);
      continue;
    }
    if (edge.label) elkLabels.push(edge.label);
    addElkEdge(edge.id, edge.reversed ? edge.target : edge.source, edge.reversed ? edge.source : edge.target);
  }

  // A stack is one box for ELK. Lines arrive at the parent's side that faces
  // the flow and leave at the opposite one; top to bottom, they leave down a
  // lane to the right of the leaves.
  const sorted = (ids: string[], end: "in" | "out") =>
    [...ids].sort((a, b) => (portOrder?.get(`${a}:${end}`) ?? 0) - (portOrder?.get(`${b}:${end}`) ?? 0));
  /** How a leaving line gets from the parent to the stack's edge, relative to the parent. */
  const exits = new Map<string, RoutePoint[]>();
  const children: ElkNode[] = [];
  for (const node of nodes) {
    if (gridOf.has(node.id) || leafOf.has(node.id)) continue;
    const stack = stackOf.get(node.id);
    if (!stack) {
      children.push({ id: node.id, width: node.width, height: node.height });
      continue;
    }
    const ins = sorted(arriving.get(node.id) ?? [], "in");
    const outs = sorted(leaving.get(node.id) ?? [], "out");
    const width = stack.width + (direction === "DOWN" && outs.length > 0 ? outs.length * TRACK + 12 : 0);
    const height = stack.height + (direction === "DOWN" && outs.length > 0 ? 10 : 0);
    const ports: NonNullable<ElkNode["ports"]> = [];
    ins.forEach((id, index) => {
      const at = (index + 1) / (ins.length + 1);
      ports.push({
        id: `${id}:in`,
        width: 0,
        height: 0,
        ...(direction === "DOWN" ? { x: node.width * at, y: 0 } : { x: 0, y: node.height * at }),
        layoutOptions: { "elk.port.side": direction === "DOWN" ? "NORTH" : "WEST" },
      });
    });
    outs.forEach((id, index) => {
      if (direction === "DOWN") {
        const x = width - 10 - (outs.length - 1 - index) * TRACK;
        const y = (node.height * (outs.length - index)) / (outs.length + 1);
        ports.push({ id: `${id}:out`, width: 0, height: 0, x, y: height, layoutOptions: { "elk.port.side": "SOUTH" } });
        exits.set(id, [{ x: node.width, y }, { x, y }]);
      } else {
        const y = (node.height * (index + 1)) / (outs.length + 1);
        ports.push({ id: `${id}:out`, width: 0, height: 0, x: width, y, layoutOptions: { "elk.port.side": "EAST" } });
        exits.set(id, [{ x: node.width, y }]);
      }
    });
    children.push({
      id: node.id,
      width,
      height,
      ...(portOrder ? { ports, layoutOptions: { "elk.portConstraints": "FIXED_POS" } } : {}),
    });
  }
  for (const grid of grids) children.push({ id: grid.id, width: grid.width, height: grid.height });
  if (flows.size > 0) {
    // The flow comes first (at the top); parts of the diagram it does not reach follow it.
    // Whole parts move, so the order inside each part stays as it was.
    const boxOf = (id: string) => gridOf.get(id)?.id ?? leafOf.get(id)?.parent.id ?? id;
    const part = new Map(children.map((child) => [child.id, child.id]));
    const root = (id: string): string => (part.get(id) === id ? id : root(part.get(id)!));
    for (const edge of edges) {
      const [a, b] = [boxOf(edge.source), boxOf(edge.target)];
      if (part.has(a) && part.has(b) && root(a) !== root(b)) part.set(root(a), root(b));
    }
    const onFlow = new Set(edges.filter((edge) => flows.has(edge.id) && part.has(boxOf(edge.source))).map((edge) => root(boxOf(edge.source))));
    children.sort((a, b) => Number(onFlow.has(root(b.id))) - Number(onFlow.has(root(a.id))));
  }

  // ELK is not given the labels (it cannot cut a long diagram into pieces when
  // it has to place them), so the layers get room for them here.
  const widestLabel = Math.max(0, ...elkLabels.map(labelWidth));
  const layerGap = direction === "RIGHT" ? Math.max(90, Math.min(widestLabel, 170) + 48) : 96;

  const graph: ElkNode = {
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": direction,
      "elk.edgeRouting": "ORTHOGONAL",
      "elk.layered.spacing.nodeNodeBetweenLayers": String(layerGap),
      "elk.spacing.nodeNode": "56",
      "elk.spacing.edgeNode": "28",
      "elk.spacing.edgeEdge": "16",
      "elk.layered.spacing.edgeNodeBetweenLayers": "28",
      "elk.layered.spacing.edgeEdgeBetweenLayers": "16",
      "elk.spacing.componentComponent": "80",
      "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
      "elk.layered.nodePlacement.favorStraightEdges": "true",
      "elk.layered.thoroughness": "30",
      "elk.layered.crossingMinimization.greedySwitch.type": "TWO_SIDED",
      // In a flow, the flow decides which way a loop is cut (it goes back against the flow).
      "elk.layered.cycleBreaking.strategy": flows.size > 0 ? "GREEDY" : "GREEDY_MODEL_ORDER",
      "elk.layered.considerModelOrder.strategy": "PREFER_EDGES",
      ...(flows.size > 0 ? { "elk.layered.considerModelOrder.components": "MODEL_ORDER" } : {}),
      "elk.separateConnectedComponents": "true",
      "elk.aspectRatio": "1.6",
      "elk.padding": "[top=0,left=0,bottom=0,right=0]",
      // A long diagram is cut into pieces that are put next to each other.
      ...(wrap ? { "elk.layered.wrapping.strategy": "MULTI_EDGE", "elk.layered.wrapping.additionalEdgeSpacing": "24" } : {}),
    },
    children,
    edges: elkEdges,
  };
  const laidOut = await elk.layout(graph);

  const positions = new Map<string, RoutePoint>();
  const rects = new Map<string, Rect>();
  for (const child of laidOut.children ?? []) {
    rects.set(child.id, { x: child.x ?? 0, y: child.y ?? 0, width: child.width ?? 0, height: child.height ?? 0 });
  }
  for (const stack of stacks) {
    const box = rects.get(stack.parent.id);
    if (!box) continue;
    rects.set(stack.parent.id, { x: box.x, y: box.y, width: stack.parent.width, height: stack.parent.height });
    for (const leaf of stack.leaves) {
      const place = stack.places.get(leaf.id)!;
      rects.set(leaf.id, { x: box.x + place.x, y: box.y + place.y, width: leaf.width, height: leaf.height });
    }
  }
  for (const node of nodes) {
    const rect = rects.get(node.id);
    if (rect) positions.set(node.id, { x: rect.x, y: rect.y });
  }

  // Grid members, row by row; a chain turns round at the end of each row.
  const cell = new Map<string, { row: number; column: number }>();
  for (const grid of grids) {
    const box = rects.get(grid.id)!;
    grid.members.forEach((member, index) => {
      const row = Math.floor(index / grid.columns);
      const along = index % grid.columns;
      const column = grid.chained && row % 2 === 1 ? grid.columns - 1 - along : along;
      cell.set(member.id, { row, column });
      const x = box.x + grid.padding + column * (grid.cellWidth + grid.gapX) + (grid.cellWidth - member.width) / 2;
      const y = box.y + grid.padding + row * (grid.cellHeight + grid.gutter) + grid.gutter;
      positions.set(member.id, { x, y });
      rects.set(member.id, { x, y, width: member.width, height: member.height });
    });
  }

  const sections = new Map<string, { points: RoutePoint[] }>();
  const portCoords = new Map<string, number>();
  const along = (point: RoutePoint) => (direction === "DOWN" ? point.x : point.y);
  for (const edge of laidOut.edges ?? []) {
    const section = edge.sections?.[0];
    if (!section) continue;
    portCoords.set(`${edge.id}:out`, along(section.startPoint));
    portCoords.set(`${edge.id}:in`, along(section.endPoint));
    const points: RoutePoint[] = [section.startPoint, ...(section.bendPoints ?? []), section.endPoint];
    const exit = portOrder ? exits.get(edge.id) : undefined;
    const from = exit ? Array.from(stackOf.keys()).find((id) => (leaving.get(id) ?? []).includes(edge.id)) : undefined;
    const origin = from ? rects.get(from) : undefined;
    if (exit && origin) points.unshift(...exit.map((point) => ({ x: origin.x + point.x, y: origin.y + point.y })));
    sections.set(edge.id, { points: simplifyRoute(points) });
  }

  const results = new Map<string, LayoutEdgeResult>();
  const routes = new Map<string, RoutePoint[]>();
  const endpoints = new Map<string, [string, string]>();
  const finish = (edge: LayoutEdgeInput, points: RoutePoint[], label?: RoutePoint) => {
    const sourceRect = rects.get(edge.source);
    const targetRect = rects.get(edge.target);
    if (!sourceRect || !targetRect || points.length < 2) return;
    const source = sideOf(points[0], sourceRect);
    const target = sideOf(points[points.length - 1], targetRect);
    results.set(edge.id, {
      sourceSide: source.side,
      targetSide: target.side,
      sourceOffset: source.offset,
      targetOffset: target.offset,
      route: { points, ...(label ? { label } : {}) },
    });
    routes.set(edge.id, points);
    endpoints.set(edge.id, [edge.source, edge.target]);
  };

  // A leaf's relationships: down the trunk under the parent's left end, then across into the leaf.
  const leafLines = new Map<string, number>();
  for (const edge of edges) {
    const stack = leafOf.get(edge.source) ?? leafOf.get(edge.target);
    if (!stack) continue;
    const leafId = leafOf.has(edge.source) ? edge.source : edge.target;
    const parentRect = rects.get(stack.parent.id);
    const leafRect = rects.get(leafId);
    if (!parentRect || !leafRect) continue;
    const total = edges.filter((other) => other.source === leafId || other.target === leafId).length;
    const nth = leafLines.get(leafId) ?? 0;
    leafLines.set(leafId, nth + 1);
    const y = leafRect.y + leafRect.height / 2 + (nth - (total - 1) / 2) * (LABEL_HEIGHT + 4);
    const trunkX = parentRect.x + STACK_TRUNK;
    const points = [
      { x: trunkX, y: parentRect.y + parentRect.height },
      { x: trunkX, y },
      { x: leafRect.x, y },
    ];
    finish(
      edge,
      edge.source === leafId ? [...points].reverse() : points,
      edge.label ? { x: (trunkX + leafRect.x) / 2 + 4, y } : undefined,
    );
  }

  // Each grid member's relationships to hubs come in from above, side by side.
  const stubsOf = new Map<string, string[]>();
  for (const edge of edges) {
    const sourceGrid = gridOf.get(edge.source);
    const targetGrid = gridOf.get(edge.target);
    if (!sourceGrid === !targetGrid) continue;
    const member = sourceGrid ? edge.source : edge.target;
    stubsOf.set(member, [...(stubsOf.get(member) ?? []), edge.id]);
  }
  /** Where relationships between grid members attach, clear of the hub lines. */
  const INNER_AT = 0.92;
  const pairCount = new Map<string, number>();

  for (const edge of edges) {
    const sourceGrid = gridOf.get(edge.source);
    const targetGrid = gridOf.get(edge.target);
    const grid = sourceGrid ?? targetGrid;
    if (leafOf.has(edge.source) || leafOf.has(edge.target)) continue;
    if (!grid) {
      const section = sections.get(edge.id);
      if (!section) continue;
      finish(edge, edge.reversed ? [...section.points].reverse() : section.points);
      continue;
    }
    const box = rects.get(grid.id)!;
    const rowTop = (row: number) => box.y + grid.padding + row * (grid.cellHeight + grid.gutter);
    if (sourceGrid && targetGrid) {
      if (sourceGrid !== targetGrid || edge.source === edge.target) continue;
      const a = rects.get(edge.source)!;
      const b = rects.get(edge.target)!;
      const from = cell.get(edge.source)!;
      const to = cell.get(edge.target)!;
      const pair = [edge.source, edge.target].sort().join("\u0000");
      const nth = pairCount.get(pair) ?? 0;
      pairCount.set(pair, nth + 1);
      if (from.row === to.row && Math.abs(from.column - to.column) === 1) {
        // Neighbours in a row: straight across.
        const y = a.y + Math.min(a.height, b.height) * (0.5 + (nth % 2 === 1 ? 0.22 : -0.22) * Math.ceil(nth / 2));
        const leftToRight = from.column < to.column;
        const start = { x: leftToRight ? a.x + a.width : a.x, y };
        const end = { x: leftToRight ? b.x : b.x + b.width, y };
        finish(edge, [start, end], { x: (start.x + end.x) / 2, y });
        continue;
      }
      // Otherwise: down into the row gap below, across, and into the target from above.
      const startX = a.x + a.width * INNER_AT - nth * 6;
      const endX = b.x + b.width * INNER_AT - nth * 6;
      if (from.row !== to.row && from.column === to.column && Math.abs(from.row - to.row) === 1) {
        const [upper, lower] = from.row < to.row ? [a, b] : [b, a];
        // Straight down, where both elements are.
        const x = Math.min(a.x + a.width, b.x + b.width) - 14 - nth * 6;
        const down = [
          { x, y: upper.y + upper.height },
          { x, y: lower.y },
        ];
        finish(edge, from.row < to.row ? down : [...down].reverse());
        continue;
      }
      const leaveTrack = rowTop(from.row + 1) + 6;
      const arriveTrack = rowTop(to.row) + 6;
      const channel = a.x + a.width + 10 + nth * 6;
      const path: RoutePoint[] = [{ x: startX, y: a.y + a.height }, { x: startX, y: leaveTrack }];
      if (leaveTrack === arriveTrack) path.push({ x: endX, y: arriveTrack });
      else path.push({ x: channel, y: leaveTrack }, { x: channel, y: arriveTrack }, { x: endX, y: arriveTrack });
      path.push({ x: endX, y: b.y });
      finish(edge, simplifyRoute(path));
      continue;
    }
    // A relationship between a hub and a grid member: the trunk from the hub
    // to the grid, round the grid's edge to the hub's line down the left,
    // along the member's row and down into the member.
    const hub = sourceGrid ? edge.target : edge.source;
    const member = sourceGrid ? edge.source : edge.target;
    const trunk = sections.get(trunks.get(`${grid.id}\u0000${hub}`) ?? "");
    const memberRect = rects.get(member);
    const place = cell.get(member);
    if (!trunk || !memberRect || !place) continue;
    const lane = grid.hubs.indexOf(hub);
    const stubs = stubsOf.get(member) ?? [edge.id];
    const stub = stubs.indexOf(edge.id);
    const entry = trunk.points[trunk.points.length - 1];
    const entrySide = sideOf(entry, box).side;
    const inset = 8 + lane * TRACK;
    const spineX = box.x + inset;
    const branchY = rowTop(place.row) + 6 + (lane + (grid.chained ? 1 : 0)) * TRACK;
    const stubX = memberRect.x + (memberRect.width * 0.84 * (stub + 1)) / (stubs.length + 1);
    const path: RoutePoint[] = [...trunk.points];
    if (entrySide === "top") {
      path.push({ x: entry.x, y: box.y + inset }, { x: spineX, y: box.y + inset });
    } else if (entrySide === "bottom") {
      path.push({ x: entry.x, y: box.y + box.height - inset }, { x: spineX, y: box.y + box.height - inset });
    } else if (entrySide === "right") {
      path.push(
        { x: box.x + box.width - inset, y: entry.y },
        { x: box.x + box.width - inset, y: box.y + inset },
        { x: spineX, y: box.y + inset },
      );
    } else {
      path.push({ x: spineX, y: entry.y });
    }
    path.push({ x: spineX, y: branchY }, { x: stubX, y: branchY }, { x: stubX, y: memberRect.y });
    const points = simplifyRoute(path);
    const label = edge.label
      ? { x: stubX, y: memberRect.y - 4 - LABEL_HEIGHT / 2 - (stubs.length - 1 - stub) * (LABEL_HEIGHT + 4) }
      : undefined;
    finish(edge, sourceGrid ? [...points].reverse() : points, label);
  }

  placeLabels(edges, results, Array.from(rects.entries()).filter(([id]) => byId.has(id)).map(([, rect]) => rect));

  const busOf = new Map<string, string>();
  for (const edge of edges) {
    const grid = gridOf.get(edge.source) ?? gridOf.get(edge.target);
    if (grid) busOf.set(edge.id, grid.id);
  }
  let right = 0;
  let bottom = 0;
  rects.forEach((rect) => {
    right = Math.max(right, rect.x + rect.width);
    bottom = Math.max(bottom, rect.y + rect.height);
  });
  const quality = score(routes, endpoints, busOf, { x: 0, y: 0, width: right, height: bottom });
  // A flow that turns back (where a long one is cut into rows) reads worse than one that runs on.
  let backward = 0;
  flows.forEach((id) => {
    const points = routes.get(id);
    if (!points) return;
    const [start, end] = [points[0], points[points.length - 1]];
    if (direction === "RIGHT" ? end.x < start.x : end.y < start.y) backward += 1;
  });
  quality.value += backward * 8;
  return { direction, positions, edges: results, portCoords, quality };
}

/** Lays out a diagram. Elements without a size, and relationships to elements not given, are left out. */
export async function magicLayout(
  nodes: LayoutNodeInput[],
  edges: LayoutEdgeInput[],
  options: LayoutOptions = {},
): Promise<LayoutResult> {
  const known = new Set(nodes.map((node) => node.id));
  const usable = edges.filter((edge) => known.has(edge.source) && known.has(edge.target));
  const grids = findGrids(nodes, usable);
  const flowEdges = findFlowEdges(nodes, usable);
  const flow = isFlowDiagram(nodes, usable, flowEdges);
  const flows = flow ? flowEdges : new Set<string>();
  const stacks = findStacks(nodes, usable, new Set(grids.flatMap((grid) => grid.members.map((member) => member.id))), flows);
  // A flow runs left to right, as time does in flow mode and the timeline; the
  // other relationships follow the same direction.
  const directions: LayoutDirection[] = options.direction ? [options.direction] : flow ? ["RIGHT"] : ["DOWN", "RIGHT"];
  // Every combination is tried and the best picture kept; large diagrams get fewer tries.
  const large = nodes.length > 400;
  let best: Awaited<ReturnType<typeof layoutOnce>> | undefined;
  for (const direction of directions) {
    for (const wrap of large ? [false] : [false, true]) {
      for (const stacked of stacks.length > 0 ? [true, false] : [false]) {
        let candidate = await layoutOnce(nodes, usable, grids, direction, wrap, stacked ? stacks : [], undefined, flows);
        if (stacked) candidate = await layoutOnce(nodes, usable, grids, direction, wrap, stacks, candidate.portCoords, flows);
        if (!best || candidate.quality.value < best.quality.value) best = candidate;
      }
    }
  }
  const result = best!;
  const origin = options.origin ?? { x: 0, y: 0 };
  const move = (point: RoutePoint) => ({ x: Math.round(point.x + origin.x), y: Math.round(point.y + origin.y) });
  const positions = new Map<string, RoutePoint>();
  result.positions.forEach((point, id) => positions.set(id, move(point)));
  const moved = new Map<string, LayoutEdgeResult>();
  result.edges.forEach((edge, id) =>
    moved.set(id, {
      ...edge,
      route: { points: edge.route.points.map(move), ...(edge.route.label ? { label: move(edge.route.label) } : {}) },
    }),
  );
  return { direction: result.direction, positions, edges: moved, grids: grids.map((grid) => grid.members.length), flow };
}
