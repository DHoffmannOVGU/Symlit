/**
 * Where the frames of balance spaces lie and where their labels stand, so that
 * a space around another is seen as one (#607): its frame lies outside the
 * other's, and labels that would cover each other are stacked.
 */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** How far a frame lies from its elements. */
const PADDING = 26;
/** How much further one lies that is around another. */
const NESTED = 12;

/** Each space's distance from its elements, by the elements it shows: more for each space inside it. */
export function framePaddings(shown: ReadonlyArray<ReadonlySet<string>>): number[] {
  const depths = new Map<number, number>();
  // Of two spaces around the same elements, the later one counts as the outer.
  const isInside = (inner: number, outer: number) =>
    inner !== outer &&
    (shown[inner].size < shown[outer].size || (shown[inner].size === shown[outer].size && inner < outer)) &&
    Array.from(shown[inner]).every((id) => shown[outer].has(id));
  const depthOf = (space: number): number => {
    const known = depths.get(space);
    if (known !== undefined) return known;
    const inside = shown.flatMap((_, other) => (isInside(other, space) ? [depthOf(other) + 1] : []));
    const depth = Math.max(0, ...inside);
    depths.set(space, depth);
    return depth;
  };
  return shown.map((_, space) => PADDING + NESTED * depthOf(space));
}

/**
 * How far up each label moves from its place, so that none covers another:
 * the lowest stay, and one that would lie on them goes above.
 */
export function labelLifts(labels: readonly Box[], gap: number): number[] {
  const lifts = labels.map(() => 0);
  const placed: Box[] = [];
  const lowestFirst = labels.map((_, index) => index).sort((a, b) => labels[b].y + labels[b].height - (labels[a].y + labels[a].height) || a - b);
  for (const index of lowestFirst) {
    const label = { ...labels[index] };
    const covered = () =>
      placed.find(
        (other) =>
          label.x < other.x + other.width && other.x < label.x + label.width && label.y < other.y + other.height && other.y < label.y + label.height,
      );
    // Each step goes above one of those placed, never down again: it ends after them all at the latest.
    for (let other = covered(); other; other = covered()) label.y = other.y - gap - label.height;
    lifts[index] = labels[index].y - label.y;
    placed.push(label);
  }
  return lifts;
}
