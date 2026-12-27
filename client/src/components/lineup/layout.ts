import { dateText, roundStep, type Place } from "@shared/line-up";

/*
 * Where everything is drawn: a pure function from the elements' places on the
 * axes to pixels. Lanes from top to bottom, and in a lane as many rows as it
 * takes for nobody to stand on somebody else.
 */

export interface Scale {
  low: number;
  high: number;
  log: boolean;
  /** In pixels: where `low` and `high` are. */
  start: number;
  end: number;
}
const into = (scale: Scale, value: number) => (scale.log ? Math.log10(value) : value);
export function toPixel(scale: Scale, value: number): number {
  const [low, high, at] = [into(scale, scale.low), into(scale, scale.high), into(scale, value)];
  return scale.start + ((at - low) / (high - low || 1)) * (scale.end - scale.start);
}
export function toValue(scale: Scale, pixel: number): number {
  const [low, high] = [into(scale, scale.low), into(scale, scale.high)];
  const at = low + ((pixel - scale.start) / (scale.end - scale.start || 1)) * (high - low);
  return scale.log ? 10 ** at : at;
}

/** Whether values are so far apart that only a logarithmic axis shows the small ones. */
export function spreadsWide(values: readonly number[]): boolean {
  const low = Math.min(...values);
  return low > 0 && Math.max(...values) / low >= 200;
}

/** A scale with some room at both ends. */
export function scaleFor(values: readonly number[], log: boolean, start: number, end: number): Scale {
  let [low, high] = [Math.min(...values), Math.max(...values)];
  if (log) {
    const room = Math.max((high / low) ** 0.04, 1.05);
    return { low: low / room, high: high * room, log, start, end };
  }
  if (low === high) [low, high] = [low - 1, high + 1];
  const room = (high - low) * 0.04;
  return { low: low - room, high: high + room, log, start, end };
}

export interface Tick {
  at: number;
  text: string;
}

const numberText = (value: number) => (Math.abs(value) >= 1e6 || (value !== 0 && Math.abs(value) < 1e-3) ? value.toExponential(0).replace("e+", "e") : Number(value.toPrecision(6)).toLocaleString("en-US"));

export function ticksOf(scale: Scale, date: boolean): Tick[] {
  const room = Math.max(2, Math.floor(Math.abs(scale.end - scale.start) / 90));
  if (date) return dateTicks(scale, room);
  if (scale.log) {
    const ticks: Tick[] = [];
    const [first, last] = [Math.ceil(Math.log10(scale.low)), Math.floor(Math.log10(scale.high))];
    const every = Math.max(1, Math.ceil((last - first + 1) / room));
    for (let power = first; power <= last; power += every) ticks.push({ at: 10 ** power, text: numberText(10 ** power) });
    return ticks;
  }
  const step = roundStep(scale.high - scale.low, room);
  const ticks: Tick[] = [];
  for (let count = Math.ceil(scale.low / step); count * step <= scale.high; count++) ticks.push({ at: count * step, text: numberText(count * step) });
  return ticks;
}

function dateTicks(scale: Scale, room: number): Tick[] {
  const days = scale.high - scale.low;
  const from = new Date(dateText(scale.low));
  const months = [1, 3, 6, 12, 24, 60, 120, 240, 600].find((every) => days / (every * 30.44) <= room) ?? 1200;
  if (days < 60) {
    const step = Math.max(1, Math.ceil(days / room));
    return Array.from({ length: Math.floor(days / step) }, (_, index) => {
      const at = Math.ceil(scale.low) + index * step;
      return { at, text: dateText(at).slice(5) };
    });
  }
  const ticks: Tick[] = [];
  const first = months >= 12 ? Math.floor(from.getUTCFullYear() / (months / 12)) * months : (from.getUTCFullYear() * 12 + Math.floor(from.getUTCMonth() / months) * months);
  for (let month = first; ; month += months) {
    const at = Date.UTC(Math.floor(month / 12), month % 12, 1) / 86_400_000;
    if (at > scale.high) return ticks;
    if (at >= scale.low) ticks.push({ at, text: month % 12 === 0 ? String(month / 12) : `${Math.floor(month / 12)}-${String((month % 12) + 1).padStart(2, "0")}` });
  }
}

/** "own": it has a value. "lent": it stands between the elements it is related to. "none": neither. */
export type Standing = "own" | "lent" | "none";

