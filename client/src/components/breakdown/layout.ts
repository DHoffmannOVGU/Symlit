import type { BreakdownPart } from "@shared/value-breakdown";

/*
 * Experiment: where a calculated number comes from. The picture's geometry:
 * the number on the left as a bar, its parts in columns to the right, each a
 * bar as high as what it adds, joined to what it is part of by a band of the
 * same width.
 */

export interface PlacedPart {
  part: BreakdownPart;
  depth: number;
  /** The first-level part it belongs to (its colour); -1 for the number itself. */
  branch: number;
  parentId: string | null;
  x: number;
  y: number;
  height: number;
  /** The room it has for its label: down to the next bar of its column. */
  room: number;
  /** Parts further down that the picture leaves out. */
  cut: boolean;
}

export interface PlacedBand {
  id: string;
  from: string;
  to: string;
  branch: number;
  negative: boolean;
  x0: number;
  x1: number;
  /** Top at the parent's bar and at the part's bar, and the band's width. */
  y0: number;
  y1: number;
  width: number;
}

export interface BreakdownLayout {
  parts: PlacedPart[];
  bands: PlacedBand[];
  columns: number;
  columnWidth: number;
  /** Pixels per unit of the number. */
  scale: number;
}

export const BAR_WIDTH = 12;
const MOST_GAP = 7;
const MIN_BAR = 2;

/** The part with everything deeper than `levels` formulas left out. */
export function cutBelow(part: BreakdownPart, levels: number): { part: BreakdownPart; cut: Set<string> } {
  const cut = new Set<string>();
  const walk = (current: BreakdownPart, depth: number): BreakdownPart => {
    if (depth >= levels && current.parts.length > 0) {
      cut.add(current.id);
      return { ...current, parts: [] };
    }
    return { ...current, parts: current.parts.map((child) => walk(child, depth + 1)) };
  };
  return { part: walk(part, 0), cut };
}

export function layoutBreakdown(root: BreakdownPart, width: number, height: number, cut: ReadonlySet<string> = new Set()): BreakdownLayout {
  const depthOf = (part: BreakdownPart): number => (part.parts.length === 0 ? 0 : 1 + Math.max(...part.parts.map(depthOf)));
  const columns = depthOf(root) + 1;
  // The last column needs room for its labels.
  const labelRoom = Math.min(220, width / (columns + 0.5));
  const columnWidth = columns > 1 ? (width - BAR_WIDTH - labelRoom) / (columns - 1) : 0;

  // Gaps take at most a quarter of the height, however many parts there are.
  const ends = (part: BreakdownPart): number => (part.parts.length === 0 ? 1 : part.parts.reduce((total, child) => total + ends(child), 0));
  const GAP = Math.min(MOST_GAP, (height * 0.25) / Math.max(1, ends(root) - 1));
  const bar = (part: BreakdownPart, scale: number) =>
    Math.max(Math.min(MIN_BAR, GAP * 2), Math.max(Math.abs(part.value), part.parts.reduce((total, child) => total + Math.abs(child.value), 0)) * scale);
  const block = (part: BreakdownPart, scale: number): number => {
    if (part.parts.length === 0) return bar(part, scale);
    const below = part.parts.reduce((total, child) => total + block(child, scale), 0) + GAP * (part.parts.length - 1);
    return Math.max(bar(part, scale), below);
  };

  // The largest scale at which everything fits the height.
  let low = 0;
  let high = height / Math.max(Math.abs(root.value), 1e-12);
  for (let round = 0; round < 40; round += 1) {
    const middle = (low + high) / 2;
    if (block(root, middle) <= height) low = middle;
    else high = middle;
  }
  const scale = low;

  const parts: PlacedPart[] = [];
  const bands: PlacedBand[] = [];
  const place = (part: BreakdownPart, depth: number, top: number, branch: number, parentId: string | null): PlacedPart => {
    const own = block(part, scale);
    const height_ = bar(part, scale);
    const placed: PlacedPart = {
      part,
      depth,
      branch,
      parentId,
      x: depth * columnWidth,
      y: top + (own - height_) / 2,
      height: height_,
      room: own,
      cut: cut.has(part.id),
    };
    parts.push(placed);
    const below = part.parts.reduce((total, child) => total + block(child, scale), 0) + GAP * Math.max(0, part.parts.length - 1);
    let childTop = top + (own - below) / 2;
    let offset = 0;
    part.parts.forEach((child, index) => {
      // More first-level parts than colours: one colour for all.
      const childBranch = depth === 0 ? (part.parts.length > 12 ? 0 : index) : branch;
      const childPlaced = place(child, depth + 1, childTop, childBranch, part.id);
      const bandWidth = Math.max(1, Math.abs(child.value) * scale);
      bands.push({
        id: `${part.id}>${child.id}`,
        from: part.id,
        to: child.id,
        branch: childBranch,
        negative: child.value < 0 !== root.value < 0,
        x0: placed.x + BAR_WIDTH,
        x1: childPlaced.x,
        y0: placed.y + offset,
        y1: childPlaced.y,
        width: bandWidth,
      });
      offset += bandWidth;
      childTop += block(child, scale) + GAP;
    });
    return placed;
  };
  place(root, 0, (height - block(root, scale)) / 2, -1, null);
  return { parts, bands, columns, columnWidth, scale };
}

/** A band as a filled shape: straight at both bars, an S-curve between. */
export function bandPath(band: PlacedBand): string {
  const middle = (band.x0 + band.x1) / 2;
  const { x0, x1, y0, y1, width } = band;
  return [
    `M${x0},${y0}`,
    `C${middle},${y0} ${middle},${y1} ${x1},${y1}`,
    `L${x1},${y1 + width}`,
    `C${middle},${y1 + width} ${middle},${y0 + width} ${x0},${y0 + width}`,
    "Z",
  ].join(" ");
}

/** A number as a person would write it: no more decimals than its size calls for. */
export function formatAmount(value: number): string {
  const size = Math.abs(value);
  const digits = size >= 1000 ? 0 : size >= 100 ? 1 : size >= 1 ? 2 : 3;
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: digits }).format(value);
}
