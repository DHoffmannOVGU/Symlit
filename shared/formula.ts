/**
 * What a formula calculates with: its values (numbers, texts in quotes,
 * dates), its functions, the words and symbols its text is made of, and the
 * calculation of a formula's structure. How a formula's text is read into
 * that structure is in shared/expression.ts; where the values of its
 * references come from is given by whoever calculates (the editor, the
 * calculator over a project's elements, the tutorial checks), so that they
 * all calculate the same way.
 */
import type { Expr, ReferenceExpr } from "./expression";
import { parseIsoDate } from "./value-comparison";
import { interpolateInTable, isTableFunction, keysAndColumn, lookupInTable, parseLookupTable, stepInTable, turningPoints } from "./lookup-table";

/**
 * A formula that is written correctly but cannot give a number yet: one of
 * its inputs has no value, or it would divide by zero. Unlike a mistake in
 * the formula, this is a normal state (a type without default values, an
 * element not filled in yet) and must not stop anyone from saving.
 */
export class FormulaPendingError extends Error {
  readonly pending = true;
}

export const isFormulaPending = (error: unknown): error is FormulaPendingError =>
  error instanceof FormulaPendingError;

/**
 * A formula that is written correctly but whose inputs are out of a
 * function's range (#261): asin of 1.144, the square root of a negative
 * number, ln of 0. Unlike a mistake in the formula, it works for other
 * values, so it says which value was out of range rather than "Invalid
 * formula"; unlike a pending value, nothing will fill it in: an input is
 * most likely wrong, so Validate reports it.
 */
export class FormulaOutOfRangeError extends Error {
  readonly outOfRange = true;
  /**
   * Set by the calculator of a model: the attribute whose formula went out
   * of range, and what that formula read ("height = 286 m"). A value that
   * reads it gets the same error, so Validate reports the source once.
   */
  source?: { elementId: string; attributeId: string; inputs: string[] };
  constructor(message: string) {
    super(message);
    this.name = "FormulaOutOfRangeError";
  }
}

export const isFormulaOutOfRange = (error: unknown): error is FormulaOutOfRangeError =>
  error instanceof FormulaOutOfRangeError;

/** Throws FormulaOutOfRangeError: "asin of 1.144: the value must be from -1 to 1." */
const outOfRange = (what: string, value: number, rule: string): never => {
  throw new FormulaOutOfRangeError(`${what} of ${shownNumber(value)}: ${rule}.`);
};

/**
 * Not calculated because a related element has no value for what is taken of
 * it (an input left empty, or missing further up a chain), as opposed to
 * nothing to take (no related element). Still pending, so it does not stop
 * saving, but it does not count as "empty" (see isEmptyValue): a running
 * balance would silently restart after a gap, and a total show 0 (#279).
 */
export class FormulaGapError extends FormulaPendingError {
  readonly gap = true;
}

/**
 * Whether an error means that there is no value to take, which is what
 * `ifempty` falls back on and what `is set` answers no to (#372): an empty
 * input, or no related element. A gap further up a chain is not that.
 */
export const isEmptyValue = (error: unknown): boolean => isFormulaPending(error) && !(error instanceof FormulaGapError);

/**
 * A value that a calculation cannot take: a text added to a number, two
 * dates added, a 31 February. Not a state that passes, so Validate reports it.
 */
export class UnusableValueError extends Error {}

/**
 * A division by zero: every input has a value, but there is no result. Still
 * pending, so it does not stop saving. A rule that divides by zero could not
 * be checked, unlike one that reads an empty value (#456).
 */
export class DivisionByZeroError extends FormulaPendingError {}

/**
 * A date a formula gives (#165): days since 1970-01-01 UTC, as a date reads
 * in a formula, but shown and stored as a date. A date plus or minus a number
 * of days is a date; the difference of two dates is a number of days.
 */
export class FormulaDate {
  constructor(readonly days: number) {}
}

/** What a formula gives: a number, a text in quotes (#168) or a date (#165). */
export type FormulaValue = number | string | FormulaDate;

const MINUTES_PER_DAY = 24 * 60;

/**
 * A formula's value as it is shown and stored: a number without float noise,
 * a text as it is, a date as an ISO date (with the time to the minute when it
 * is not midnight). "" when there is none.
 */
export function formatFormulaValue(value: FormulaValue): string {
  if (typeof value === "string") return value;
  if (value instanceof FormulaDate) {
    if (!Number.isFinite(value.days)) return "";
    const minutes = Math.round(value.days * MINUTES_PER_DAY);
    const date = new Date(minutes * 60_000);
    if (Number.isNaN(date.getTime())) return "";
    const iso = date.toISOString();
    return minutes % MINUTES_PER_DAY === 0 ? iso.slice(0, 10) : iso.slice(0, 16);
  }
  if (!Number.isFinite(value)) return "";
  return shownNumber(value).toString();
}

/**
 * A sum or difference that cancels out is 0: what is left of the operands is
 * the rounding of the calculation (a mass balance of 5.8e-11 kg/h over flows
 * of 100,000), which would otherwise show as a value of its own.
 */
