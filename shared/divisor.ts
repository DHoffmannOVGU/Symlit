/**
 * `divisor([votes] of "contests", 630, "sainte-lague")` (#395): the number
 * that values are divided by so that their rounded quotients add up to a
 * total. Seats, or whole units of a budget, are then `round([votes] / [divisor])`
 * (Sainte-Laguë, half and more round up) or `floor([votes] / [divisor])` (D'Hondt).
 */
export const DIVISOR_METHODS = ["sainte-lague", "dhondt"] as const;
export type DivisorMethod = (typeof DIVISOR_METHODS)[number];

/** The method a text names, however it is accented and punctuated: "Sainte-Laguë", "D'Hondt". */
export function divisorMethod(text: string): DivisorMethod | null {
  const letters = (name: string) => name.normalize("NFD").replace(/[^a-z]/gi, "").toLowerCase();
  return DIVISOR_METHODS.find((method) => letters(method) === letters(text)) ?? null;
}

/** No divisor gives the total: the total is not a whole number, a value is below 0, or values tie. */
export class NoDivisorError extends Error {}

/** Two values this close (relative) are the same but for the noise of the calculation. */
const SAME = 1e-12;
/** Above this, whole numbers are no longer counted one by one exactly. */
const LARGEST_TOTAL = 1e15;

/** A divisor above `low` and below `high` with as few digits as fit, near their middle. */
function shortestBetween(low: number, high: number): number {
  const middle = low + (high - low) / 2;
  for (let exponent = Math.ceil(Math.log10(high)); exponent >= -300; exponent -= 1) {
    // Written as a decimal, so that 0.3 is 0.3 and not 3 * 0.1.
    const candidate = Number(`${Math.round(middle / 10 ** exponent)}e${exponent}`);
    if (candidate > low && candidate < high) return candidate;
  }
  return middle;
}

/**
 * The divisor of `items` for `total`. Any number between two bounds is one;
 * this is a short one near their middle, as election officers publish it.
 * The values must not all be 0. Throws a NoDivisorError when there is none.
 */
export function findDivisor(items: Array<{ name: string; value: number }>, total: number, method: DivisorMethod): number {
  const whole = Math.round(total);
  if (Math.abs(total - whole) > 1e-9 || whole < 0) {
    throw new NoDivisorError(`divisor shares out a whole number, and ${total} is not one.`);
  }
  if (whole > LARGEST_TOTAL) throw new NoDivisorError(`divisor shares out at most ${LARGEST_TOTAL}, and ${total} is more.`);
  const negative = items.find((item) => item.value < 0);
  if (negative) throw new NoDivisorError(`divisor takes values from 0 up, and ${negative.name || "an element"} has ${negative.value}.`);

  // An item has `count` when its value is at least (count - lead) divisors.
  const lead = method === "sainte-lague" ? 0.5 : 0;
  // Of the largest value, so that the sum of very large ones stays a number.
  const largest = items.reduce((most, item) => Math.max(most, item.value), 0);
  const sum = items.reduce((all, item) => all + item.value / largest, 0);
  const counts = items.map((item) => Math.floor((item.value / largest / sum) * whole + lead));
  /** The divisor from which an item has one more, and up to which it keeps its last one. */
  const next = (index: number) => items[index].value / (counts[index] + 1 - lead);
  const last = (index: number) => (counts[index] > 0 ? items[index].value / (counts[index] - lead) : Infinity);
  const indexes = items.map((_, index) => index);
  const highestNext = () => indexes.reduce((best, index) => (next(index) > next(best) ? index : best));
  const lowestLast = () => indexes.reduce((best, index) => (last(index) < last(best) ? index : best));
  // The average quotients are at most one per item off, so this takes at most as many steps.
  let given = counts.reduce((all, count) => all + count, 0);
  for (; given < whole; given += 1) counts[highestNext()] += 1;
  for (; given > whole; given -= 1) counts[lowestLast()] -= 1;

  const low = next(highestNext());
  const high = last(lowestLast());
  if (high - low <= SAME * low) {
    const tied = indexes.filter((index) => [next(index), last(index)].some((bound) => Math.abs(bound - low) <= SAME * low));
    const names = tied.slice(0, 5).map((index) => items[index].name || "an element");
    throw new NoDivisorError(
      `No divisor makes the rounded values add up to ${whole}: ${names.join(", ")}${tied.length > 5 ? ` and ${tied.length - 5} more` : ""} tie for the last one.`,
    );
  }
  // Nothing to share out: any divisor large enough leaves every item with 0.
  return shortestBetween(low, high === Infinity ? low * 2 : high);
}
