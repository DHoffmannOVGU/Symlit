/** Finds the name that was probably meant by a misspelt one ("did you mean"). */
import { unlessTooMuch, Work } from "./calculation-work";

/** Longer ones are no names that were mistyped, and comparing them takes long. */
const LONGEST_NAME = 300;

const keyOf = (name: string) => name.trim().toLowerCase();

/** What looking for names may do altogether, in steps: 500 misspelt names of 10 letters among 1,000 take a third. */
export const LOOKING_FOR_NAMES = 1_000_000;

/** What looking for names took so far for one model: the same `about` (its elements, its calculator) shares one limit. */
const looking = new WeakMap<object, Work>();
export function lookingIn(about: object): Work {
  const work = looking.get(about) ?? new Work(LOOKING_FOR_NAMES);
  looking.set(about, work);
  return work;
}

/** The number of single-letter edits between two names (for "did you mean"), or Infinity when it is more than `most`. */
function editDistance(a: string, b: string, most: number): number {
  if (Math.abs(a.length - b.length) > most) return Infinity;
  const row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let previous = row[0];
    row[0] = i;
    let least = i;
    for (let j = 1; j <= b.length; j += 1) {
      const kept = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = kept;
      least = Math.min(least, row[j]);
    }
    // It never gets less from one letter to the next.
    if (least > most) return Infinity;
  }
  return row[b.length] > most ? Infinity : row[b.length];
}

/**
 * The known name closest to a misspelt one, when it is close enough to be a typo.
 * `work` is shared by a caller that asks for many names; once it is used up there is no suggestion.
 */
export function closestName(name: string, known: Iterable<string>, work = new Work(LOOKING_FOR_NAMES)): string | null {
  const key = keyOf(name);
  if (key.length > LONGEST_NAME) return null;
  const most = Math.max(1, Math.floor(key.length / 4));
  return unlessTooMuch(() => {
    work.spend(); // Before the names are gone through: they are many, too.
    let best: { name: string; distance: number } | null = null;
    for (const candidate of Array.from(known)) {
      const other = keyOf(candidate);
      // Comparing 200 letters takes about a microsecond, a step.
      work.spend(0.1 + (Math.abs(key.length - other.length) > most ? 0 : (key.length * other.length) / 200));
      const distance = editDistance(key, other, best ? best.distance - 1 : most);
      if (distance !== Infinity) best = { name: candidate, distance };
      if (best?.distance === 0) break;
    }
    return best?.name ?? null;
  }, null);
}