const withoutNoise = (result: number, operand: number) => (Math.abs(result) < 1e-14 * Math.abs(operand) ? 0 : result);

/**
 * A calculated number as it is stored and shown: six decimals, or as many as
 * give six significant digits (#431), so that 1 / 3 reads 0.333333 and a
 * failure rate of 5e-7 is not 0. A value is never shown as a whole number it
 * is not (99.9999999 is not 100), except for the noise of the calculation
 * itself (155.999999995 minutes between two times), beyond ten significant digits.
 */
function shownNumber(value: number): number {
  if (Number.isInteger(value)) return value;
  const rounded = Number(Math.abs(value) < 0.1 ? value.toPrecision(6) : value.toFixed(6));
  if (!Number.isInteger(rounded)) return rounded;
  const exact = Number(value.toPrecision(10));
  return Number.isInteger(exact) ? rounded : exact;
}

const TEXT_RESULT_EXAMPLE = 'as in if([hardness] < 8.4, "soft", "hard")';

/** The error for a text where a calculation needs a number. */
const textInCalculation = (text: string) =>
  new UnusableValueError(`${quoteText(text)} is a text and cannot be calculated with. A text can only be what a formula gives, ${TEXT_RESULT_EXAMPLE}.`);

const DAY_MS = 24 * 60 * 60 * 1000;

/** A date written in quotes (`"2026-12-13"`), as a formula date; null for any other text (#175). */
export function dateText(text: string): FormulaDate | null {
  const time = parseIsoDate(text);
  return time === null ? null : new FormulaDate(time / DAY_MS);
}

/** A date in quotes calculates as a date; other values stay as they are. */
const withDateText = (value: FormulaValue): FormulaValue =>
  typeof value === "string" ? (dateText(value) ?? value) : value;

/** Today, as a date (the calendar day where the formula is calculated). */
function today(): FormulaDate {
  const now = new Date();
  return new FormulaDate(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / DAY_MS);
}

/** A formula value as a number: a date as its days; a text cannot be one. */
export function numberOf(value: FormulaValue): number {
  const dated = withDateText(value);
  if (typeof dated === "string") throw textInCalculation(dated);
  return dated instanceof FormulaDate ? dated.days : dated;
}

const isDate = (value: FormulaValue): value is FormulaDate => value instanceof FormulaDate;

/** The calendar day a date falls on, in UTC as dates are stored. */
const calendarDay = (days: number) => {
  const date = new Date(days * DAY_MS);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
};

/** A date from its year, month and day; a day the month does not have is a mistake. */
function dateOf(year: number, month: number, day: number): number {
  const time = parseIsoDate(`${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`);
  if (time === null) throw new UnusableValueError(`date: there is no day ${day} in month ${month} of year ${year}.`);
  return time / DAY_MS;
}

/**
 * A date so many calendar months later (or earlier), on the same day of the
 * month, or on the month's last day when it is shorter: 31 January and one
 * month is 28 February.
 */
function addMonths(days: number, months: number): number {
  if (!Number.isInteger(months)) throw new UnusableValueError("addmonths: the number of months must be a whole number.");
  const { year, month, day } = calendarDay(days);
  const lastDay = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  return Date.UTC(year, month - 1 + months, Math.min(day, lastDay)) / DAY_MS + (days - Math.floor(days));
}

/** The whole calendar months from one date to another: the most that can be added to the first without passing the second. */
function monthsBetween(from: number, to: number): number {
  if (to < from) return -monthsBetween(to, from);
  const [a, b] = [calendarDay(from), calendarDay(to)];
  const months = (b.year - a.year) * 12 + b.month - a.month;
  return addMonths(from, months) > to ? months - 1 : months;
}

/** Refuses a date where only a number makes sense: a date times two, two dates added. */
function notADate(value: FormulaValue): FormulaValue {
  if (!isDate(value)) return value;
  throw new UnusableValueError(
    "A date can only have days added or taken away, or another date taken from it: [end] - [start] is the days between.",
  );
}

/** Which end of a Number's range `lowest(…)` and `highest(…)` read. */
export type RangeBound = "lowest" | "highest";

/**
 * The functions that also aggregate over related elements. `list` gives the
 * related elements' different values as one text, `only` their one value
 * when they all agree (#182): for texts such as a supplier's country, which
 * the others cannot take. `divisor` is what to divide their values by so that
 * the rounded quotients add up to a total (shared/divisor.ts).
 */
export const AGGREGATE_FUNCTIONS = ["count", "sum", "avg", "min", "max", "list", "only", "divisor", "share"] as const;
export type AggregateFunction = (typeof AGGREGATE_FUNCTIONS)[number];

/**
 * Which related elements: those a relationship of that name leads to
 * (`of "consists of"`), those it comes from (`of incoming "feeds"`), or all
 * related elements (`of all`, `of all outgoing`, `of all incoming`).
 */
