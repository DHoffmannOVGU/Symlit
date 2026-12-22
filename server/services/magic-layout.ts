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
 *  - Four or more relationships of one kind on one element (a brewery that
 *    operates fourteen vessels) are drawn after everything else as a bus, by
 *    the router in orthogonal-router.ts; the label is shown once, on the trunk.
 *  - A relationship from an element to itself is a loop beside it, in room
 *    kept free for it and its label.
 *
 * Pure: takes sizes and connections, returns positions and routes. The view
 * endpoint (routes/flow.ts) applies the result to a stored diagram.
 */
import ELK from "elkjs/lib/elk.bundled.js";
import type { ElkExtendedEdge, ElkNode } from "elkjs/lib/elk-api";
import { simplifyRoute, type EdgeRoute, type RoutePoint, type RouteSide } from "@shared/edge-route";
import { OrthogonalRouter, type RouterRect, type RouterSegment } from "./orthogonal-router";

export type LayoutDirection = "DOWN" | "RIGHT";

export interface LayoutNodeInput {
  id: string;
  width: number;
  height: number;
  /** Elements with the same group (their type) and the same neighbours can form a grid. */
  group?: string;
  /** Orders the members of a grid. */
  label?: string;
  /** A Behavior or an Event: an element a flow runs through (the steps of a process). */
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
/** How much wider or taller than a screen (1.6 : 1) a picture may be before its shape counts against it. */
const SHAPE_TOLERANCE = 1.8;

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
  /** Buses whose lines share their way (fans): a crossing or corner they share counts once. */
  shared: Set<string> = new Set(),
) {
  const groupOf = (edge: string) => (shared.has(busOf.get(edge) ?? "") ? busOf.get(edge)! : edge);
  const seenCorners = new Set<string>();
  const horizontal: Segment[] = [];
  const vertical: Segment[] = [];
  let corners = 0;
  let length = 0;
  /** How much longer the lines are than the straight (right-angled) way between their ends: lines that go round. */
  let detour = 0;
  routes.forEach((points, edge) => {
    const group = groupOf(edge);
    for (let i = 1; i < points.length - 1; i += 1) {
      const key = `${group}|${Math.round(points[i].x)}|${Math.round(points[i].y)}`;
      if (group === edge || !seenCorners.has(key)) corners += 1;
      seenCorners.add(key);
    }
    const [first, last] = [points[0], points[points.length - 1]];
    detour -= Math.abs(first.x - last.x) + Math.abs(first.y - last.y);
    for (let i = 1; i < points.length; i += 1) {
      const a = points[i - 1];
      const b = points[i];
      length += Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
      detour += Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
      (Math.abs(a.y - b.y) < 0.5 ? horizontal : vertical).push({ a, b, edge });
    }
  });
  let crossings = 0;
  const seenCrossings = new Set<string>();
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
        const [gh, gv] = [groupOf(h.edge), groupOf(v.edge)];
        if (gh !== h.edge || gv !== v.edge) {
          const key = `${gh}|${gv}|${Math.round(v.a.x)}|${Math.round(h.a.y)}`;
          if (seenCrossings.has(key)) continue;
          seenCrossings.add(key);
        }
        crossings += 1;
      }
    }
  }
  const aspect = bounds.width / Math.max(1, bounds.height);
  // A picture somewhat wider or taller than a screen still fits well; only beyond that does the shape count.
  const shape = Math.max(0, Math.abs(Math.log(aspect / 1.6)) - Math.log(SHAPE_TOLERANCE));
  const edgeCount = Math.max(1, routes.size);
  return {
    crossings,
    corners,
    aspect: Math.round(aspect * 100) / 100,
    // Far too wide or too tall (a strip of tiny elements at fit) counts more and more.
    value: crossings * 10 + corners + length / edgeCount / 150 + detour / 200 + (shape + shape * shape * 2) * edgeCount * 1.5 + shape * 4,
  };
}

const overlap = (a: Rect, b: Rect, margin = 0) =>
  a.x < b.x + b.width + margin && b.x < a.x + a.width + margin && a.y < b.y + b.height + margin && b.y < a.y + a.height + margin;

