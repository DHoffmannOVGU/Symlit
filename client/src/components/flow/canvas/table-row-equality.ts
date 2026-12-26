/**
 * Whether two values hold the same thing, looking `depth` levels into arrays and plain objects
 * and comparing by identity below that. Comparing deeper never gives a wrong "same"; it only
 * finds more of them.
 */
export function sameContent(a: unknown, b: unknown, depth: number): boolean {
  if (Object.is(a, b)) return true;
  if (depth <= 0 || typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keysA = Object.keys(a);
  if (keysA.length !== Object.keys(b).length) return false;
  const recordA = a as Record<string, unknown>;
  const recordB = b as Record<string, unknown>;
  return keysA.every((key) => Object.hasOwn(recordB, key) && sameContent(recordA[key], recordB[key], depth - 1));
}

/**
 * The props comparison for the table's memoised rows. The rows are rebuilt on every edit, so
 * comparing by identity would re-render every row; this compares props → row → its lists
 * (attributes, tags, attribute columns) → their items → what an item says of the list entry it is
 * for (`of`, made anew by unfoldAttributes). Callbacks must be stable.
 */
export function sameTableRowProps<P extends object>(previous: P, next: P): boolean {
  return sameContent(previous, next, 5);
}