export interface RelatedSelector {
  direction: "outgoing" | "incoming" | "both";
  /** The relationship's name; null for any relationship. */
  relationship: string | null;
  /** `along "feeds"` instead of `of "feeds"`: the elements any number of steps away, not only the next ones (#147). */
  along?: true;
  /** Where the relationship's name, quotes included, stands in the formula's text. */
  start?: number;
  end?: number;
}

/** One of the model rules' operators (shared/value-comparison.ts). */
export type ConditionOperator =
  | "exists"
  | "missing"
  | "equals"
  | "not-equals"
  | "contains"
  | "greater-than"
  | "greater-than-or-equal"
  | "less-than"
  | "less-than-or-equal"
  | "is-true"
  | "is-false";

export const ROUTE_OPERATORS = ["less-than", "less-than-or-equal", "greater-than", "greater-than-or-equal", "equals", "not-equals"] as const;
export type RouteOperator = (typeof ROUTE_OPERATORS)[number];

export const RELATED_ONLY_MESSAGE =
  'Values of related elements ("… of …") need an attribute of the type Related Formula; a Derived Formula sees only its own element.';

interface FormulaFunction {
  /** How it is written, for the help: `min(a, b, …)`. */
  signature: string;
  description: string;
  minArgs: number;
  maxArgs: number;
  apply: (args: number[]) => number;
  /** How many of its first values must be dates. */
  dates?: number;
  /** It gives a date. */
  givesDate?: boolean;
}

const ROUNDING_DIGITS_LIMIT = 10;

const wholeNumber = (name: string, value: number) => {
  if (!Number.isInteger(value) || value < 0) throw new UnusableValueError(`${name}: ${numberLiteral(value)} is not a whole number from 0.`);
  return value;
};

function factorial(n: number): number {
  let product = 1;
  for (let factor = 2; factor <= n && Number.isFinite(product); factor += 1) product *= factor;
  return product;
}

/** In how many ways k of n can be chosen. */
function combinations(n: number, k: number): number {
  if (k > n) return 0;
  const fewer = Math.min(k, n - k);
  let ways = 1;
  // Stays whole at every step: ways is comb(n - fewer + step, step).
  for (let step = 1; step <= fewer && Number.isFinite(ways); step += 1) ways = Math.round((ways * (n - fewer + step)) / step);
  return ways;
}

const roundTo = (value: number, digits: number) => {
  if (!Number.isInteger(digits) || digits < 0 || digits > ROUNDING_DIGITS_LIMIT) {
    throw new Error(`round: the number of decimals must be a whole number from 0 to ${ROUNDING_DIGITS_LIMIT}.`);
  }
  // Half away from zero, as people round by hand (Math.round rounds -2.5 to -2).
  // The decimal point is moved in the number's written form, so that 1.005
  // rounds to 1.01 as written, not to 1.00 as 1.005 * 100 = 100.49999… would.
  const magnitude = Math.abs(value);
  const shifted = Number(`${magnitude}e${digits}`);
  const rounded = Number.isFinite(shifted)
    ? Number(`${Math.round(shifted)}e-${digits}`)
    : Math.round(magnitude * 10 ** digits) / 10 ** digits;
  return Math.sign(value) * rounded;
};

