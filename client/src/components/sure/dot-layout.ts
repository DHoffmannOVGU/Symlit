/** Where the dots of 100 equally likely cases stand: stacked in columns along an axis. No drawing here. */

export interface DotPlace {
  x: number;
  y: number;
}
export interface DotFrame {
  from: number;
  to: number;
  width: number;
  height: number;
  /** The radius that lets the tallest column fit. */
  radius: number;
  /** A column starts here, so that no column stands on both sides of the limit. */
  edge: number;
}

const GAP = 1.5;

export const xOf = (frame: Pick<DotFrame, "from" | "to" | "width">, value: number) => ((value - frame.from) / (frame.to - frame.from)) * frame.width;

const columnOf = (frame: DotFrame, value: number, limit?: { at: number; holds: (value: number) => boolean }) => {
  const size = 2 * frame.radius + GAP;
  const column = Math.floor((xOf(frame, value) - frame.edge) / size);
  if (!limit) return column;
  // A case exactly at the limit stands on the side it counts for.
  if (value !== limit.at) return value > limit.at ? Math.max(0, column) : Math.min(-1, column);
  return limit.holds(value) === limit.holds(limit.at + Math.abs(limit.at || 1)) ? 0 : -1;
};

function columnsOf(frame: DotFrame, cases: readonly number[], limit?: { at: number; holds: (value: number) => boolean }) {
  const columns = new Map<number, number>();
  return cases.map((value) => {
    const column = columnOf(frame, value, limit);
    const row = columns.get(column) ?? 0;
    columns.set(column, row + 1);
    return { column, row };
  });
}

/** The axis and the dot size for these cases; `also`: values the axis has to reach (the limit, the value as entered). */
export function frameFor(cases: readonly number[], width: number, height: number, also: number[], limit?: { at: number; holds: (value: number) => boolean }): DotFrame {
  const low = Math.min(cases[0], ...also);
  const high = Math.max(cases[cases.length - 1], ...also);
  const pad = (high - low || Math.abs(high) || 1) * 0.06;
  const [from, to] = [low - pad, high + pad];
  let frame: DotFrame = { from, to, width, height, radius: 2, edge: 0 };
  for (let radius = 11; radius >= 2; radius -= 0.5) {
    frame = { ...frame, radius, edge: limit ? xOf(frame, limit.at) : 0 };
    const tallest = Math.max(...columnsOf(frame, cases, limit).map((place) => place.row + 1));
    if (tallest * (2 * radius + GAP) <= height) break;
  }
  return frame;
}

/** One place per case, in the order of the cases. A column taller than the frame is pressed together. */
export function placeDots(frame: DotFrame, cases: readonly number[], limit?: { at: number; holds: (value: number) => boolean }): DotPlace[] {
  const size = 2 * frame.radius + GAP;
  const places = columnsOf(frame, cases, limit);
  const tallest = Math.max(...places.map((place) => place.row + 1));
  const rise = Math.min(size, frame.height / tallest);
  return places.map(({ column, row }) => ({ x: frame.edge + (column + 0.5) * size, y: frame.height - frame.radius - row * rise }));
}

/** Round values for the axis, about `count` of them. */
export function ticksFor(from: number, to: number, count: number): number[] {
  const rough = (to - from) / Math.max(1, count);
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((factor) => factor * power).find((candidate) => candidate >= rough) ?? rough;
  const ticks: number[] = [];
  for (let index = Math.ceil(from / step); index * step <= to; index++) ticks.push(Number((index * step).toPrecision(12)));
  return ticks;
}
