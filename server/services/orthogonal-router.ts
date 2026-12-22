/*
 * Routes relationships one by one around the elements of a laid-out diagram,
 * in horizontal and vertical segments, for Magic layout (magic-layout.ts).
 *
 * The lines run on a grid made of the lines along the elements' borders (a
 * little apart from them), the lines through their middles and the points
 * where lines may attach. Each line is the cheapest path on that grid: every
 * pixel costs, every corner and every crossing with another line costs more,
 * and running on top of another line costs so much that it only happens when
 * there is no other way.
 *
 * Lines of one group (one element's relationships of one kind, such as a
 * brewery that operates fourteen vessels) share their way for free: the first
 * line leaves the element and each next one may branch off any line of the
 * group already drawn, so the group becomes a bus (a trunk with branches)
 * instead of a fan of separate lines.
 */
import { simplifyRoute, type RoutePoint, type RouteSide } from "@shared/edge-route";

export type RouterRect = { x: number; y: number; width: number; height: number };

/** A line that is already drawn and that new lines should neither cover nor cross needlessly. */
export interface RouterSegment {
  a: RoutePoint;
  b: RoutePoint;
}

/** How far lines keep from the elements. */
const MARGIN = 16;
/** Where possible, a line runs straight into its end for this long, which leaves room for its label. */
const LEAD = 48;
/** Most lines that run side by side in a channel between two elements. */
const TRACKS = 6;
const BEND = 30;
/** Crossing another line at a right angle reads clearly: cheaper than a detour round the picture. */
const CROSS = 15;
/** Running on another line: only when nothing else is possible. */
const COVER = 4000;
/** A line of the same group is shared at a tenth of the price. */
const SHARED = 0.1;
/** Lines closer than this to another line running the same way are on top of it. */
const NEAR = 7;
/** Two line ends on one side of an element keep at least this far apart. */
const PORT_GAP = 16;
/** Search limit per line: a diagram where it is reached keeps the line it had. */
const MAX_STEPS = 600_000;

const OFFSETS = [0.5, 0.35, 0.65, 0.2, 0.8, 0.1, 0.9];
const SIDES: RouteSide[] = ["top", "right", "bottom", "left"];
/** Directions: 0 right, 1 down, 2 left, 3 up. */
const DX = [1, 0, -1, 0];
const DY = [0, 1, 0, -1];
const outward: Record<RouteSide, number> = { right: 0, bottom: 1, left: 2, top: 3 };

function uniqueSorted(values: number[]) {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  const out: number[] = [];
  for (const value of sorted) if (out.length === 0 || value - out[out.length - 1] > 0.5) out.push(value);
  return out;
}