/** The functions a formula can use, by their name in lower case. */
export const FORMULA_FUNCTIONS: Record<string, FormulaFunction> = {
  min: {
    signature: "min(a, b, …)",
    description: "the smallest of the values",
    minArgs: 1,
    maxArgs: Infinity,
    apply: (args) => Math.min(...args),
  },
  max: {
    signature: "max(a, b, …)",
    description: "the largest of the values",
    minArgs: 1,
    maxArgs: Infinity,
    apply: (args) => Math.max(...args),
  },
  sum: {
    signature: "sum(a, b, …)",
    description: "the values added up",
    minArgs: 1,
    maxArgs: Infinity,
    apply: (args) => args.reduce((total, value) => total + value, 0),
  },
  avg: {
    signature: "avg(a, b, …)",
    description: "the average of the values",
    minArgs: 1,
    maxArgs: Infinity,
    apply: (args) => args.reduce((total, value) => total + value, 0) / args.length,
  },
  round: {
    signature: "round(x) or round(x, decimals)",
    description: "rounded to a whole number, or to that many decimals",
    minArgs: 1,
    maxArgs: 2,
    apply: ([value, digits = 0]) => roundTo(value, digits),
  },
  floor: {
    signature: "floor(x)",
    description: "rounded down to a whole number",
    minArgs: 1,
    maxArgs: 1,
    apply: ([value]) => Math.floor(value),
  },
  ceil: {
    signature: "ceil(x)",
    description: "rounded up to a whole number",
    minArgs: 1,
    maxArgs: 1,
    apply: ([value]) => Math.ceil(value),
  },
  abs: {
    signature: "abs(x)",
    description: "the value without its sign",
    minArgs: 1,
    maxArgs: 1,
    apply: ([value]) => Math.abs(value),
  },
  sqrt: {
    signature: "sqrt(x)",
    description: "the square root",
    minArgs: 1,
    maxArgs: 1,
    apply: ([value]) => {
      if (value < 0) outOfRange("sqrt", value, "the value must not be negative");
      return Math.sqrt(value);
    },
  },
  ifempty: {
    signature: "ifempty(x, default)",
    description:
      "x, or default when x has nothing to take (an empty input, max over no related elements); not when a related element has no value",
    minArgs: 2,
    maxArgs: 2,
    // Calculated lazily by evaluateFormula: the default only when x has no value.
    apply: ([value]) => value,
  },
  pow: {
    signature: "pow(x, y)",
    description: "x to the power of y, the same as x ^ y",
    minArgs: 2,
    maxArgs: 2,
    apply: ([base, exponent]) => power(base, exponent),
  },
  exp: {
    signature: "exp(x)",
    description: "e to the power of x",
    minArgs: 1,
    maxArgs: 1,
    apply: ([value]) => finite(Math.exp(value), "exp: the result is too large."),
  },
  ln: {
    signature: "ln(x)",
    description: "the natural logarithm (base e)",
    minArgs: 1,
    maxArgs: 1,
    apply: ([value]) => {
      if (value <= 0) outOfRange("ln", value, "the value must be greater than 0");
      return Math.log(value);
    },
  },
  pi: {
    signature: "pi",
    description: "the number π, 3.14159…",
    minArgs: 0,
    maxArgs: 0,
    apply: () => Math.PI,
  },
  sin: {
    signature: "sin(x)",
    description: "the sine of an angle in radians (sin(rad(30)) for degrees)",
    minArgs: 1,
    maxArgs: 1,
    apply: ([value]) => Math.sin(value),
  },
  cos: {
    signature: "cos(x)",
    description: "the cosine of an angle in radians",
    minArgs: 1,
    maxArgs: 1,
    apply: ([value]) => Math.cos(value),
  },
  tan: {
    signature: "tan(x)",
    description: "the tangent of an angle in radians",
    minArgs: 1,
    maxArgs: 1,
    apply: ([value]) => finite(Math.tan(value), "tan: the result is too large."),
  },
  asin: {
    signature: "asin(x)",
    description: "the angle in radians whose sine is x",
    minArgs: 1,
    maxArgs: 1,
    apply: ([value]) => {
      if (value < -1 || value > 1) outOfRange("asin", value, "the value must be from -1 to 1");
      return Math.asin(value);
    },
  },
  acos: {
    signature: "acos(x)",
    description: "the angle in radians whose cosine is x",
    minArgs: 1,
    maxArgs: 1,
    apply: ([value]) => {
      if (value < -1 || value > 1) outOfRange("acos", value, "the value must be from -1 to 1");
      return Math.acos(value);
    },
  },
  atan: {
    signature: "atan(x) or atan(y, x)",
    description: "the angle in radians whose tangent is x; with two values, the angle of the point (x, y)",
    minArgs: 1,
    maxArgs: 2,
    apply: ([first, second]) => (second === undefined ? Math.atan(first) : Math.atan2(first, second)),
  },
  rad: {
    signature: "rad(degrees)",
    description: "an angle in degrees in radians",
    minArgs: 1,
    maxArgs: 1,
    apply: ([value]) => (value * Math.PI) / 180,
  },
  deg: {
    signature: "deg(radians)",
    description: "an angle in radians in degrees",
    minArgs: 1,
    maxArgs: 1,
    apply: ([value]) => (value * 180) / Math.PI,
  },
  today: {
    signature: "today()",
    description: "today's date: today() - [launch date] is an age in days",
    minArgs: 0,
    maxArgs: 0,
    apply: () => today().days,
    givesDate: true,
  },
  year: {
    signature: "year(date)",
    description: "the year of a date: sum([amount] of \"spreads\" where year([date]) = own [fertiliser year])",
    minArgs: 1,
    maxArgs: 1,
    dates: 1,
    apply: ([date]) => calendarDay(date).year,
  },
  month: {
    signature: "month(date)",
    description: "the month of a date, 1 to 12: month([date]) >= 11 or month([date]) = 1 is November to January of any year",
    minArgs: 1,
    maxArgs: 1,
    dates: 1,
    apply: ([date]) => calendarDay(date).month,
  },
  day: {
    signature: "day(date)",
    description: "the day of the month of a date, 1 to 31",
    minArgs: 1,
    maxArgs: 1,
    dates: 1,
    apply: ([date]) => calendarDay(date).day,
  },
  date: {
    signature: "date(year, month, day)",
    description: "a date from its parts: date(year([harvest]) + 1, 1, 1)",
    minArgs: 3,
    maxArgs: 3,
    givesDate: true,
    apply: ([year, month, day]) => dateOf(year, month, day),
  },
  months: {
    signature: "months(from, to)",
    description: "the whole calendar months from one date to another: 12 from 2026-05-12 to 2027-05-12",
    minArgs: 2,
    maxArgs: 2,
    dates: 2,
    apply: ([from, to]) => monthsBetween(from, to),
  },
  addmonths: {
    signature: "addmonths(date, n)",
    description: "the date n calendar months later, on the month's last day when it is shorter",
    minArgs: 2,
    maxArgs: 2,
    dates: 1,
    givesDate: true,
    apply: ([date, count]) => addMonths(date, count),
  },
  factorial: {
    signature: "factorial(n)",
    description: "n!, the product of the whole numbers from 1 to n",
    minArgs: 1,
    maxArgs: 1,
    apply: ([n]) => finite(factorial(wholeNumber("factorial", n)), "factorial: the result is too large."),
  },
  comb: {
    signature: "comb(n, k)",
    description: "in how many ways k of n can be chosen: comb(3, 2) * [p]^2 * (1 - [p]) is exactly 2 of 3 working",
    minArgs: 2,
    maxArgs: 2,
    apply: ([n, k]) => finite(combinations(wholeNumber("comb", n), wholeNumber("comb", k)), "comb: the result is too large."),
  },
  lookup: {
    signature: 'lookup([table], a, b, …) or lookup([table], a, b, …, "column")',
    description:
      "from a Lookup table attribute, the next column's cell of the first row whose cells match a, b, …: a number, a range such as 9..10 or >= 7, a text, or * for any (#222)",
    minArgs: 2,
    maxArgs: Infinity,
    // Calculated by evaluateFormula, which hands it the table's text.
    apply: () => Number.NaN,
  },
  interpolate: {
    signature: "interpolate([table], x) or interpolate([table], x, y)",
    description:
      "from a Lookup table attribute of points (first column) and values (second), the value at x on straight lines between the points, flat beyond the ends; with x and y, over a grid of three columns (#222)",
    minArgs: 2,
    maxArgs: 4,
    // Calculated by evaluateFormula, which hands it the table's text.
    apply: () => Number.NaN,
  },
  step: {
    signature: 'step([table], x) or step([table], x, "column")',
    description:
      "from a Lookup table attribute, the value of the last row whose first cell is not above x: it holds until the next row starts, as in a schedule or a tariff; a column's name in quotes picks one of several values",
    minArgs: 2,
    maxArgs: 3,
    // Calculated by evaluateFormula, which hands it the table's text.
    apply: () => Number.NaN,
  },
  log: {
    signature: "log(x) or log(x, base)",
    description: "the logarithm to base 10, or to the base given",
    minArgs: 1,
    maxArgs: 2,
    apply: ([value, base = 10]) => {
      if (value <= 0) outOfRange("log", value, "the value must be greater than 0");
      if (base <= 0 || base === 1) outOfRange("log base", base, "the base must be greater than 0 and not 1");
      return base === 10 ? Math.log10(value) : Math.log(value) / Math.log(base);
    },
  },
};