export interface Spot {
  x: number;
  y: number;
  /** The end of its bar; the same as `x` without one. For a lent place the bar starts at `x1`. */
  x1: number;
  x2: number;
  r: number;
  standing: Standing;
  label: "right" | "left" | null;
  /** The pile it is part of, instead of standing there by itself. */
  pile?: string;
}
export interface Pile {
  id: string;
  members: string[];
  x: number;
  y: number;
  x1: number;
  x2: number;
  r: number;
  standing: Standing;
  label: Spot["label"];
  type: string;
}
export interface Lane {
  name: string;
  top: number;
  height: number;
}
export interface Arrangement {
  spots: Map<string, Spot>;
  piles: Pile[];
  lanes: Lane[];
  x: Scale | null;
  y: Scale | null;
  /** The column for elements without a value, in pixels. */
  waiting: { from: number; to: number } | null;
}

export interface Standee {
  id: string;
  name: string;
  type: string;
  lane: string;
}

export const LANE_NAMES = 168;
const WAITING = 100;
const TOP = 14;
export const AXIS_HEIGHT = 40;
const LANE_GAP = 10;
const ROW = 25;
/** From this many on, elements at the same place are drawn as a pile. */
const PILE = 7;
export const LABEL_LETTERS = 26;
const labelWidth = (name: string) => Math.min(name.length, LABEL_LETTERS) * 6.3 + 6;

interface Item {
  id: string;
  members: string[];
  type: string;
  x: number;
  x1: number;
  x2: number;
  standing: Standing;
  width: number;
  row: number;
  label: "right" | "left" | null;
}

/** Puts the items into rows so that none overlaps another, and says how many rows it took. */
function pack(items: Item[], labels: boolean, r: number, left: number, right: number): number {
  const ends: number[] = [];
  for (const item of [...items].sort((a, b) => a.x1 - b.x1 || a.x2 - b.x2 || a.id.localeCompare(b.id))) {
    const width = labels ? item.width : 0;
    // The name stands beside the disc, on its bar where that is longer.
    item.label = !labels ? null : item.x + r + width > right && item.x - r - width > left ? "left" : "right";
    const from = Math.min(item.x1 - r, item.x - r - (item.label === "left" ? width : 0));
    const to = Math.max(item.x2 + r, item.x + r + (item.label === "right" ? width : 0)) + 3;
    let row = ends.findIndex((end) => end <= from);
    if (row < 0) row = ends.length;
    ends[row] = to;
    item.row = row;
  }
  return ends.length;
}

export interface ArrangeInput {
  width: number;
  height: number;
  standees: Standee[];
  places: ReadonlyMap<string, Place>;
  x: Scale;
  /** Piles somebody opened. */
  open: ReadonlySet<string>;
}