/**
 * Gives every label that has no place yet a place on its relationship: on a
 * segment long enough to hold it, clear of elements and of other labels, and
 * preferably where no other relationship passes.
 */
function placeLabels(
  edges: LayoutEdgeInput[],
  results: Map<string, LayoutEdgeResult>,
  nodeRects: Rect[],
  /** Lines of one bus: they share segments, which do not count as crossing the label. */
  busOf: Map<string, string> = new Map(),
  /** Per line: the segments (by index) its label should go on, where it fits. */
  preferred: Map<string, number[]> = new Map(),
) {
  const placed: Rect[] = [];
  const labels = new Map(edges.map((edge) => [edge.id, edge.label]));
  /** Every segment as a box without thickness. */
  const segments: Array<{ box: Rect; edge: string }> = [];
  results.forEach((result, id) => {
    const points = result.route.points;
    for (let i = 1; i < points.length; i += 1) {
      const [a, b] = [points[i - 1], points[i]];
      const box = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
      segments.push({ box, edge: id });
    }
    const label = labels.get(id);
    if (result.route.label && label) {
      const width = labelWidth(label);
      placed.push({ x: result.route.label.x - width / 2, y: result.route.label.y - LABEL_HEIGHT / 2, width, height: LABEL_HEIGHT });
    }
  });
  const crossed = (box: Rect, own: string) =>
    segments.filter(
      (segment) =>
        overlap(box, segment.box) &&
        segment.edge !== own &&
        !(busOf.has(own) && busOf.get(segment.edge) === busOf.get(own)),
    ).length;
  // Short relationships have the fewest places to choose from: they go first.
  const order = edges
    .filter((edge) => edge.label && results.has(edge.id) && !results.get(edge.id)!.route.label && !results.get(edge.id)!.route.labelShared)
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
    const wanted = preferred.get(edge.id);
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
        let cost =
          (wanted && !wanted.includes(i) ? 150 : 0) +
          (fits ? 0 : 40) +
          nodeRects.filter((rect) => overlap(box, rect, 2)).length * 200 +
          placed.filter((other) => overlap(box, other, 3)).length * 120 +
          Math.abs(t - 0.5) * 4 -
          Math.min(length, 400) / 100;
        // Lines passing through only add to the cost, and looking for them takes longest.
        if (best && cost >= best.cost) continue;
        cost += crossed(box, edge.id) * 25;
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

/** From this many relationships of one kind on one element, they are drawn as a bus. */
const FAN_MIN = 4;

/** Many relationships of one kind between one element and others: drawn as one bus. */
interface Fan {
  id: string;
  hub: string;
  edges: LayoutEdgeInput[];
}

/**
 * Finds the fans: an element with FAN_MIN or more relationships of the same
 * kind (same label, same direction) to elements that are not in a grid or a
 * stack. A relationship that could belong to two fans goes to the larger one.
 */
function findFans(edges: LayoutEdgeInput[], aside: Set<string>, flows: Set<string>): Fan[] {
  const groups = new Map<string, { hub: string; edges: LayoutEdgeInput[] }>();
  for (const edge of edges) {
    if (edge.source === edge.target || flows.has(edge.id) || aside.has(edge.source) || aside.has(edge.target)) continue;
    for (const [hub, role] of [
      [edge.source, "out"],
      [edge.target, "in"],
    ] as const) {
      const key = `${hub}\u0000${role}\u0000${edge.label ?? ""}`;
      const group = groups.get(key) ?? { hub, edges: [] };
      group.edges.push(edge);
      groups.set(key, group);
    }
  }
  const taken = new Set<string>();
  const fans: Fan[] = [];
  Array.from(groups.values())
    .filter((group) => group.edges.length >= FAN_MIN)
    .sort((a, b) => b.edges.length - a.edges.length || naturalCompare(a.hub, b.hub))
    .forEach((group) => {
      const own = group.edges.filter((edge) => !taken.has(edge.id));
      if (own.length < FAN_MIN) return;
      own.forEach((edge) => taken.add(edge.id));
      fans.push({ id: `fan:${fans.length}`, hub: group.hub, edges: own });
    });
  return fans;
}

/**
 * Draws the fans' relationships around everything already drawn: each fan's
 * lines leave its element together and branch off to their other ends.
 */
function routeFans(
  fans: Fan[],
  edges: LayoutEdgeInput[],
  rects: Map<string, Rect>,
  byId: Map<string, LayoutNodeInput>,
  results: Map<string, LayoutEdgeResult>,
  routes: Map<string, RoutePoint[]>,
  finish: (edge: LayoutEdgeInput, points: RoutePoint[]) => void,
): Map<string, number[]> {
  const preferred = new Map<string, number[]>();
  const inFan = new Set(fans.flatMap((fan) => fan.edges.map((edge) => edge.id)));
  const drawn: RouterSegment[] = [];
  const ends: Array<{ id: string; point: RoutePoint }> = [];
  const endpoints = new Map(edges.map((edge) => [edge.id, edge]));
  routes.forEach((points, id) => {
    if (inFan.has(id)) return;
    for (let i = 1; i < points.length; i += 1) drawn.push({ a: points[i - 1], b: points[i] });
    const edge = endpoints.get(id);
    if (!edge) return;
    ends.push({ id: edge.source, point: points[0] }, { id: edge.target, point: points[points.length - 1] });
  });
  const elements = new Map<string, RouterRect>();
  rects.forEach((rect, id) => {
    if (byId.has(id)) elements.set(id, rect);
  });
  const router = new OrthogonalRouter(elements, drawn, ends);
  for (const fan of fans) {
    const hub = rects.get(fan.hub);
    if (!hub) continue;
    const centre = (id: string) => {
      const rect = rects.get(id)!;
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    };
    const from = centre(fan.hub);
    const others = fan.edges
      .filter((edge) => rects.has(edge.source) && rects.has(edge.target))
      .map((edge) => ({ edge, at: centre(edge.source === fan.hub ? edge.target : edge.source) }));
    if (others.length === 0) continue;
    // First the line to the middle of the other ends: the trunk heads there.
    // Then the farthest first: they lay the branches the nearer ones join.
    const middle = {
      x: others.reduce((sum, other) => sum + other.at.x, 0) / others.length,
      y: others.reduce((sum, other) => sum + other.at.y, 0) / others.length,
    };
    const distance = (a: RoutePoint, b: RoutePoint) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
    const first = others.reduce((best, other) => (distance(other.at, middle) < distance(best.at, middle) ? other : best));
    const order = [first, ...others.filter((other) => other !== first).sort((a, b) => distance(b.at, from) - distance(a.at, from))];
    const routed: Array<{ edge: LayoutEdgeInput; points: RoutePoint[] }> = [];
    for (const { edge } of order) {
      const outgoing = edge.source === fan.hub;
      const points = router.route(fan.id, fan.hub, outgoing ? edge.target : edge.source);
      if (!points || points.length > 64) continue;
      results.delete(edge.id);
      routes.delete(edge.id);
      finish(edge, outgoing ? points : [...points].reverse());
      if (results.has(edge.id)) routed.push({ edge, points });
    }
    // The label, the same on every line of the bus, is shown once: on the
    // trunk, the segment of the first line that most lines of the bus share.
    if (routed.length < 2 || !routed[0].edge.label || routed[0].edge !== first.edge) continue;
    const [lead, ...rest] = routed;
    const onSegment = (a: RoutePoint, b: RoutePoint, points: RoutePoint[]) => {
      for (let i = 1; i < points.length; i += 1) {
        const [c, d] = [points[i - 1], points[i]];
        if (Math.abs(a.x - b.x) < 0.5 && Math.abs(c.x - d.x) < 0.5 && Math.abs(a.x - c.x) < 0.5) {
          if (Math.min(c.y, d.y) < Math.max(a.y, b.y) - 1 && Math.max(c.y, d.y) > Math.min(a.y, b.y) + 1) return true;
        } else if (Math.abs(a.y - b.y) < 0.5 && Math.abs(c.y - d.y) < 0.5 && Math.abs(a.y - c.y) < 0.5) {
          if (Math.min(c.x, d.x) < Math.max(a.x, b.x) - 1 && Math.max(c.x, d.x) > Math.min(a.x, b.x) + 1) return true;
        }
      }
      return false;
    };
    let most = 0;
    const shares: number[] = [];
    for (let i = 1; i < lead.points.length; i += 1) {
      const count = rest.filter((other) => onSegment(lead.points[i - 1], lead.points[i], other.points)).length;
      shares.push(count);
      most = Math.max(most, count);
    }
    if (most === 0) continue;
    // In the line's own direction (it was routed from the hub).
    const outgoing = lead.edge.source === fan.hub;
    const indexes = shares.flatMap((count, k) => (count === most ? [outgoing ? k + 1 : lead.points.length - 1 - k] : []));
    preferred.set(lead.edge.id, indexes);
    for (const other of rest) {
      const result = results.get(other.edge.id);
      if (result && other.edge.label === lead.edge.label) result.route.labelShared = true;
    }
  }
  return preferred;
}

/** How far a relationship from an element to itself reaches out of the element, and the next one further. */
const LOOP_REACH = 28;
const LOOP_STEP = 14;

/**
 * The room a relationship from an element to itself needs beside the
 * element: top to bottom, the loops go on the right with their labels to the
 * right of them; left to right, below with the labels below them.
 */
function loopRoom(loops: LayoutEdgeInput[], direction: LayoutDirection) {
  const widest = Math.max(0, ...loops.map((loop) => (loop.label ? labelWidth(loop.label) : 0)));
  const reach = LOOP_REACH + (loops.length - 1) * LOOP_STEP;
  return direction === "DOWN"
    ? { right: reach + (widest > 0 ? widest + 10 : 8), bottom: 0 }
    : { right: 0, bottom: reach + (widest > 0 ? loops.length * (LABEL_HEIGHT + 4) + 10 : 8) };
}

/** The loops of one element, drawn beside it (see loopRoom). */
function loopRoutes(rect: Rect, loops: LayoutEdgeInput[], direction: LayoutDirection) {
  return loops.map((loop, index) => {
    const reach = LOOP_REACH + index * LOOP_STEP;
    const spread = 0.12 * index;
    const width = loop.label ? labelWidth(loop.label) : 0;
    if (direction === "DOWN") {
      const [y1, y2] = [rect.y + rect.height * (0.3 - spread), rect.y + rect.height * (0.7 + spread)];
      const x = rect.x + rect.width + reach;
      const outer = rect.x + rect.width + LOOP_REACH + (loops.length - 1) * LOOP_STEP;
      return {
        loop,
        points: [{ x: rect.x + rect.width, y: y1 }, { x, y: y1 }, { x, y: y2 }, { x: rect.x + rect.width, y: y2 }],
        label: loop.label
          ? { x: outer + 6 + width / 2, y: rect.y + rect.height / 2 + (index - (loops.length - 1) / 2) * (LABEL_HEIGHT + 4) }
          : undefined,
      };
    }
    const [x1, x2] = [rect.x + rect.width * (0.3 - spread), rect.x + rect.width * (0.7 + spread)];
    const y = rect.y + rect.height + reach;
    const outer = rect.y + rect.height + LOOP_REACH + (loops.length - 1) * LOOP_STEP;
    return {
      loop,
      points: [{ x: x1, y: rect.y + rect.height }, { x: x1, y }, { x: x2, y }, { x: x2, y: rect.y + rect.height }],
      label: loop.label ? { x: rect.x + rect.width / 2, y: outer + 6 + LABEL_HEIGHT / 2 + index * (LABEL_HEIGHT + 4) } : undefined,
    };
  });
}

const elk = new ELK();

/**
 * ELK's answers within one Magic layout, by the graph asked about. ELK is
 * deterministic, and some tries hand it the same graph again (the fans drawn
 * as buses change only what happens after ELK): those reuse the answer.
 */
type ElkAnswers = Map<string, Promise<ElkNode>>;

function layoutWithElk(graph: ElkNode, answers: ElkAnswers): Promise<ElkNode> {
  const key = JSON.stringify(graph);
  let answer = answers.get(key);
  if (!answer) {
    answer = elk.layout(graph);
    answers.set(key, answer);
  }
  return answer;
}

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
  /** Relationships drawn as buses, after everything else. */
  fans: Fan[] = [],
  /** Leave the fans' lines out of placing the elements (but one per fan): the rest of the diagram decides. */
  detach = false,
  /** ELK's earlier answers in this Magic layout. */
  elkAnswers: ElkAnswers = new Map(),
) {
  const gridOf = new Map<string, Grid>();
  grids.forEach((grid) => grid.members.forEach((member) => gridOf.set(member.id, grid)));
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const stackOf = new Map(stacks.map((stack) => [stack.parent.id, stack]));
  /** Relationships from an element to itself, drawn as loops beside it in room kept for them. */
  const loopsOf = new Map<string, LayoutEdgeInput[]>();
  for (const edge of edges) {
    if (edge.source !== edge.target || !byId.has(edge.source) || gridOf.has(edge.source)) continue;
    loopsOf.set(edge.source, [...(loopsOf.get(edge.source) ?? []), edge]);
  }
  const leafOf = new Map<string, Stack>();
  stacks.forEach((stack) => stack.leaves.forEach((leaf) => leafOf.set(leaf.id, stack)));

  // One line stands for all relationships between a hub and a grid; those
  // inside a grid or a stack are drawn afterwards.
  const elkEdges: ElkExtendedEdge[] = [];
  const elkLabels: string[] = [];
  /** Per element: how many labelled relationships end at it. */
  const labelledAt = new Map<string, number>();
  const trunks = new Map<string, string>();
  /** Per stack parent: the lines that arrive at it and leave it (as ELK sees their direction). */
  const arriving = new Map<string, string[]>();
  const leaving = new Map<string, string[]>();
  /** Per ELK line: the elements it runs from and to, as ELK sees them. */
  const elkEdgeEnds = new Map<string, [string, string]>();
  const addElkEdge = (id: string, from: string, to: string) => {
    elkEdgeEnds.set(id, [from, to]);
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
  // In a flow, the flow decides where the steps go: of a fan, only one line takes part in placing them.
  const detached = new Set(detach ? fans.flatMap((fan) => fan.edges.slice(1).map((edge) => edge.id)) : []);
  for (const edge of edges) {
    if (!byId.has(edge.source) || !byId.has(edge.target)) continue;
    if (leafOf.has(edge.source) || leafOf.has(edge.target)) continue;
    if (detached.has(edge.id) || loopsOf.has(edge.source) && edge.source === edge.target) continue;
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
    if (edge.label) {
      elkLabels.push(edge.label);
      for (const end of [edge.source, edge.target]) labelledAt.set(end, (labelledAt.get(end) ?? 0) + 1);
    }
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
      const room = loopsOf.has(node.id) ? loopRoom(loopsOf.get(node.id)!, direction) : { right: 0, bottom: 0 };
      children.push({ id: node.id, width: node.width + room.right, height: node.height + room.bottom });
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
    // Each flow (the steps one flow links, such as one batch's) is a lane, and
    // the lanes keep one order across the layers: lane after lane, each other
    // element with the lane it has most relationships to.
    const lane = new Map(children.map((child) => [child.id, child.id]));
    const head = (id: string): string => (lane.get(id) === id ? id : head(lane.get(id)!));
    for (const edge of edges) {
      if (!flows.has(edge.id)) continue;
      const [a, b] = [boxOf(edge.source), boxOf(edge.target)];
      if (lane.has(a) && lane.has(b) && head(a) !== head(b)) lane.set(head(a), head(b));
    }
    const members = new Map<string, string[]>();
    children.forEach((child) => members.set(head(child.id), [...(members.get(head(child.id)) ?? []), child.id]));
    const labelOf = (id: string) => byId.get(id)?.label ?? id;
    const lanes = Array.from(members.entries())
      .filter(([, ids]) => ids.length > 1 && ids.some((id) => onFlow.has(root(id))))
      .map(([key, ids]) => ({ key, first: ids.map(labelOf).sort(naturalCompare)[0] }))
      .sort((a, b) => naturalCompare(a.first, b.first));
    // One flow alone keeps the order the elements came in.
    const laneIndex = new Map(lanes.length > 1 ? lanes.map((item, index) => [item.key, index]) : []);
    const rank = new Map<string, number>();
    children.forEach((child) => {
      const own = laneIndex.get(head(child.id));
      if (own !== undefined) return rank.set(child.id, own);
      const votes = new Map<number, number>();
      for (const edge of edges) {
        const [a, b] = [boxOf(edge.source), boxOf(edge.target)];
        const other = a === child.id ? b : b === child.id ? a : undefined;
        const index = other === undefined ? undefined : laneIndex.get(head(other));
        if (index !== undefined) votes.set(index, (votes.get(index) ?? 0) + 1);
      }
      const best = Array.from(votes.entries()).sort((x, y) => y[1] - x[1] || x[0] - y[0])[0];
      rank.set(child.id, best ? best[0] + 0.5 : lanes.length);
    });
    const position = new Map(children.map((child, index) => [child.id, index]));
    children.sort(
      (a, b) =>
        Number(onFlow.has(root(b.id))) - Number(onFlow.has(root(a.id))) ||
        rank.get(a.id)! - rank.get(b.id)! ||
        position.get(a.id)! - position.get(b.id)!,
    );
  }

  // ELK is not given the labels (it cannot cut a long diagram into pieces when
  // it has to place them), so the layers get room for them here.
  const widestLabel = Math.max(0, ...elkLabels.map(labelWidth));
  const layerGap = direction === "RIGHT" ? Math.max(90, Math.min(widestLabel, 170) + 48) : 96;
  // The labels sit on the ends of the lines, between an element and the lines
  // running across between two layers: room for them there. Left to right, a
  // label's width; top to bottom, labels of lines side by side are put at
  // different heights, so each one gets a row.
  const crowd = Math.min(4, Math.max(0, ...Array.from(labelledAt.values())));
  const endRoom =
    widestLabel === 0
      ? 28
      : direction === "RIGHT"
        ? Math.min(widestLabel, 170) + 16
        : Math.max(28, Math.ceil(crowd / 2) * (LABEL_HEIGHT + 4) + 12);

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
      "elk.layered.spacing.edgeNodeBetweenLayers": String(endRoom),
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
  const laidOut = await layoutWithElk(graph, elkAnswers);

  const positions = new Map<string, RoutePoint>();
  const rects = new Map<string, Rect>();
  for (const child of laidOut.children ?? []) {
    rects.set(child.id, { x: child.x ?? 0, y: child.y ?? 0, width: child.width ?? 0, height: child.height ?? 0 });
  }
  const boxes = new Map<string, Rect>();
  loopsOf.forEach((_, id) => {
    const box = rects.get(id);
    const node = byId.get(id)!;
    if (!box || stackOf.has(id)) return;
    boxes.set(id, box);
    rects.set(id, { x: box.x, y: box.y, width: node.width, height: node.height });
  });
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
    // An element with loops was a larger box for ELK: lines end on the element, clear of the loops.
    const original = elkEdgeEnds.get(edge.id);
    if (original) {
      for (const [end, id] of [
        [0, original[0]],
        [points.length - 1, original[1]],
      ] as const) {
        const box = boxes.get(id);
        const rect = rects.get(id);
        if (!box || !rect) continue;
        const neighbour = end === 0 ? 1 : points.length - 2;
        const point = points[end];
        const along = Math.abs(point.y - points[neighbour].y) < 0.5 ? "x" : "y";
        if (along === "y") {
          // Arrives at the top or bottom.
          const x = Math.min(Math.max(point.x, rect.x + 12), rect.x + rect.width - 12);
          points[end] = { x, y: Math.abs(point.y - box.y) < Math.abs(point.y - box.y - box.height) ? rect.y : rect.y + rect.height };
          points[neighbour] = { ...points[neighbour], x };
        } else {
          const y = Math.min(Math.max(point.y, rect.y + 12), rect.y + rect.height - 12);
          points[end] = { x: Math.abs(point.x - box.x) < Math.abs(point.x - box.x - box.width) ? rect.x : rect.x + rect.width, y };
          points[neighbour] = { ...points[neighbour], y };
        }
      }
    }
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

  loopsOf.forEach((loops, id) => {
    const rect = rects.get(id);
    if (!rect) return;
    for (const { loop, points, label } of loopRoutes(rect, loops, direction)) finish(loop, points, label);
  });

  const preferred = fans.length > 0 ? routeFans(fans, edges, rects, byId, results, routes, finish) : new Map<string, number[]>();
  const fanOf = new Map(fans.flatMap((fan) => fan.edges.map((edge) => [edge.id, fan.id] as [string, string])));

  placeLabels(
    edges,
    results,
    Array.from(rects.entries()).filter(([id]) => byId.has(id)).map(([, rect]) => rect),
    fanOf,
    preferred,
  );

  const busOf = new Map<string, string>();
  for (const fan of fans) for (const edge of fan.edges) busOf.set(edge.id, fan.id);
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
  const quality = score(routes, endpoints, busOf, { x: 0, y: 0, width: right, height: bottom }, new Set(fans.map((fan) => fan.id)));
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
  const inGrid = new Set(grids.flatMap((grid) => grid.members.map((member) => member.id)));
  const stacks = findStacks(nodes, usable, inGrid, flows);
  const aside = new Set([...inGrid, ...stacks.flatMap((stack) => stack.leaves.map((leaf) => leaf.id))]);
  const fans = findFans(usable, aside, flows);
  // A flow runs left to right, as time does in the timeline; the
  // other relationships follow the same direction.
  const directions: LayoutDirection[] = options.direction ? [options.direction] : flow ? ["RIGHT"] : ["DOWN", "RIGHT"];
  // Every combination is tried and the best picture kept; large diagrams get fewer tries.
  const large = nodes.length > 400;
  let best: Awaited<ReturnType<typeof layoutOnce>> | undefined;
  let bestSetup: { direction: LayoutDirection; wrap: boolean; stacked: boolean } | undefined;
  const elkAnswers: ElkAnswers = new Map();
  const run = async (direction: LayoutDirection, wrap: boolean, stacked: boolean, withFans: Fan[], detach: boolean) => {
    let candidate = await layoutOnce(nodes, usable, grids, direction, wrap, stacked ? stacks : [], undefined, flows, withFans, detach, elkAnswers);
    if (stacked) candidate = await layoutOnce(nodes, usable, grids, direction, wrap, stacks, candidate.portCoords, flows, withFans, detach, elkAnswers);
    return candidate;
  };
  for (const direction of directions) {
    // A long flow is not cut into rows when it is large: its lanes already make it fit, and it saves time.
    for (const wrap of large || (flow && usable.length > 100) ? [false] : [false, true]) {
      for (const stacked of stacks.length > 0 ? [true, false] : [false]) {
        const candidate = await run(direction, wrap, stacked, [], false);
        if (!best || candidate.quality.value < best.quality.value) {
          best = candidate;
          bestSetup = { direction, wrap, stacked };
        }
      }
    }
  }
  // The best picture again with the fans drawn as buses; in a flow, also with
  // the fans left out of placing the steps. Kept where that reads better.
  if (fans.length > 0 && bestSetup) {
    for (const detach of flow ? [false, true] : [false]) {
      const candidate = await run(bestSetup.direction, bestSetup.wrap, bestSetup.stacked, fans, detach);
      if (candidate.quality.value < best!.quality.value) best = candidate;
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
      route: {
        points: edge.route.points.map(move),
        ...(edge.route.label ? { label: move(edge.route.label) } : {}),
        ...(edge.route.labelShared ? { labelShared: true } : {}),
      },
    }),
  );
  return { direction: result.direction, positions, edges: moved, grids: grids.map((grid) => grid.members.length), flow };
}