const finite = (value: number, message: string) => {
  if (!Number.isFinite(value)) throw new FormulaOutOfRangeError(message);
  return value;
};

/** x ^ y. Zero to a negative power divides by zero, so it is pending, as a division by zero is. */
function power(base: number, exponent: number): number {
  if (base === 0 && exponent < 0) throw new DivisionByZeroError("Cannot divide by zero (0 to a negative power).");
  if (base < 0 && !Number.isInteger(exponent)) {
    throw new FormulaOutOfRangeError(
      `^: ${shownNumber(base)} ^ ${shownNumber(exponent)}: a negative value has no power with a fractional exponent.`,
    );
  }
  return finite(base ** exponent, "^: the result is too large.");
}

type Symbol = "+" | "-" | "*" | "/" | "^" | "(" | ")" | "," | "=" | "!=" | "<" | ">" | "<=" | ">=";
/** A word, number, reference, quoted text or symbol of a formula, with where it stands in the text. */
export type FormulaToken = { start: number; end: number } & (
  | { type: "number"; value: number; raw: string }
  | { type: "reference"; value: string }
  | { type: "string"; value: string }
  | { type: "name"; value: string }
  | { type: "symbol"; value: Symbol }
);
type Token = FormulaToken;

const QUOTES: Record<string, string> = { '"': '"', "\u201c": "\u201d", "\u201e": "\u201c" };