/** Everybody on the axis, in lanes. */
export function arrangeInLanes({ width, height, standees, places, x, open }: ArrangeInput): Arrangement {
  const right = width - 8;
  const lanes = new Map<string, Item[]>();
  const nowhere: Standee[] = [];
  const placedLanes = new Set(standees.filter(({ id }) => places.has(id)).map(({ lane }) => lane));
  const grouped = new Map<string, Standee[]>();
  for (const standee of standees) {
    if (!placedLanes.has(standee.lane)) {
      nowhere.push(standee);
      continue;
    }
    const place = places.get(standee.id);
    const key = [standee.lane, standee.type, place ? `${place.from}…${place.to}${place.by.length > 0 ? "" : " lent"}` : "none"].join("\t");
    grouped.set(key, [...(grouped.get(key) ?? []), standee]);
  }
  const add = (lane: string, id: string, members: Standee[]) => {
    const place = places.get(members[0].id);
    const standing: Standing = !place ? "none" : place.by.length > 0 ? "own" : "lent";
    const x1 = place ? toPixel(x, place.from) : 0;
    const x2 = place ? toPixel(x, place.to) : 0;
    const name = members.length > 1 ? `${members.length} × ${members[0].type}` : members[0].name;
    const item: Item = { id, members: members.map((member) => member.id), type: members[0].type, x: standing === "lent" ? (x1 + x2) / 2 : x1, x1, x2, standing, width: labelWidth(name), row: 0, label: null };
    lanes.set(lane, [...(lanes.get(lane) ?? []), item]);
  };
  grouped.forEach((members, key) => {
    const [lane] = key.split("\t");
    if (members.length >= PILE && !open.has(key)) add(lane, key, members);
    else members.forEach((member) => add(lane, member.id, [member]));
  });

  const meanOf = (items: Item[]) => {
    const own = items.filter(({ standing }) => standing === "own");
    const placed = own.length > 0 ? own : items.filter(({ standing }) => standing === "lent");
    return placed.reduce((sum, item) => sum + item.x1, 0) / placed.length;
  };
  const order = Array.from(lanes).sort((a, b) => meanOf(a[1]) - meanOf(b[1]) || a[0].localeCompare(b[0]));
  if (nowhere.length > 0) {
    const byType = new Map<string, Standee[]>();
    nowhere.forEach((standee) => byType.set(standee.type, [...(byType.get(standee.type) ?? []), standee]));
    const before = lanes.size;
    byType.forEach((members, type) => add("\tnowhere", members.length > 1 ? `nowhere\t${type}` : members[0].id, members));
    if (lanes.size > before) order.push(["\tnowhere", lanes.get("\tnowhere")!]);
  }

  // Names as long as there is room for them; then the fullest lanes lose theirs, and in the end the rows get lower.
  const free = height - TOP - AXIS_HEIGHT - order.length * LANE_GAP;
  const waitingRows = (items: Item[]) => Math.ceil(items.filter(({ standing }) => standing === "none").length / 4);
  const measured = order.map(([name, items]) => {
    const placed = items.filter(({ standing }) => standing !== "none");
    return { name, items, placed, labels: true, rows: name === "\tnowhere" ? 1 : Math.max(1, pack(placed, true, 10, x.start, right), waitingRows(items)) };
  });
  const rows = () => measured.reduce((sum, lane) => sum + lane.rows, 0);
  while (rows() * ROW > free) {
    const fullest = measured.filter(({ labels, placed }) => labels && placed.length > 0).sort((a, b) => b.rows - a.rows)[0];
    if (!fullest) break;
    fullest.labels = false;
    fullest.rows = Math.max(1, pack(fullest.placed, false, 10, x.start, right), waitingRows(fullest.items));
  }
  const row = Math.max(5, Math.min(ROW + 7, free / Math.max(1, rows())));
  const r = Math.min(10, row * 0.42);

  const spots = new Map<string, Spot>();
  const piles: Pile[] = [];
  const drawn: Lane[] = [];
  let top = TOP;
  for (const { name, items, rows: many } of measured) {
    let queue = 0;
    for (const item of items) {
      const nowhereLane = name === "\tnowhere";
      const spot = item.standing === "none";
      const px = !spot ? item.x : nowhereLane ? LANE_NAMES + 16 + queue * 34 : LANE_NAMES + 14 + (queue % 4) * 22;
      const y = top + row * ((spot && !nowhereLane ? Math.floor(queue / 4) : spot ? 0 : item.row) + 0.5);
      if (spot) queue++;
      const at = { x: px, y, x1: spot ? px : item.x1, x2: spot ? px : item.x2, r, standing: item.standing };
      const piled = item.members.length > 1;
      if (piled) piles.push({ id: item.id, members: item.members, type: item.type, ...at, label: item.standing === "none" ? null : (item.label ?? "right"), r: Math.max(r, 9) });
      for (const id of item.members) spots.set(id, { ...at, label: piled ? null : item.label, ...(piled ? { pile: item.id } : {}) });
    }
    drawn.push({ name, top, height: many * row });
    top += many * row + LANE_GAP;
  }
  return { spots, piles, lanes: drawn, x, y: null, waiting: someoneWaits(standees, places) ? { from: LANE_NAMES, to: LANE_NAMES + WAITING } : null };
}

/** Whether a lane on the axis holds somebody who has no place on it. */
export function someoneWaits(standees: readonly Standee[], places: ReadonlyMap<string, Place>): boolean {
  const placed = new Set(standees.filter(({ id }) => places.has(id)).map(({ lane }) => lane));
  return standees.some(({ id, lane }) => placed.has(lane) && !places.has(id));
}

/** Where the axis starts: behind the lanes' names, and the elements without a value. */
export const axisStart = (someWait: boolean) => LANE_NAMES + (someWait ? WAITING : 0) + 14;