/** Index of the first value >= target. */
function lowerBound(values: number[], target: number) {
  let lo = 0;
  let hi = values.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (values[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

class Heap {
  private keys: number[] = [];
  private values: number[] = [];
  get size() {
    return this.keys.length;
  }
  push(key: number, value: number) {
    const keys = this.keys;
    const values = this.values;
    let i = keys.length;
    keys.push(key);
    values.push(value);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (keys[parent] <= key) break;
      keys[i] = keys[parent];
      values[i] = values[parent];
      i = parent;
    }
    keys[i] = key;
    values[i] = value;
  }
  pop(): number {
    const keys = this.keys;
    const values = this.values;
    const top = values[0];
    const lastKey = keys.pop()!;
    const lastValue = values.pop()!;
    if (keys.length > 0) {
      let i = 0;
      const n = keys.length;
      for (;;) {
        let child = 2 * i + 1;
        if (child >= n) break;
        if (child + 1 < n && keys[child + 1] < keys[child]) child += 1;
        if (keys[child] >= lastKey) break;
        keys[i] = keys[child];
        values[i] = values[child];
        i = child;
      }
      keys[i] = lastKey;
      values[i] = lastValue;
    }
    return top;
  }
}

interface Port {
  side: RouteSide;
  /** On the element's border. */
  point: RoutePoint;
  /** Grid point outside the element where the line turns into it. */
  grid: number;
  /** Distance from `grid` to `point`. */
  lead: number;
}

export class OrthogonalRouter {
  private xs: number[];
  private ys: number[];
  private nx: number;
  private ny: number;
  private free: Uint8Array;
  /** Drawn lines per gap between two grid columns (vertical ones) or rows (horizontal ones), for crossings. */
  private verticalInGap: RouterSegment[][];
  private horizontalInGap: RouterSegment[][];
  /** Drawn lines lying on a grid row (horizontal ones) or column (vertical ones), for covering. */
  private horizontalOnRow: RouterSegment[][];
  private verticalOnColumn: RouterSegment[][];
  /** Grid edges and points used by routed groups: group number + 1, or -1 for several groups. */
  private usedH: Int32Array;
  private usedV: Int32Array;
  /**
   * What each grid edge costs for its length and the lines drawn before the
   * router started (see drawnCost). Worked out when a search first gets there
   * and then kept, since neither changes; NaN until then.
   */
  private drawnCostH: Float64Array;
  private drawnCostV: Float64Array;
  private groups = new Map<string, number>();
  /** Per group: the grid points of its lines, and the way from the group's element to each of them. */
  private trees = new Map<number, Map<number, RoutePoint[]>>();
  /** Per element and side: where lines attach already. */
  private ends = new Map<string, Array<{ side: RouteSide; at: number }>>();
  private rects: Map<string, RouterRect>;
  /**
   * The search's bookkeeping per state (grid point and direction), kept from
   * one line to the next instead of allocated and cleared for each: a state
   * counts as unvisited unless `visited` holds the current search's number.
   */
  private search: { cost: Float64Array; previous: Int32Array; visited: Uint32Array; number: number } | undefined;

  constructor(rects: Map<string, RouterRect>, drawn: RouterSegment[], ends: Array<{ id: string; point: RoutePoint }>) {
    this.rects = rects;
    const xs: number[] = [];
    const ys: number[] = [];
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    rects.forEach((rect) => {
      xs.push(rect.x - MARGIN, rect.x + rect.width + MARGIN, rect.x + rect.width / 2, rect.x - LEAD, rect.x + rect.width + LEAD);
      ys.push(rect.y - MARGIN, rect.y + rect.height + MARGIN, rect.y + rect.height / 2, rect.y - LEAD, rect.y + rect.height + LEAD);
      for (const t of OFFSETS) {
        xs.push(rect.x + rect.width * t);
        ys.push(rect.y + rect.height * t);
      }
      minX = Math.min(minX, rect.x);
      minY = Math.min(minY, rect.y);
      maxX = Math.max(maxX, rect.x + rect.width);
      maxY = Math.max(maxY, rect.y + rect.height);
    });
    for (const segment of drawn) {
      minX = Math.min(minX, segment.a.x, segment.b.x);
      maxX = Math.max(maxX, segment.a.x, segment.b.x);
      minY = Math.min(minY, segment.a.y, segment.b.y);
      maxY = Math.max(maxY, segment.a.y, segment.b.y);
    }
    xs.push(minX - 3 * MARGIN, maxX + 3 * MARGIN);
    ys.push(minY - 3 * MARGIN, maxY + 3 * MARGIN);
    // Channels between elements: tracks across them, so lines can run side by side.
    const withMiddles = (values: number[]) => {
      const sorted = uniqueSorted(values);
      const middles: number[] = [];
      for (let i = 1; i < sorted.length; i += 1) {
        const gap = sorted[i] - sorted[i - 1];
        const count = Math.min(TRACKS, Math.floor(gap / (2 * NEAR)) - 1);
        for (let k = 1; k <= count; k += 1) middles.push(sorted[i - 1] + (gap * k) / (count + 1));
      }
      return uniqueSorted([...sorted, ...middles]);
    };
    this.xs = withMiddles(xs);
    this.ys = withMiddles(ys);
    this.nx = this.xs.length;
    this.ny = this.ys.length;
    const nx = this.nx;
    const ny = this.ny;
    this.free = new Uint8Array(nx * ny).fill(1);
    rects.forEach((rect) => {
      const x0 = lowerBound(this.xs, rect.x - MARGIN + 0.5);
      const x1 = lowerBound(this.xs, rect.x + rect.width + MARGIN - 0.5);
      const y0 = lowerBound(this.ys, rect.y - MARGIN + 0.5);
      const y1 = lowerBound(this.ys, rect.y + rect.height + MARGIN - 0.5);
      for (let i = x0; i < x1; i += 1) for (let j = y0; j < y1; j += 1) this.free[j * nx + i] = 0;
    });
    this.verticalInGap = Array.from({ length: nx }, () => []);
    this.horizontalInGap = Array.from({ length: ny }, () => []);
    this.horizontalOnRow = Array.from({ length: ny }, () => []);
    this.verticalOnColumn = Array.from({ length: nx }, () => []);
    for (const segment of drawn) this.addDrawn(segment);
    this.usedH = new Int32Array(nx * ny);
    this.usedV = new Int32Array(nx * ny);
    this.drawnCostH = new Float64Array(nx * ny).fill(NaN);
    this.drawnCostV = new Float64Array(nx * ny).fill(NaN);
    for (const end of ends) this.addEnd(end.id, end.point);
  }

  private addDrawn(segment: RouterSegment) {
    const horizontal = Math.abs(segment.a.y - segment.b.y) < 0.5;
    const [values, inGap, onLine] = horizontal
      ? [this.ys, this.horizontalInGap, this.horizontalOnRow]
      : [this.xs, this.verticalInGap, this.verticalOnColumn];
    const at = horizontal ? segment.a.y : segment.a.x;
    // Crossings: the gap the line lies in (both gaps when it lies on a grid line).
    const index = lowerBound(values, at);
    if (index < values.length && Math.abs(values[index] - at) < 0.5) {
      if (index > 0) inGap[index - 1].push(segment);
      inGap[index].push(segment);
    } else if (index > 0) inGap[index - 1].push(segment);
    // Covering: grid lines within NEAR of the line.
    for (let k = lowerBound(values, at - NEAR); k < values.length && values[k] <= at + NEAR; k += 1) onLine[k].push(segment);
  }

  private addEnd(id: string, point: RoutePoint) {
    const rect = this.rects.get(id);
    if (!rect) return;
    const side = sideOfPoint(point, rect);
    const at = side === "top" || side === "bottom" ? point.x : point.y;
    this.ends.set(id, [...(this.ends.get(id) ?? []), { side, at }]);
  }

  private index(x: number, y: number) {
    const i = lowerBound(this.xs, x - 0.5);
    const j = lowerBound(this.ys, y - 0.5);
    if (i >= this.nx || j >= this.ny || Math.abs(this.xs[i] - x) > 0.5 || Math.abs(this.ys[j] - y) > 0.5) return -1;
    return j * this.nx + i;
  }

  private point(index: number): RoutePoint {
    return { x: this.xs[index % this.nx], y: this.ys[Math.floor(index / this.nx)] };
  }

  /** Free places for a line end on each side of an element, best first. */
  private ports(id: string, lead = MARGIN): Port[] {
    const rect = this.rects.get(id)!;
    const taken = this.ends.get(id) ?? [];
    const ports: Port[] = [];
    for (const side of SIDES) {
      const horizontal = side === "top" || side === "bottom";
      let found = 0;
      for (const t of OFFSETS) {
        if (found >= 3) break;
        const at = horizontal ? rect.x + rect.width * t : rect.y + rect.height * t;
        if (taken.some((end) => end.side === side && Math.abs(end.at - at) < PORT_GAP)) continue;
        const point = horizontal
          ? { x: at, y: side === "top" ? rect.y : rect.y + rect.height }
          : { x: side === "left" ? rect.x : rect.x + rect.width, y: at };
        const d = outward[side];
        const near = this.index(point.x + DX[d] * MARGIN, point.y + DY[d] * MARGIN);
        if (near < 0 || !this.free[near]) continue;
        const far = lead > MARGIN ? this.index(point.x + DX[d] * lead, point.y + DY[d] * lead) : -1;
        if (far >= 0 && this.free[far]) ports.push({ side, point, grid: far, lead });
        else ports.push({ side, point, grid: near, lead: MARGIN });
        found += 1;
      }
    }
    return ports;
  }

  /**
   * What the grid edge from (i, j) to the next column (`horizontal`) or row
   * costs whoever runs along it: its length, and crossing or covering the
   * lines drawn before the router started.
   */
  private drawnCost(i: number, j: number, horizontal: boolean) {
    const kept = horizontal ? this.drawnCostH : this.drawnCostV;
    const edge = j * this.nx + i;
    let cost = kept[edge];
    if (!Number.isNaN(cost)) return cost;
    if (horizontal) {
      const y = this.ys[j];
      const [x1, x2] = [this.xs[i], this.xs[i + 1]];
      cost = x2 - x1;
      for (const segment of this.verticalInGap[i]) {
        if (y > Math.min(segment.a.y, segment.b.y) + 0.5 && y < Math.max(segment.a.y, segment.b.y) - 0.5) cost += CROSS;
      }
      for (const segment of this.horizontalOnRow[j]) {
        if (Math.min(segment.a.x, segment.b.x) < x2 - 0.5 && Math.max(segment.a.x, segment.b.x) > x1 + 0.5) cost += COVER;
      }
    } else {
      const x = this.xs[i];
      const [y1, y2] = [this.ys[j], this.ys[j + 1]];
      cost = y2 - y1;
      for (const segment of this.horizontalInGap[j]) {
        if (x > Math.min(segment.a.x, segment.b.x) + 0.5 && x < Math.max(segment.a.x, segment.b.x) - 0.5) cost += CROSS;
      }
      for (const segment of this.verticalOnColumn[i]) {
        if (Math.min(segment.a.y, segment.b.y) < y2 - 0.5 && Math.max(segment.a.y, segment.b.y) > y1 + 0.5) cost += COVER;
      }
    }
    kept[edge] = cost;
    return cost;
  }

  /** What a step from grid point (i, j) one grid line on to (toI, toJ) costs a line of `group`. */
  private stepCost(i: number, j: number, toI: number, toJ: number, group: number) {
    const nx = this.nx;
    const own = group + 1;
    const horizontal = j === toJ;
    const [edgeI, edgeJ] = [Math.min(i, toI), Math.min(j, toJ)];
    const used = (horizontal ? this.usedH : this.usedV)[edgeJ * nx + edgeI];
    if (used === own) return (horizontal ? this.xs[edgeI + 1] - this.xs[edgeI] : this.ys[edgeJ + 1] - this.ys[edgeJ]) * SHARED;
    let cost = this.drawnCost(edgeI, edgeJ, horizontal);
    if (used !== 0) cost += COVER;
    // Lines of other groups running across the point this step ends at.
    const to = toJ * nx + toI;
    const across = horizontal ? this.usedV : this.usedH;
    const before = horizontal ? (toJ > 0 ? across[to - nx] : 0) : toI > 0 ? across[to - 1] : 0;
    const after = across[to];
    if (before !== 0 && before !== own) cost += CROSS / 2;
    if (after !== 0 && after !== own) cost += CROSS / 2;
    return cost;
  }

  /**
   * Routes a line from element `from` to element `to`. Lines with the same
   * `group` share their way out of `from`. Returns the points from `from` to
   * `to`, or null when no way was found.
   */
  route(group: string, from: string, to: string): RoutePoint[] | null {
    if (!this.rects.has(from) || !this.rects.has(to) || from === to) return null;
    if (!this.groups.has(group)) this.groups.set(group, this.groups.size);
    const groupNumber = this.groups.get(group)!;
    const tree = this.trees.get(groupNumber) ?? new Map<number, RoutePoint[]>();
    const nx = this.nx;
    const size = nx * this.ny;
    const targets = this.ports(to, LEAD);
    if (targets.length === 0) return null;
    const target = this.rects.get(to)!;
    const goalOf = new Map<number, Port[]>();
    for (const port of targets) goalOf.set(port.grid, [...(goalOf.get(port.grid) ?? []), port]);
    const heuristic = (index: number) => {
      const x = this.xs[index % nx];
      const y = this.ys[Math.floor(index / nx)];
      const dx = x < target.x - MARGIN ? target.x - MARGIN - x : x > target.x + target.width + MARGIN ? x - target.x - target.width - MARGIN : 0;
      const dy = y < target.y - MARGIN ? target.y - MARGIN - y : y > target.y + target.height + MARGIN ? y - target.y - target.height - MARGIN : 0;
      return dx + dy;
    };
    this.search ??= {
      cost: new Float64Array(size * 4),
      previous: new Int32Array(size * 4),
      visited: new Uint32Array(size * 4),
      number: 0,
    };
    const { cost, previous, visited } = this.search;
    const searchNumber = (this.search.number += 1);
    const costOf = (state: number) => (visited[state] === searchNumber ? cost[state] : Infinity);
    const visit = (state: number, g: number, before: number) => {
      visited[state] = searchNumber;
      cost[state] = g;
      previous[state] = before;
    };
    const heap = new Heap();
    /** Where a search started: a port of `from` (with its point on the border) or a point of the group's lines. */
    const startPort = new Map<number, Port>();
    if (tree.size > 0) {
      tree.forEach((_, index) => {
        for (let dir = 0; dir < 4; dir += 1) {
          const state = index * 4 + dir;
          visit(state, 0, -1);
          heap.push(heuristic(index), state);
        }
      });
    } else {
      for (const port of this.ports(from)) {
        const state = port.grid * 4 + outward[port.side];
        if (costOf(state) <= MARGIN) continue;
        visit(state, MARGIN, -1);
        startPort.set(state, port);
        heap.push(MARGIN + heuristic(port.grid), state);
      }
    }
    let best: { state: number; port: Port; total: number } | undefined;
    let steps = 0;
    while (heap.size > 0) {
      const state = heap.pop();
      const index = state >> 2;
      const dir = state & 3;
      const g = cost[state];
      if (best && g + heuristic(index) >= best.total) break;
      if ((steps += 1) > MAX_STEPS) return null;
      const goals = goalOf.get(index);
      if (goals) {
        for (const port of goals) {
          const inward = (outward[port.side] + 2) % 4;
          if (dir === outward[port.side]) continue;
          const total = g + port.lead + (dir === inward ? 0 : BEND);
          if (!best || total < best.total) best = { state, port, total };
        }
      }
      const i = index % nx;
      const j = Math.floor(index / nx);
      for (let next = 0; next < 4; next += 1) {
        if (next === (dir + 2) % 4) continue;
        const ni = i + DX[next];
        const nj = j + DY[next];
        if (ni < 0 || nj < 0 || ni >= nx || nj >= this.ny) continue;
        const to = nj * nx + ni;
        if (!this.free[to]) continue;
        const nextState = to * 4 + next;
        const g2 = g + this.stepCost(i, j, ni, nj, groupNumber) + (next === dir ? 0 : BEND);
        if (g2 < costOf(nextState)) {
          visit(nextState, g2, state);
          heap.push(g2 + heuristic(to), nextState);
        }
      }
    }
    if (!best) return null;
    // Back from the target to where the search started.
    const states: number[] = [];
    for (let state = best.state; state !== -1; state = previous[state]) states.push(state);
    states.reverse();
    const grid = states.map((state) => state >> 2);
    const first = states[0];
    const head = startPort.has(first) ? [startPort.get(first)!.point] : (tree.get(grid[0]) ?? []);
    const points = simplifyRoute([...head, ...grid.map((index) => this.point(index)), best.port.point]);
    this.claim(groupNumber, tree, head, grid);
    this.trees.set(groupNumber, tree);
    this.addEnd(to, best.port.point);
    if (startPort.has(first)) this.addEnd(from, startPort.get(first)!.point);
    return points;
  }

  /** Marks a routed line's grid edges and points as the group's own. */
  private claim(group: number, tree: Map<number, RoutePoint[]>, head: RoutePoint[], grid: number[]) {
    const nx = this.nx;
    const mark = (array: Int32Array, edge: number) => {
      array[edge] = array[edge] === 0 || array[edge] === group + 1 ? group + 1 : -1;
    };
    const way: RoutePoint[] = [...head];
    grid.forEach((index, k) => {
      way.push(this.point(index));
      if (!tree.has(index)) tree.set(index, simplifyRoute([...way]));
      if (k === 0) return;
      const before = grid[k - 1];
      if (Math.floor(before / nx) === Math.floor(index / nx)) mark(this.usedH, Math.floor(index / nx) * nx + Math.min(before % nx, index % nx));
      else mark(this.usedV, Math.min(Math.floor(before / nx), Math.floor(index / nx)) * nx + (index % nx));
    });
  }
}

function sideOfPoint(point: RoutePoint, rect: RouterRect): RouteSide {
  const distances: Array<[RouteSide, number]> = [
    ["top", Math.abs(point.y - rect.y)],
    ["bottom", Math.abs(point.y - (rect.y + rect.height))],
    ["left", Math.abs(point.x - rect.x)],
    ["right", Math.abs(point.x - (rect.x + rect.width))],
  ];
  distances.sort((a, b) => a[1] - b[1]);
  return distances[0][0];
}