/** Splits a formula into its tokens. Throws an Error that says what is wrong. */
export const tokenizeFormula = (formula: string): Token[] => {
  const tokens: Token[] = [];
  let index = 0;
  while (index < formula.length) {
    const char = formula[index];
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    if (char === "[") {
      const close = formula.indexOf("]", index + 1);
      if (close === -1) throw new Error("Missing closing ] for attribute reference.");
      const name = formula.slice(index + 1, close).trim();
      if (!name) throw new Error("Attribute references cannot be empty.");
      tokens.push({ type: "reference", value: name, start: index, end: close + 1 });
      index = close + 1;
      continue;
    }
    if (char in QUOTES) {
      // Text in quotes: a relationship's name, or a value to compare with. Typographic quotes count too.
      const close = formula.indexOf(QUOTES[char], index + 1);
      if (close === -1) throw new Error("Missing closing quote.");
      tokens.push({ type: "string", value: formula.slice(index + 1, close), start: index, end: close + 1 });
      index = close + 1;
      continue;
    }
    const two = formula.slice(index, index + 2);
    if (two === "!=" || two === "<=" || two === ">=") {
      tokens.push({ type: "symbol", value: two, start: index, end: index + 2 });
      index += 2;
      continue;
    }
    if ("+-*/^(),=<>".includes(char)) {
      tokens.push({ type: "symbol", value: char as Symbol, start: index, end: index + 1 });
      index += 1;
      continue;
    }
    if (/[0-9.]/.test(char)) {
      let end = index + 1;
      while (end < formula.length && /[0-9.]/.test(formula[end])) end += 1;
      const raw = formula.slice(index, end);
      if (!/^\d+(\.\d+)?$|^\.\d+$/.test(raw)) throw new Error(`Invalid number "${raw}".`);
      tokens.push({ type: "number", value: Number(raw), raw, start: index, end });
      index = end;
      continue;
    }
    if (/[A-Za-z_]/.test(char)) {
      let end = index + 1;
      while (end < formula.length && /[A-Za-z0-9_]/.test(formula[end])) end += 1;
      tokens.push({ type: "name", value: formula.slice(index, end), start: index, end });
      index = end;
      continue;
    }
    throw new Error(`Unexpected token "${char}".`);
  }
  return tokens;
};

/** The symbols a condition compares with, and the operator each stands for. */
export const COMPARISON_SYMBOLS: Record<string, ConditionOperator> = {
  "=": "equals",
  "!=": "not-equals",
  "<": "less-than",
  ">": "greater-than",
  "<=": "less-than-or-equal",
  ">=": "greater-than-or-equal",
};

/**
 * Where a formula's values come from while it is calculated: the element it
 * is calculated for and, in a Related Formula, the elements related to it.
 * A part that is left out cannot be calculated there (a Derived Formula has
 * no related elements).
 */
export interface FormulaScope {
  /**
   * The value of `[name]` or `own [name]`. Throws for an attribute that is
   * not there, and a FormulaPendingError for one without a value.
   */
  value(reference: ReferenceExpr): FormulaValue;
  /** The element's name, type or description. */
  field?(node: Extract<Expr, { kind: "field" }>): FormulaValue;
  /** Whether a condition holds (throws a FormulaPendingError when a value it compares is empty). */
  holds?(condition: Expr): boolean;
  /** A value over related elements: an aggregate, or a share of routes. */
  related?(node: Extract<Expr, { kind: "aggregate" | "share" }>): FormulaValue;
  /** The time of a balance space's span, or a value looked at over it (`max([level] over time)`). */
  span?(node: Extract<Expr, { kind: "time" | "span" | "moment" | "when" }>): FormulaValue;
  /** A value looked up in a table whose result turns at `points`: given when it follows the time, whose turns are then met exactly. */
  key?(node: Expr, points: () => number[], jumps: boolean): FormulaValue | undefined;
  /** sum, min, max or avg of one value that is there for each entry of a list: the value for each; null for any other. */
  entries?(node: Extract<Expr, { kind: "call" }>): Expr[] | null;
  /** How many options of a multiselect attribute are chosen: `count([zones])`. */
  chosen?(reference: ReferenceExpr): number;
  /** The lowest or highest value of a Number attribute's range; undefined when it has none, and its value is meant. */
  bound?(reference: ReferenceExpr, which: RangeBound): number | undefined;
}

/**
 * Calculates a formula's structure (as shared/expression.ts reads it) with
 * the values `scope` gives. Only the branch of `if(…)` that is taken is
 * calculated (#148), and `ifempty` only falls back when there is no value to
 * take (isEmptyValue). Dividing by zero is pending, not an error.
 */