/** Two axes: a value from left to right and one from bottom to top. Who lacks one of them waits below. */
export function arrangeOnTwo(input: Omit<ArrangeInput, "open"> & { y: Scale; heights: ReadonlyMap<string, Place> }): Arrangement {
  const { width, height, standees, places, heights, x, y } = input;
  const spots = new Map<string, Spot>();
  const taken: Array<{ x1: number; x2: number; y: number }> = [];
  const waiting: Standee[] = [];
  const both = standees.filter(({ id }) => (places.get(id)?.by.length ?? 0) > 0 && (heights.get(id)?.by.length ?? 0) > 0);
  const inBoth = new Set(both.map(({ id }) => id));
  standees.forEach((standee) => !inBoth.has(standee.id) && waiting.push(standee));
  const at = both.map((standee) => ({ ...standee, px: toPixel(x, places.get(standee.id)!.from), py: toPixel(y, heights.get(standee.id)!.from) }));
  for (const { px, py } of at) taken.push({ x1: px - 10, x2: px + 10, y: py });
  for (const { id, name, px, py } of at) {
    const wide = labelWidth(name);
    const clear = (x1: number, x2: number) => x1 > LANE_NAMES && x2 < width && taken.every((other) => Math.abs(other.y - py) > 13 || other.x2 <= x1 || other.x1 >= x2);
    const label = clear(px + 10.5, px + 10 + wide) ? "right" : clear(px - 10 - wide, px - 10.5) ? "left" : null;
    if (label) taken.push(label === "right" ? { x1: px + 10, x2: px + 10 + wide, y: py } : { x1: px - 10 - wide, x2: px - 10, y: py });
    spots.set(id, { x: px, y: py, x1: px, x2: px, r: 9, standing: "own", label });
  }
  const top = height - AXIS_HEIGHT + 4;
  const piles: Pile[] = [];
  const byType = new Map<string, Standee[]>();
  waiting.forEach((standee) => byType.set(standee.type, [...(byType.get(standee.type) ?? []), standee]));
  Array.from(byType.values()).forEach((members, index) => {
    const spot = { x: LANE_NAMES + 16 + index * 34, y: top + 58, x1: 0, x2: 0, r: 9, standing: "none" as const };
    spot.x1 = spot.x2 = spot.x;
    const id = `waiting\t${members[0].type}`;
    if (members.length > 1) piles.push({ ...spot, label: null, id, members: members.map((member) => member.id), type: members[0].type });
    members.forEach((member) => spots.set(member.id, { ...spot, label: null, ...(members.length > 1 ? { pile: id } : {}) }));
  });
  return { spots, piles, lanes: waiting.length > 0 ? [{ name: "\tnowhere", top: top + 42, height: 32 }] : [], x, y, waiting: null };
}
/** What `arrangeOnTwo` keeps free below its axis for who waits. */
export const WAITING_BELOW = 84;

export interface DrawnAt {
  viewId: number;
  x: number;
  y: number;
}
export interface Sheet {
  id: number;
  name: string;
  left: number;
  top: number;
  width: number;
  height: number;
}

/** As drawn: all diagrams beside each other, every element where it stands in its own. */
export function arrangeAsDrawn(width: number, height: number, views: ReadonlyArray<{ id: number; name: string }>, looks: Readonly<Record<string, DrawnAt>>): { spots: Map<string, Spot>; sheets: Sheet[] } {
  const members = new Map<number, Array<[string, DrawnAt]>>();
  for (const entry of Object.entries(looks)) members.set(entry[1].viewId, [...(members.get(entry[1].viewId) ?? []), entry]);
  const shown = views.filter(({ id }) => members.has(id));
  const spots = new Map<string, Spot>();
  if (shown.length === 0) return { spots, sheets: [] };
  // As many columns as make the diagrams about as wide as high things on a wide page.
  const columns = Math.max(1, Math.round(Math.sqrt((shown.length * width) / (height * 1.5))));
  const lines = Math.ceil(shown.length / columns);
  const gap = 12;
  const [wide, high] = [(width - gap * (columns + 1)) / columns, (height - gap * (lines + 1)) / lines];
  const r = Math.max(5, Math.min(10, high / 22));
  const sheets = shown.map(({ id, name }, index): Sheet => {
    const [left, top] = [gap + (index % columns) * (wide + gap), gap + Math.floor(index / columns) * (high + gap)];
    const here = members.get(id)!;
    const xs = here.map(([, { x }]) => x);
    const ys = here.map(([, { y }]) => y);
    const [x0, y0] = [Math.min(...xs), Math.min(...ys)];
    const [spanX, spanY] = [Math.max(...xs) - x0 || 1, Math.max(...ys) - y0 || 1];
    const [roomX, roomY] = [wide - 48, high - 62];
    const scale = Math.min(roomX / spanX, roomY / spanY, 0.6);
    for (const [elementId, { x, y }] of here) {
      const px = left + 24 + (roomX - spanX * scale) / 2 + (x - x0) * scale;
      const py = top + 40 + (roomY - spanY * scale) / 2 + (y - y0) * scale;
      spots.set(elementId, { x: px, y: py, x1: px, x2: px, r, standing: "own", label: null });
    }
    return { id, name, left, top, width: wide, height: high };
  });
  return { spots, sheets };
}
