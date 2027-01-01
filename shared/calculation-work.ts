import type { Expr } from "./expression";

/*
 * What calculating a model may cost. An aggregate inside another is calculated
 * on each element the outer one reaches, so what a formula costs is a product
 * of what the model holds, and grows with every level. The server calculates
 * for everybody in one thread and the editor in its tab: a calculation is
 * counted while it runs and given up when it goes on for too long.
 */

/** How much one calculator may do, in steps of about a microsecond. The largest models built so far take well under a tenth of it. */
export const CALCULATION_LIMIT = 5_000_000;

/** The calculation goes on for too long: it is given up, and what is not calculated yet stays empty. */
export class TooMuchWorkError extends Error {
  constructor() {
    super("The model takes too much calculation: formulas inside formulas, or over very many elements. Give the elements in between a formula of their own, and take that.");
    this.name = "TooMuchWorkError";
  }
}

/** Counts what a calculation does. Every loop over related elements spends before each round, so that nothing goes on once it is used up. */
export class Work {
  private left: number;
  constructor(readonly limit = CALCULATION_LIMIT) {
    this.left = limit;
  }

  /** Throws a TooMuchWorkError when more than the limit was done. */
  spend(steps = 1): void {
    this.left -= steps;
    if (!(this.left >= 0)) throw new TooMuchWorkError();
  }

  /** Whether more than the limit was done: every further step throws, so a loop can end here. */
  get usedUp() {
    return !(this.left >= 0);
  }

  get spent() {
    return this.limit - this.left;
  }
}

const weights = new WeakMap<Expr, number>();

/** How many parts an expression has, which is what calculating it once costs without what it takes from related elements. */
export function weightOf(node: Expr): number {
  let weight = weights.get(node);
  if (weight === undefined) {
    const count = (part: unknown): number => {
      if (Array.isArray(part)) return part.reduce((sum: number, item) => sum + count(item), 0);
      if (!part || typeof part !== "object") return 0;
      // What a reference holds besides its name (the levels above in a row) is no part of the expression.
      if ((part as Expr).kind === "reference") return 1;
      return Object.values(part).reduce((sum: number, item) => sum + count(item), 1);
    };
    weight = count(node);
    weights.set(node, weight);
  }
  return weight;
}

/** Calculates something, or gives `otherwise` when that takes too much. */
export function unlessTooMuch<T>(calculate: () => T, otherwise: T): T {
  try {
    return calculate();
  } catch (error) {
    if (error instanceof TooMuchWorkError) return otherwise;
    throw error;
  }
}