export function evaluateFormula(node: Expr, scope: FormulaScope): FormulaValue {
  const evaluate = (current: Expr): FormulaValue => {
    switch (current.kind) {
      case "number":
        return current.value;
      case "text":
        return current.value;
      case "reference":
        return scope.value(current);
      case "field":
        if (!scope.field) throw new Error(`An element's ${current.field} cannot be read here.`);
        return scope.field(current);
      case "negate":
        return -numberOf(notADate(withDateText(evaluate(current.operand))));
      case "binary": {
        const leftValue = withDateText(evaluate(current.left));
        const rightValue = withDateText(evaluate(current.right));
        const left = numberOf(leftValue);
        const right = numberOf(rightValue);
        // A date plus or minus days is a date; two dates' difference is days (#165). Nothing else is meant with a date (#430).
        if (current.operator === "+" && isDate(leftValue) !== isDate(rightValue)) return new FormulaDate(left + right);
        if (current.operator === "-" && isDate(leftValue)) return isDate(rightValue) ? withoutNoise(left - right, left) : new FormulaDate(left - right);
        notADate(leftValue);
        notADate(rightValue);
        if (current.operator === "+") return withoutNoise(left + right, left);
        if (current.operator === "-") return withoutNoise(left - right, left);
        if (current.operator === "*") return left * right;
        if (current.operator === "^") return power(left, right);
        if (right === 0) throw new DivisionByZeroError("Cannot divide by zero.");
        return left / right;
      }
      case "call": {
        if (current.name === "ifempty") {
          // Only a value that is not there falls back (#163); a mistake still shows,
          // and so does a related element without a value (#279).
          try {
            return evaluate(current.args[0]);
          } catch (error) {
            if (!isEmptyValue(error)) throw error;
            return evaluate(current.args[1]);
          }
        }
        // count([zones]), lowest([x]) and highest([x]) read one attribute, not its value.
        const [first] = current.args;
        if (current.name === "count") {
          if (!scope.chosen || first?.kind !== "reference") throw new Error("count([attribute]) cannot be calculated here.");
          return scope.chosen(first);
        }
        if (current.name === "lowest" || current.name === "highest") {
          if (!scope.bound || first?.kind !== "reference") throw new Error(`${current.name}([attribute]) cannot be calculated here.`);
          // A value without a range is its own lowest and highest (#389).
          return scope.bound(first, current.name) ?? scope.value(first);
        }
        if (isTableFunction(current.name)) {
          return applyTableFunction(current.name, first, evaluate(first), (points) =>
            current.args.slice(1).map((key, index) => scope.key?.(key, () => points(index), current.name !== "interpolate") ?? evaluate(key)),
          );
        }
        // sum([flow]), where [flow] has a value for each entry of a list: over the list (#473).
        return applyFunction(current.name, (scope.entries?.(current) ?? current.args).map(evaluate));
      }
      case "if":
        if (!scope.holds) throw new Error("if(…) cannot be calculated here.");
        return scope.holds(current.condition) ? evaluate(current.then) : evaluate(current.otherwise);
      case "aggregate":
      case "share":
        if (!scope.related) throw new Error(RELATED_ONLY_MESSAGE);
        return scope.related(current);
      case "time":
      case "span":
      case "moment":
      case "when":
        if (!scope.span) throw new FormulaPendingError("Time only passes in a balance space with a time span.");
        return scope.span(current);
      case "stock":
        throw new Error("A Stock is followed by its balance space.");
      default:
        // A condition where a value stands: reading the formula refuses it.
        throw new Error("Yes or no cannot be calculated with. To turn a condition into a number, write if(…, 1, 0).");
    }
  };
  return evaluate(node);
}

/**
 * lookup, interpolate and step (#222): the first value is a table's text (a Table
 * attribute, or one taken from a related element with only(…)), the others
 * are what is looked up. A date looked up counts as its days.
 */
function applyTableFunction(
  name: string,
  tableNode: Expr | undefined,
  table: FormulaValue,
  keysAt: (points: (key: number) => number[]) => FormulaValue[],
): FormulaValue {
  // The table by its name: the attribute itself, or the one only(…) takes from a related element.
  const named = tableNode?.kind === "aggregate" ? tableNode.value : tableNode;
  const shown = named?.kind === "reference" ? `[${named.name}]` : "the table";
  if (typeof table !== "string" || dateText(table) !== null) {
    throw new Error(`${name}: ${shown} is not a table. Its first value is a Lookup table attribute, as in ${FORMULA_FUNCTIONS[name].signature}, or only([table] of "relationship") for a related element's.`);
  }
  const parsed = parseLookupTable(table);
  const given = keysAt((key) => turningPoints(parsed, key)).map((value) => {
    const dated = withDateText(value);
    return dated instanceof FormulaDate ? dated.days : dated;
  });
  if (name === "lookup") return lookupInTable(parsed, given, shown);
  const { keys, column } = keysAndColumn(parsed, given);
  const unread = keys.find((key) => typeof key === "string");
  if (unread !== undefined) {
    throw new Error(`${name}: "${unread}" is not a number, nor a column of values of ${shown}. Its columns are ${parsed.columns.join(", ")}.`);
  }
  if (name === "interpolate") return interpolateInTable(parsed, keys.map(numberOf), shown, column);
  if (keys.length !== 1) throw new Error("step takes a table and one value, and may name a column: step([day], time in h, \"price\").");
  return stepInTable(parsed, numberOf(keys[0]), column, shown);
}

/**
 * A function over calculated values. min and max of dates are a date, and so
 * is a date rounded to whole days (round, floor, ceil); otherwise a date
 * counts as its days.
 */
function applyFunction(name: string, given: FormulaValue[]): FormulaValue {
  const fn = Object.hasOwn(FORMULA_FUNCTIONS, name) ? FORMULA_FUNCTIONS[name] : undefined;
  if (!fn) throw new Error(`Unknown function "${name}".`);
  const args = given.map(withDateText);
  const notDate = args.slice(0, fn.dates ?? 0).find((arg) => !isDate(arg));
  if (notDate !== undefined) throw new UnusableValueError(`${name} takes a date, not ${formatFormulaValue(notDate)}: ${fn.signature}.`);
  const value = fn.apply(args.map(numberOf));
  const keepsDate =
    fn.givesDate ||
    ((name === "min" || name === "max") && args.every(isDate)) ||
    ((name === "round" || name === "floor" || name === "ceil") && isDate(args[0]));
  return keepsDate ? new FormulaDate(value) : value;
}

