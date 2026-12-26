/** Finds the name that was probably meant by a misspelt one ("did you mean"). */

const keyOf = (name: string) => name.trim().toLowerCase();

/** The number of single-letter edits between two names (for "did you mean"). */
function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let previous = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const kept = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = kept;
    }
  }
  return row[b.length];
}

/** The known name closest to a misspelt one, when it is close enough to be a typo. */
export function closestName(name: string, known: Iterable<string>): string | null {
  const key = keyOf(name);
  let best: { name: string; distance: number } | null = null;
  for (const candidate of Array.from(known)) {
    const distance = editDistance(key, keyOf(candidate));
    if (distance <= Math.max(1, Math.floor(key.length / 4)) && (!best || distance < best.distance)) best = { name: candidate, distance };
  }
  return best?.name ?? null;
}