/**
 * What an aggregate gives over the values it took: sum adds them up as
 * numbers (a date as its days); min, max and avg of dates are a date.
 * `values` is not empty for min, max and avg.
 */
export function aggregateValues(fn: Exclude<AggregateFunction, "count" | "divisor" | "share">, values: FormulaValue[]): FormulaValue {
  if (fn === "list" || fn === "only") return listOrOnly(fn, values);
  const numbers = values.map(numberOf);
  if (fn === "sum") return numbers.reduce((total, value) => total + value, 0);
  const value =
    fn === "avg"
      ? numbers.reduce((total, current) => total + current, 0) / numbers.length
      : fn === "min"
        ? Math.min(...numbers)
        : Math.max(...numbers);
  return values.every((current) => current instanceof FormulaDate) ? new FormulaDate(value) : value;
}

/** Related elements disagree on the value `only(…)` takes (#182). */
export class DifferingValuesError extends Error {
  constructor(readonly values: string[]) {
    const shown = values.slice(0, 5).map(quoteText).join(", ") + (values.length > 5 ? ` and ${values.length - 5} more` : "");
    super(`only(…) takes one value, but the related elements have ${shown}. Use list(…) to show them all, or where to keep one.`);
    this.name = "DifferingValuesError";
  }
}

/**
 * list: the different values, as shown, in alphabetical order and
 * comma-separated. only: the one value they all have, or a
 * DifferingValuesError naming the values.
 */
function listOrOnly(fn: "list" | "only", values: FormulaValue[]): FormulaValue {
  const distinct = new Map<string, FormulaValue>();
  for (const value of values) {
    const shown = formatFormulaValue(value);
    if (shown !== "" && !distinct.has(shown)) distinct.set(shown, value);
  }
  const shown = Array.from(distinct.keys()).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  if (fn === "list") return shown.join(", ");
  if (shown.length > 1) throw new DifferingValuesError(shown);
  return distinct.get(shown[0])!;
}

/**
 * A number as a formula writes it: in decimals, never with an exponent,
 * because the formula language reads no exponent (0.0000001, not 1e-7).
 * Otherwise the shortest text that reads back as the same number.
 */
export function numberLiteral(value: number): string {
  const text = String(value);
  const exponential = /^(-?)(\d)(?:\.(\d+))?e([+-]\d+)$/.exec(text);
  if (!exponential) return text;
  const [, sign, lead, rest = "", power] = exponential;
  const exponent = Number(power);
  if (exponent < 0) return `${sign}0.${"0".repeat(-exponent - 1)}${lead}${rest}`;
  return `${sign}${lead}${rest}${"0".repeat(exponent - rest.length)}`;
}

/** A text in quotes, as a formula writes it: typographic quotes when it holds a straight one. */
export const quoteText = (text: string) => (text.includes('"') ? `“${text}”` : `"${text}"`);

const OPERATOR_TEXT: Record<ConditionOperator, string> = {
  exists: "is set",
  missing: "is not set",
  equals: "=",
  "not-equals": "!=",
  contains: "contains",
  "greater-than": ">",
  "greater-than-or-equal": ">=",
  "less-than": "<",
  "less-than-or-equal": "<=",
  "is-true": "is true",
  "is-false": "is false",
};

/** How an operator is written in a condition. */
export const conditionOperatorText = (operator: ConditionOperator) => OPERATOR_TEXT[operator];

/** Whether a comparison's operator needs no value: is set, is not set, is true, is false. */
export const operatorTakesNoValue = (operator: ConditionOperator) =>
  operator === "exists" || operator === "missing" || operator === "is-true" || operator === "is-false";

/** A value to compare with, as written: a number or yes/no bare, anything else in quotes. */
export function printConditionValue(value: string): string {
  const trimmed = value.trim();
  // Bare only when it reads back as the same text: 0.50 and .5 stay in quotes.
  if (/^-?\d+(\.\d+)?$/.test(trimmed) && numberLiteral(Number(trimmed)) === trimmed) return trimmed;
  if (["yes", "no", "true", "false"].includes(trimmed.toLowerCase())) return trimmed.toLowerCase();
  return quoteText(value);
}

/** Which elements an aggregate or a phrase looks at, as it is written: `of "feeds"`, `along incoming "feeds"`. */
export const printReach = (selector: RelatedSelector) => `${selector.along ? "along" : "of"} ${printSelector(selector)}`;

/** Which related elements, as written after "of". */
export function printSelector(selector: RelatedSelector): string {
  if (selector.relationship === null) return selector.direction === "both" ? "all" : `all ${selector.direction}`;
  const name = quoteText(selector.relationship);
  return selector.direction === "incoming" ? `incoming ${name}` : name;
}
