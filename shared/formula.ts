/**
 * The formula language of calculated attributes: numbers (with a point:
 * 0.5), references to other attributes in square brackets, + - * / and ^,
 * parentheses, a leading minus, and the functions below. Parsing and
 * evaluating live here, apart from where the referenced values come from, so
 * the editor and the tutorial checks calculate the same way.
 */
import { parseIsoDate } from "./value-comparison";
import { interpolateInTable, isTableFunction, lookupInTable as lookupCell, parseLookupTable, type LookupKey } from "./lookup-table";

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
 * Not calculated because a related element's calculated value cannot be
 * calculated (an input missing further up a chain), as opposed to nothing to
 * take (no related element) or an input left empty. Still pending, so it does
 * not stop saving, but ifempty does not fall back on it: a running balance
 * would silently restart after a gap (#279).
 */
export class FormulaGapError extends FormulaPendingError {
  readonly gap = true;
}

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
  if (Number.isInteger(value)) return String(value);
  return Number(value.toFixed(6)).toString();
}

const TEXT_RESULT_EXAMPLE = 'as in if([hardness] < 8.4, "soft", "hard")';

/** The error for a text in quotes where a calculation needs a number. */
const textInCalculation = (text: string) =>
  new Error(`Text in quotes cannot be calculated with: ${quoteText(text)}. A text can only be what a formula gives, ${TEXT_RESULT_EXAMPLE}.`);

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

/** Which end of a Number's range `lowest(…)` and `highest(…)` read. */
export type RangeBound = "lowest" | "highest";

const BOUND_SIGNATURE = (which: string) =>
  `${which}([attribute]) reads the ${which} value of a Number's range: write one attribute in square brackets, such as ${which}([consumption]).`;

export type FormulaNode =
  | { kind: "number"; value: number }
  /** `"soft"`: a text a formula gives, only where it is the result: if(…)'s values, ifempty's (#168). */
  | { kind: "text"; value: string }
  /** `start`/`end`: where the reference, brackets included, stands in the formula's text. */
  | { kind: "reference"; name: string; start?: number; end?: number }
  | { kind: "negate"; operand: FormulaNode }
  | { kind: "binary"; operator: "+" | "-" | "*" | "/" | "^"; left: FormulaNode; right: FormulaNode }
  | { kind: "call"; name: string; args: FormulaNode[] }
  /**
   * `if([shape] = "ring", 1, 2)`: `then` when the element meets the
   * condition (written as after where, about the element itself), else
   * `otherwise`. Only the branch taken is calculated (#148).
   */
  | { kind: "if"; condition: ConditionNode; then: FormulaNode; otherwise: FormulaNode }
  /** `count([zones])`: how many options of a multiselect attribute are chosen (#148). */
  | { kind: "chosen"; name: string; start?: number; end?: number }
  /** `lowest([consumption])`, `highest(…)`: a bound of a Number's range (shared/attribute-range.ts). */
  | { kind: "bound"; which: RangeBound; name: string; start?: number; end?: number }
  | AggregateNode;

/** The functions that also aggregate over related elements. */
/**
 * `list` gives the related elements' different values as one text, `only`
 * their one value when they all agree (#182): for texts such as a supplier's
 * country, which the others cannot take.
 */
export const AGGREGATE_FUNCTIONS = ["count", "sum", "avg", "min", "max", "list", "only", "share"] as const;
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
  /** Where the relationship's name, quotes included, stands in the formula's text. */
  start?: number;
  end?: number;
}

/** What a `where` compares: an attribute of the related element, its type, name or description. */
export type ConditionField =
  | { kind: "attribute"; name: string; start?: number; end?: number }
  | { kind: "type" }
  | { kind: "name" }
  | { kind: "description" };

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

export type ConditionNode =
  | { kind: "and" | "or"; left: ConditionNode; right: ConditionNode }
  | {
      kind: "compare";
      field: ConditionField;
      operator: ConditionOperator;
      value: string;
      /** Where the value stands in the text, when it is a text in quotes. */
      valueStart?: number;
      valueEnd?: number;
      /**
       * `own [max voltage]`: compared with this attribute of the element the
       * formula or rule belongs to, not with `value` (#135).
       */
      own?: { name: string; start?: number; end?: number };
    };

/**
 * `sum([mass] of "consists of" where [status] = "released")`: a value
 * calculated over related elements. In `value` and `where`, attributes are
 * those of each related element.
 */
export interface AggregateNode {
  kind: "aggregate";
  fn: AggregateFunction;
  /** What is added up (not for count), in the related element's terms. */
  value: FormulaNode | null;
  selector: RelatedSelector;
  where: ConditionNode | null;
  /** Only for `share`: what a route's total is compared with, and how its branches are weighted. */
  route?: RouteCondition;
}

/**
 * `share(sum([duration]) <= 240 along "followed by" by [share])` (#209): the
 * share, in percent, of the routes from this element along a relationship
 * whose total meets the comparison. A route goes from this element to an
 * element the relationship leads no further from; its total adds up `value`
 * over its elements, this one included. With `by`, a route counts with the
 * product of its branches' shares (an attribute of the relationship, or of
 * the element it leads to; taken relative to the other branches of the same
 * element); without, every route counts the same.
 */
export interface RouteCondition {
  operator: RouteOperator;
  /** The number a route's total is compared with (not read when `own` is given). */
  limit: number;
  /** `own [limit]`: compared with this attribute of the formula's element. */
  own?: { name: string; start?: number; end?: number };
  by: { name: string; start?: number; end?: number } | null;
}

export const ROUTE_OPERATORS = ["less-than", "less-than-or-equal", "greater-than", "greater-than-or-equal", "equals", "not-equals"] as const;
export type RouteOperator = (typeof ROUTE_OPERATORS)[number];

const SHARE_SIGNATURE = 'share reads share(sum([attribute]) <= 240 along "relationship" by [share]); "by" can be left out.';

export interface ParseOptions {
  /**
   * Allows values of related elements (`… of "relationship" …`). Only a
   * Related Formula may use them; a Derived Formula sees its own element.
   */
  aggregates?: boolean;
  /** Allows a text in quotes as a value a formula gives (#168). parseFormula sets it. */
  texts?: boolean;
}

const IF_SIGNATURE = 'if takes a condition and two values: if([shape] = "ring", 1, 2).';

export const RELATED_ONLY_MESSAGE =
  'Values of related elements ("… of …") need an attribute of the type Related Formula; a Derived Formula sees only its own element.';

interface FormulaFunction {
  /** How it is written, for the help: `min(a, b, …)`. */
  signature: string;
  description: string;
  minArgs: number;
  maxArgs: number;
  apply: (args: number[]) => number;
}

const ROUNDING_DIGITS_LIMIT = 10;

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
      if (value < 0) throw new Error("sqrt: the value must not be negative.");
      return Math.sqrt(value);
    },
  },
  ifempty: {
    signature: "ifempty(x, default)",
    description:
      "x, or default when x has nothing to take (an empty input, max over no related elements); not when a related element's value cannot be calculated",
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
      if (value <= 0) throw new Error("ln: the value must be greater than 0.");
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
      if (value < -1 || value > 1) throw new Error("asin: the value must be from -1 to 1.");
      return Math.asin(value);
    },
  },
  acos: {
    signature: "acos(x)",
    description: "the angle in radians whose cosine is x",
    minArgs: 1,
    maxArgs: 1,
    apply: ([value]) => {
      if (value < -1 || value > 1) throw new Error("acos: the value must be from -1 to 1.");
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
  },
  lookup: {
    signature: "lookup([table], a, b, …)",
    description:
      "from a Table attribute, the next column's cell of the first row whose cells match a, b, …: a number, a range such as 9..10 or >= 7, a text, or * for any (#222)",
    minArgs: 2,
    maxArgs: Infinity,
    // Calculated by evaluateFormula, which hands it the table's text.
    apply: () => Number.NaN,
  },
  interpolate: {
    signature: "interpolate([table], x) or interpolate([table], x, y)",
    description:
      "from a Table attribute of points (first column) and values (second), the value at x on straight lines between the points, flat beyond the ends; with x and y, over a grid of three columns (#222)",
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
      if (value <= 0) throw new Error("log: the value must be greater than 0.");
      if (base <= 0 || base === 1) throw new Error("log: the base must be greater than 0 and not 1.");
      return base === 10 ? Math.log10(value) : Math.log(value) / Math.log(base);
    },
  },
};

const finite = (value: number, message: string) => {
  if (!Number.isFinite(value)) throw new Error(message);
  return value;
};

/** x ^ y. Zero to a negative power divides by zero, so it is pending, as a division by zero is. */
function power(base: number, exponent: number): number {
  if (base === 0 && exponent < 0) throw new FormulaPendingError("Cannot divide by zero (0 to a negative power).");
  if (base < 0 && !Number.isInteger(exponent)) {
    throw new Error("^: a negative value has no power with a fractional exponent.");
  }
  return finite(base ** exponent, "^: the result is too large.");
}

/**
 * Why a condition (after where, has, or in if) cannot start with `token`,
 * pointing at what to write instead (#183).
 */
function conditionStartMessage(token: { type: string; value?: unknown } | undefined): string {
  const word = token?.type === "name" ? String(token.value).toLowerCase() : "";
  if (word && ((AGGREGATE_FUNCTIONS as readonly string[]).includes(word) || word === "average" || word in FORMULA_FUNCTIONS)) {
    return `A condition compares a value as it is and cannot calculate with ${word}(…). Calculate it in its own attribute (a Related Formula for a value over related elements) and compare that attribute: [suppliers in China] > 0.`;
  }
  if (word === "own") return "own [attribute] goes on the right of a comparison: [price] < own [spare price].";
  if (token?.type === "number" || (token?.type === "symbol" && token.value === "(")) {
    return "A condition starts with an attribute in square brackets, type, name or description, and compares it with a value: [mass] > 10. It cannot calculate.";
  }
  return "A condition starts with an attribute in square brackets, type, name or description.";
}

/** `average` is accepted for `avg`. */
const FUNCTION_ALIASES: Record<string, string> = { average: "avg" };

const functionNamed = (name: string) => {
  const key = name.toLowerCase();
  return FORMULA_FUNCTIONS[FUNCTION_ALIASES[key] ?? key];
};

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
 * Reads formula tokens from a position on. A formula is read whole with
 * parseFormula; a model rule's text reads its values and its conditions
 * over related elements with the same reader, so the two cannot drift apart.
 */
export interface FormulaReader {
  readonly tokens: FormulaToken[];
  /** The next token to read. */
  position: number;
  peek(offset?: number): FormulaToken | undefined;
  isSymbol(token: FormulaToken | undefined, value: string): boolean;
  isWord(token: FormulaToken | undefined, word: string): boolean;
  /** A value: numbers, references, + - * /, functions and (when allowed) aggregates. */
  expression(): FormulaNode;
  /** A condition on an element: what follows `where`. */
  condition(): ConditionNode;
  /** One comparison, or a condition in parentheses. */
  conditionPart(): ConditionNode;
  /** Which related elements: what follows `of`. */
  selector(): RelatedSelector;
}

export function formulaReader(tokens: FormulaToken[], options: ParseOptions = {}): FormulaReader {
  let position = 0;
  const peek = (offset = 0) => tokens[position + offset];
  const isSymbol = (token: Token | undefined, value: string) => token?.type === "symbol" && token.value === value;
  const isWord = (token: Token | undefined, word: string) =>
    token?.type === "name" && token.value.toLowerCase() === word;
  const expectClose = () => {
    if (!isSymbol(tokens[position++], ")")) throw new Error("Mismatched parentheses.");
  };

  const selector = (): RelatedSelector => {
    // "of" was read.
    if (isWord(peek(), "all")) {
      position += 1;
      if (isWord(peek(), "outgoing") || isWord(peek(), "incoming")) {
        const direction = (tokens[position++] as { value: string }).value.toLowerCase() as "outgoing" | "incoming";
        return { direction, relationship: null };
      }
      return { direction: "both", relationship: null };
    }
    let direction: RelatedSelector["direction"] = "outgoing";
    if (isWord(peek(), "incoming") || isWord(peek(), "outgoing")) {
      direction = (tokens[position++] as { value: string }).value.toLowerCase() as "outgoing" | "incoming";
    }
    const name = tokens[position++];
    if (name?.type !== "string" || !name.value.trim()) {
      throw new Error('After "of" comes a relationship\'s name in quotes, for example of "consists of", or all.');
    }
    return { direction, relationship: name.value.trim(), start: name.start, end: name.end };
  };

  const conditionValue = (): {
    value: string;
    valueStart?: number;
    valueEnd?: number;
    own?: { name: string; start?: number; end?: number };
  } => {
    const token = tokens[position++];
    // `own [attribute]`: the value of the element the formula or rule belongs to.
    if (isWord(token, "own") && peek()?.type === "reference") {
      const reference = tokens[position++] as { value: string; start: number; end: number };
      return { value: "", own: { name: reference.value, start: reference.start, end: reference.end } };
    }
    if (token?.type === "string") return { value: token.value, valueStart: token.start, valueEnd: token.end };
    if (token?.type === "number") return { value: numberLiteral(token.value) };
    if (isSymbol(token, "-") && peek()?.type === "number") return { value: numberLiteral(-(tokens[position++] as { value: number }).value) };
    if (token?.type === "name" && ["yes", "no", "true", "false"].includes(token.value.toLowerCase())) {
      return { value: token.value.toLowerCase() };
    }
    throw new Error("A condition compares with a number, a text in quotes, yes/no, or own [attribute] (this element's).");
  };

  const comparison = (): ConditionNode => {
    const token = tokens[position++];
    let field: ConditionField;
    if (token?.type === "reference") field = { kind: "attribute", name: token.value, start: token.start, end: token.end };
    else if (isWord(token, "type")) field = { kind: "type" };
    else if (isWord(token, "name")) field = { kind: "name" };
    else if (isWord(token, "description")) field = { kind: "description" };
    else throw new Error(conditionStartMessage(token));
    if (isWord(peek(), "is")) {
      position += 1;
      const negated = isWord(peek(), "not");
      if (negated) position += 1;
      const word = tokens[position++];
      if (isWord(word, "set")) return { kind: "compare", field, operator: negated ? "missing" : "exists", value: "" };
      if (!negated && (isWord(word, "true") || isWord(word, "false"))) {
        return { kind: "compare", field, operator: isWord(word, "true") ? "is-true" : "is-false", value: "" };
      }
      throw new Error('Write "is set", "is not set", "is true" or "is false".');
    }
    if (isWord(peek(), "contains")) {
      position += 1;
      return { kind: "compare", field, operator: "contains", ...conditionValue() };
    }
    const symbol = tokens[position++];
    const operator = symbol?.type === "symbol" ? COMPARISON_SYMBOLS[symbol.value] : undefined;
    if (!operator) throw new Error("A condition compares with =, !=, <, >, <=, >=, contains, is set or is true.");
    return { kind: "compare", field, operator, ...conditionValue() };
  };
  const conditionAtom = (): ConditionNode => {
    if (isSymbol(peek(), "(")) {
      position += 1;
      const inner = condition();
      expectClose();
      return inner;
    }
    return comparison();
  };
  const conditionAnd = (): ConditionNode => {
    let node = conditionAtom();
    while (isWord(peek(), "and")) {
      position += 1;
      node = { kind: "and", left: node, right: conditionAtom() };
    }
    return node;
  };
  const condition = (): ConditionNode => {
    let node = conditionAnd();
    while (isWord(peek(), "or")) {
      position += 1;
      node = { kind: "or", left: node, right: conditionAnd() };
    }
    return node;
  };

  /** The rest of an aggregate, from its value (or "of" for count) to the closing parenthesis. */
  const aggregate = (fn: AggregateFunction, value: FormulaNode | null): AggregateNode => {
    if (!options.aggregates) throw new Error(RELATED_ONLY_MESSAGE);
    if (!isWord(tokens[position++], "of")) {
      throw new Error(fn === "count" ? 'count reads count(of "relationship").' : `${fn} over related elements reads ${fn}([attribute] of "relationship").`);
    }
    // One step only: what is added up comes from the related element itself.
    if (value && formulaAggregates(value).length > 0) {
      throw new Error("Inside an aggregate, values come from the related element itself: one step only.");
    }
    const node: AggregateNode = { kind: "aggregate", fn, value, selector: selector(), where: null };
    if (isWord(peek(), "where")) {
      position += 1;
      node.where = condition();
    }
    if (isWord(peek(), "of")) {
      // sum([x] of "made by" of "contains"): two steps (#183).
      throw new Error(
        `An aggregate follows one relationship only, not "of … of …". Give the elements in between a Related Formula that ${fn === "count" ? "counts" : "takes"} the second step, and ${fn === "count" ? "add it up" : `${fn} that`} here.`,
      );
    }
    if (!isSymbol(peek(), ")")) {
      throw new Error(isSymbol(peek(), ",") ? "An aggregate takes one value: sum([attribute] of …)." : "Mismatched parentheses.");
    }
    position += 1;
    return node;
  };

  /** share(sum([duration]) <= 240 along "followed by" by [share]), from after its opening parenthesis. */
  const routeShare = (): AggregateNode => {
    if (!options.aggregates) throw new Error(RELATED_ONLY_MESSAGE);
    if (!isWord(tokens[position++], "sum") || !isSymbol(tokens[position++], "(")) throw new Error(SHARE_SIGNATURE);
    const value = sum();
    expectClose();
    if (formulaAggregates(value).length > 0) {
      throw new Error("Inside share, the values added up come from the elements on the route themselves.");
    }
    const symbol = tokens[position++];
    const operator = symbol?.type === "symbol" ? COMPARISON_SYMBOLS[symbol.value] : undefined;
    if (!operator || !(ROUTE_OPERATORS as readonly string[]).includes(operator)) {
      throw new Error(`share compares a route's total with =, !=, <, >, <= or >=. ${SHARE_SIGNATURE}`);
    }
    const compared = conditionValue();
    const limit = compared.own ? 0 : Number(compared.value);
    if (!compared.own && (compared.value.trim() === "" || !Number.isFinite(limit))) {
      throw new Error("share compares a route's total with a number or own [attribute].");
    }
    if (!isWord(tokens[position++], "along")) throw new Error(SHARE_SIGNATURE);
    if (isWord(peek(), "all")) throw new Error('A route follows one relationship: along "followed by", or along incoming "followed by".');
    const node: AggregateNode = {
      kind: "aggregate",
      fn: "share",
      value,
      selector: selector(),
      where: null,
      route: { operator: operator as RouteOperator, limit, ...(compared.own ? { own: compared.own } : {}), by: null },
    };
    if (isWord(peek(), "by")) {
      position += 1;
      const reference = tokens[position++];
      if (reference?.type !== "reference") throw new Error("After by comes the attribute that holds a branch's share: by [share].");
      node.route!.by = { name: reference.value, start: reference.start, end: reference.end };
    }
    if (!isSymbol(peek(), ")")) throw new Error(SHARE_SIGNATURE);
    position += 1;
    return node;
  };

  const primary = (): FormulaNode => {
    const token = tokens[position++];
    if (!token) throw new Error("Formula is incomplete.");
    if (token.type === "number") return { kind: "number", value: token.value };
    if (token.type === "reference") return { kind: "reference", name: token.value, start: token.start, end: token.end };
    if (token.type === "string") {
      if (options.texts) return { kind: "text", value: token.value };
      throw new Error("Text in quotes only names a relationship or a value in a condition.");
    }
    if (token.type === "name") {
      const lower = token.value.toLowerCase();
      if (lower === "if" && isSymbol(peek(), "(")) {
        position += 1;
        const test = condition();
        if (!isSymbol(tokens[position++], ",")) throw new Error(IF_SIGNATURE);
        const then = sum();
        if (!isSymbol(tokens[position++], ",")) throw new Error(IF_SIGNATURE);
        const otherwise = sum();
        if (isSymbol(peek(), ",")) throw new Error(IF_SIGNATURE);
        expectClose();
        return { kind: "if", condition: test, then, otherwise };
      }
      // count([zones]): the options chosen in a multiselect attribute.
      if (lower === "count" && isSymbol(peek(), "(") && peek(1)?.type === "reference" && isSymbol(peek(2), ")")) {
        const reference = peek(1) as { value: string; start: number; end: number };
        position += 3;
        return { kind: "chosen", name: reference.value, start: reference.start, end: reference.end };
      }
      // lowest([consumption]), highest([consumption]): a bound of a Number's range.
      if ((lower === "lowest" || lower === "highest") && isSymbol(peek(), "(")) {
        const reference = peek(1);
        if (reference?.type !== "reference" || !isSymbol(peek(2), ")")) throw new Error(BOUND_SIGNATURE(lower));
        const { value, start, end } = reference as { value: string; start: number; end: number };
        position += 3;
        return { kind: "bound", which: lower, name: value, start, end };
      }
      // pi and today need no parentheses (#175).
      if ((lower === "pi" || lower === "today") && !isSymbol(peek(), "(")) return { kind: "call", name: lower, args: [] };
      if (lower === "share") {
        if (!isSymbol(peek(), "(")) throw new Error(SHARE_SIGNATURE);
        position += 1;
        return routeShare();
      }
      const fnName = FUNCTION_ALIASES[lower] ?? lower;
      const isAggregate = (AGGREGATE_FUNCTIONS as readonly string[]).includes(fnName);
      if (isAggregate && isSymbol(peek(), "(")) {
        const startsWithOf = isWord(peek(1), "of");
        if (fnName === "count" || startsWithOf) {
          position += 1;
          if (fnName !== "count" && startsWithOf) throw new Error(`${fnName} needs a value before "of": ${fnName}([attribute] of …).`);
          return aggregate("count", null);
        }
      }
      const fn = functionNamed(token.value);
      if (!fn && !isAggregate) {
        if (options.aggregates && ["name", "type", "description"].includes(lower) && isWord(peek(), "of")) {
          throw new Error(`Write the related element's ${lower} in square brackets: list([${lower}] of "relationship").`);
        }
        if (["of", "where", "and", "or", "all", "incoming", "outgoing", "along", "by"].includes(lower)) {
          throw new Error(options.aggregates ? `"${token.value}" belongs inside an aggregate such as sum([attribute] of "relationship").` : RELATED_ONLY_MESSAGE);
        }
        throw new Error(
          `Unknown function "${token.value}". Functions: ${Object.keys(FORMULA_FUNCTIONS).join(", ")}${options.aggregates ? ", count" : ""}. Attributes go in square brackets.`,
        );
      }
      if (!isSymbol(peek(), "(")) {
        throw new Error(`"${token.value}" needs its values in parentheses: ${fn ? fn.signature : `${fnName}([attribute] of "relationship")`}.`);
      }
      position += 1;
      const args: FormulaNode[] = [];
      if (!isSymbol(peek(), ")")) {
        args.push(sum());
        // sum([mass] of "consists of"): the value is followed by "of".
        if (isAggregate && isWord(peek(), "of")) {
          return aggregate(fnName as AggregateFunction, args[0]);
        }
        while (isSymbol(peek(), ",")) {
          position += 1;
          args.push(sum());
        }
      }
      expectClose();
      if (!fn) throw new Error(`${fnName} over related elements reads ${fnName}([attribute] of "relationship").`);
      if (args.length < fn.minArgs || args.length > fn.maxArgs) {
        throw new Error(`${token.value} takes ${fn.signature}.`);
      }
      if (isTableFunction(fnName) && args[0]?.kind !== "reference") {
        throw new Error(`${fnName}'s first value is a Table attribute in square brackets: ${fn.signature}.`);
      }
      return { kind: "call", name: fnName, args };
    }
    if (isSymbol(token, "(")) {
      const inner = sum();
      expectClose();
      return inner;
    }
    if (isSymbol(token, ")")) throw new Error(position === 1 ? "Mismatched parentheses." : "Formula is incomplete.");
    if (isSymbol(token, ",")) throw new Error("A comma only separates the values of a function.");
    if (token.value in COMPARISON_SYMBOLS) throw new Error(`"${token.value}" compares values only in a condition: after where, or in if(…).`);
    throw new Error("Formula is incomplete.");
  };
  // A minus in front of a value: "-3", "2 * -3", "-[mass]". It binds less
  // tightly than ^, as in mathematics: -2 ^ 2 is -4.
  const unary = (): FormulaNode => {
    if (isSymbol(peek(), "-")) {
      position += 1;
      return { kind: "negate", operand: unary() };
    }
    return exponentiation();
  };
  // x ^ y, read from the right: 2 ^ 3 ^ 2 is 2 ^ 9. The exponent may have a minus: 2 ^ -1.
  const exponentiation = (): FormulaNode => {
    const base = primary();
    if (!isSymbol(peek(), "^")) return base;
    position += 1;
    return { kind: "binary", operator: "^", left: base, right: unary() };
  };
  const product = (): FormulaNode => {
    let node = unary();
    while (isSymbol(peek(), "*") || isSymbol(peek(), "/")) {
      const operator = (tokens[position++] as { value: "*" | "/" }).value;
      node = { kind: "binary", operator, left: node, right: unary() };
    }
    return node;
  };
  const sum = (): FormulaNode => {
    let node = product();
    while (isSymbol(peek(), "+") || isSymbol(peek(), "-")) {
      const operator = (tokens[position++] as { value: "+" | "-" }).value;
      node = { kind: "binary", operator, left: node, right: product() };
    }
    return node;
  };

  return {
    tokens,
    get position() {
      return position;
    },
    set position(value: number) {
      position = value;
    },
    peek,
    isSymbol,
    isWord,
    expression: sum,
    condition,
    conditionPart: conditionAtom,
    selector,
  };
}

/** Reads a formula into its structure. Throws an Error that says what is wrong. */
export function parseFormula(formula: string, options: ParseOptions = {}): FormulaNode {
  const tokens = tokenizeFormula(formula);
  if (tokens.length === 0) throw new Error("Formula is required.");
  const reader = formulaReader(tokens, { texts: true, ...options });
  const node = reader.expression();
  const rest = reader.peek();
  if (rest) {
    if (reader.isSymbol(rest, ")")) throw new Error("Mismatched parentheses.");
    if (reader.isSymbol(rest, ",")) throw new Error("A comma only separates the values of a function.");
    if (rest.type === "symbol" && rest.value in COMPARISON_SYMBOLS) {
      throw new Error(`"${rest.value}" compares values only in a condition: after where, or in if(…). For example if([shape] = "ring", 1, 2).`);
    }
    if (reader.isWord(rest, "of") || reader.isWord(rest, "where") || reader.isWord(rest, "along") || reader.isWord(rest, "by")) {
      throw new Error(options.aggregates ? `"${rest.value}" belongs inside an aggregate such as sum([attribute] of "relationship").` : RELATED_ONLY_MESSAGE);
    }
    throw new Error("Formula is incomplete.");
  }
  checkTexts(node, true);
  return node;
}

/**
 * A text in quotes can only be what the formula gives: the formula itself,
 * a value of if(…) or of ifempty(…) that is. Anywhere else it would be
 * calculated with, which is a mistake to show when the formula is written.
 */
function checkTexts(node: FormulaNode, isResult: boolean): void {
  switch (node.kind) {
    case "text":
      // A date in quotes calculates as a date: ("2026-12-13" - [launch date]) / 365.25 (#175).
      if (!isResult && !dateText(node.value)) throw textInCalculation(node.value);
      return;
    case "negate":
      checkTexts(node.operand, false);
      return;
    case "binary":
      checkTexts(node.left, false);
      checkTexts(node.right, false);
      return;
    case "call":
      // lookup's keys may be texts in quotes: lookup([zones], "ring") (#222).
      node.args.forEach((arg, index) => checkTexts(arg, (isResult && node.name === "ifempty") || (node.name === "lookup" && index > 0)));
      return;
    case "if":
      checkTexts(node.then, isResult);
      checkTexts(node.otherwise, isResult);
      return;
    case "aggregate":
      if (node.value) checkTexts(node.value, false);
      return;
    default:
      return;
  }
}

/**
 * The references of a formula to its own element's attributes, in the order
 * they are written. References inside an aggregate are to the related
 * elements' attributes and are not listed.
 */
export function formulaReferenceNames(node: FormulaNode): string[] {
  switch (node.kind) {
    case "number":
    case "text":
    case "aggregate":
      return [];
    case "reference":
      return [node.name];
    case "negate":
      return formulaReferenceNames(node.operand);
    case "binary":
      return [...formulaReferenceNames(node.left), ...formulaReferenceNames(node.right)];
    case "call":
      return node.args.flatMap(formulaReferenceNames);
    case "chosen":
    case "bound":
      return [node.name];
    case "if":
      return [...conditionReferenceNames(node.condition), ...formulaReferenceNames(node.then), ...formulaReferenceNames(node.otherwise)];
  }
}

/** The attributes a condition about the element itself reads: its fields and `own` values. */
function conditionReferenceNames(condition: ConditionNode): string[] {
  if (condition.kind !== "compare") return [...conditionReferenceNames(condition.left), ...conditionReferenceNames(condition.right)];
  return [...(condition.field.kind === "attribute" ? [condition.field.name] : []), ...(condition.own ? [condition.own.name] : [])];
}

/** The aggregates of a formula, in the order they are written. */
export function formulaAggregates(node: FormulaNode): AggregateNode[] {
  switch (node.kind) {
    case "aggregate":
      return [node];
    case "negate":
      return formulaAggregates(node.operand);
    case "binary":
      return [...formulaAggregates(node.left), ...formulaAggregates(node.right)];
    case "call":
      return node.args.flatMap(formulaAggregates);
    case "if":
      return [...formulaAggregates(node.then), ...formulaAggregates(node.otherwise)];
    default:
      return [];
  }
}

/**
 * Calculates a parsed formula. `valueOf` gives the number for a reference,
 * or throws (an unknown attribute, or a FormulaPendingError for one without
 * a value). `aggregateOf` calculates an aggregate over related elements; a
 * formula without one never calls it. Dividing by zero is pending, not an error.
 */
export function evaluateFormula(
  node: FormulaNode,
  valueOf: (name: string) => FormulaValue,
  aggregateOf?: (node: AggregateNode) => FormulaValue,
  element?: FormulaElement,
): FormulaValue {
  const evaluate = (current: FormulaNode): FormulaValue => {
    switch (current.kind) {
      case "number":
        return current.value;
      case "text":
        return current.value;
      case "reference":
        return valueOf(current.name);
      case "negate":
        return -numberOf(evaluate(current.operand));
      case "binary": {
        const leftValue = withDateText(evaluate(current.left));
        const rightValue = withDateText(evaluate(current.right));
        const left = numberOf(leftValue);
        const right = numberOf(rightValue);
        const leftDate = leftValue instanceof FormulaDate;
        const rightDate = rightValue instanceof FormulaDate;
        // A date plus or minus days is a date; two dates' difference is days (#165).
        if (current.operator === "+") return leftDate !== rightDate ? new FormulaDate(left + right) : left + right;
        if (current.operator === "-") return leftDate && !rightDate ? new FormulaDate(left - right) : left - right;
        if (current.operator === "*") return left * right;
        if (current.operator === "^") return power(left, right);
        if (right === 0) throw new FormulaPendingError("Cannot divide by zero.");
        return left / right;
      }
      case "call":
        if (current.name === "ifempty") {
          // Only a value not calculated yet falls back (#163); a mistake still shows,
          // and so does a gap further up a chain (#279).
          try {
            return evaluate(current.args[0]);
          } catch (error) {
            if (!isFormulaPending(error) || error instanceof FormulaGapError) throw error;
            return evaluate(current.args[1]);
          }
        }
        if (isTableFunction(current.name)) return applyTableFunction(current, current.args.map(evaluate));
        return applyFunction(current.name, current.args.map(evaluate));
      case "aggregate":
        if (!aggregateOf) throw new Error(RELATED_ONLY_MESSAGE);
        return aggregateOf(current);
      case "if":
        if (!element) throw new Error("if(…) cannot be calculated here.");
        return element.meets(current.condition) ? evaluate(current.then) : evaluate(current.otherwise);
      case "chosen":
        if (!element) throw new Error("count([attribute]) cannot be calculated here.");
        return element.chosen(current.name);
      case "bound":
        if (!element?.bound) throw new Error(`${current.which}([attribute]) cannot be calculated here.`);
        return element.bound(current.name, current.which);
    }
  };
  return evaluate(node);
}

/**
 * lookup and interpolate (#222): the first value is a Table attribute's
 * text, the others the keys. A date key counts as its days.
 */
function applyTableFunction(node: Extract<FormulaNode, { kind: "call" }>, [table, ...given]: FormulaValue[]): FormulaValue {
  const first = node.args[0];
  const name = first?.kind === "reference" ? `[${first.name}]` : "the table";
  if (typeof table !== "string" || dateText(table) !== null) {
    throw new Error(`${node.name}: ${name} is not a Table attribute. Its first value is a table, as in ${functionNamed(node.name)!.signature}.`);
  }
  const parsed = parseLookupTable(table);
  if (node.name === "lookup") {
    const keys: LookupKey[] = given.map((value) => {
      const dated = withDateText(value);
      return dated instanceof FormulaDate ? dated.days : dated;
    });
    return lookupCell(parsed, keys, name);
  }
  return interpolateInTable(parsed, given.map(numberOf), name);
}

/**
 * A function over calculated values. min and max of dates are a date, and so
 * is a date rounded to whole days (round, floor, ceil); otherwise a date
 * counts as its days.
 */
function applyFunction(name: string, given: FormulaValue[]): FormulaValue {
  let args = given;
  args = args.map(withDateText);
  const value = functionNamed(name)!.apply(args.map(numberOf));
  const keepsDate =
    name === "today" ||
    ((name === "min" || name === "max") && args.every((arg) => arg instanceof FormulaDate)) ||
    ((name === "round" || name === "floor" || name === "ceil") && args[0] instanceof FormulaDate);
  return keepsDate ? new FormulaDate(value) : value;
}

/**
 * What an aggregate gives over the values it took: sum adds them up as
 * numbers (a date as its days); min, max and avg of dates are a date.
 * `values` is not empty for min, max and avg.
 */
export function aggregateValues(fn: Exclude<AggregateFunction, "count" | "share">, values: FormulaValue[]): FormulaValue {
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

/** What `if(…)` and `count([attribute])` ask of the element a formula belongs to. */
export interface FormulaElement {
  /** Whether the element meets a condition (throws FormulaPendingError when a value it compares is empty). */
  meets(condition: ConditionNode): boolean;
  /** How many options of a multiselect attribute are chosen. */
  chosen(name: string): number;
  /**
   * The lowest or highest value of a Number attribute's range; throws
   * FormulaPendingError when the range has no such bound.
   */
  bound?(name: string, which: RangeBound): number;
}

/** A reference in a formula's text, and whose attribute it names. */
export interface ScopedReference {
  name: string;
  start: number;
  end: number;
  /** null: this element's attribute; an aggregate: the attribute of the elements it relates to. */
  aggregate: AggregateNode | null;
}

/** Every reference of a parsed formula with where it stands, in the order they are written. */
export function scopedReferences(node: FormulaNode): ScopedReference[] {
  const found: ScopedReference[] = [];
  const visit = (current: FormulaNode, aggregate: AggregateNode | null) => {
    switch (current.kind) {
      case "reference":
        if (current.start !== undefined && current.end !== undefined) {
          found.push({ name: current.name, start: current.start, end: current.end, aggregate });
        }
        return;
      case "negate":
        visit(current.operand, aggregate);
        return;
      case "binary":
        visit(current.left, aggregate);
        visit(current.right, aggregate);
        return;
      case "call":
        current.args.forEach((arg) => visit(arg, aggregate));
        return;
      case "chosen":
      case "bound":
        if (current.start !== undefined && current.end !== undefined) {
          found.push({ name: current.name, start: current.start, end: current.end, aggregate });
        }
        return;
      case "if": {
        // The condition is about this element.
        const own = (condition: ConditionNode) => {
          if (condition.kind !== "compare") {
            own(condition.left);
            own(condition.right);
            return;
          }
          for (const place of [condition.field.kind === "attribute" ? condition.field : null, condition.own ?? null]) {
            if (place?.start !== undefined && place.end !== undefined) {
              found.push({ name: place.name, start: place.start, end: place.end, aggregate });
            }
          }
        };
        own(current.condition);
        visit(current.then, aggregate);
        visit(current.otherwise, aggregate);
        return;
      }
      case "aggregate": {
        if (current.value) visit(current.value, current);
        const conditions = (condition: ConditionNode | null) => {
          if (!condition) return;
          if (condition.kind !== "compare") {
            conditions(condition.left);
            conditions(condition.right);
          } else {
            if (condition.field.kind === "attribute" && condition.field.start !== undefined && condition.field.end !== undefined) {
              found.push({ name: condition.field.name, start: condition.field.start, end: condition.field.end, aggregate: current });
            }
            // `own [attribute]` is this element's.
            if (condition.own?.start !== undefined && condition.own.end !== undefined) {
              found.push({ name: condition.own.name, start: condition.own.start, end: condition.own.end, aggregate: null });
            }
          }
        };
        conditions(current.where);
        // by [share] is the relationship's (or the reached element's); own [limit] this element's.
        const by = current.route?.by;
        if (by && by.start !== undefined && by.end !== undefined) found.push({ name: by.name, start: by.start, end: by.end, aggregate: current });
        const own = current.route?.own;
        if (own && own.start !== undefined && own.end !== undefined) found.push({ name: own.name, start: own.start, end: own.end, aggregate: null });
        return;
      }
      default:
        return;
    }
  };
  visit(node, null);
  return found.sort((a, b) => a.start - b.start);
}

/** The aggregates of a parsed formula that name a relationship, with where its name stands. */
export function namedSelectors(node: FormulaNode): Array<RelatedSelector & { relationship: string; start: number; end: number }> {
  return formulaAggregates(node)
    .map((aggregate) => aggregate.selector)
    .filter(
      (selector): selector is RelatedSelector & { relationship: string; start: number; end: number } =>
        selector.relationship !== null && selector.start !== undefined && selector.end !== undefined,
    )
    .sort((a, b) => a.start - b.start);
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

/** Which related elements, as written after "of". */
export function printSelector(selector: RelatedSelector): string {
  if (selector.relationship === null) return selector.direction === "both" ? "all" : `all ${selector.direction}`;
  const name = quoteText(selector.relationship);
  return selector.direction === "incoming" ? `incoming ${name}` : name;
}

const printField = (field: ConditionField) => (field.kind === "attribute" ? `[${field.name}]` : field.kind);

/** A condition as written; `nested` puts an "or" in parentheses inside an "and". */
export function printCondition(condition: ConditionNode, nested = false): string {
  if (condition.kind === "compare") {
    const operator = OPERATOR_TEXT[condition.operator];
    if (operatorTakesNoValue(condition.operator)) return `${printField(condition.field)} ${operator}`;
    const value = condition.own ? `own [${condition.own.name}]` : printConditionValue(condition.value);
    return `${printField(condition.field)} ${operator} ${value}`;
  }
  if (condition.kind === "and") return `${printCondition(condition.left, true)} and ${printCondition(condition.right, true)}`;
  const text = `${printCondition(condition.left)} or ${printCondition(condition.right)}`;
  return nested ? `(${text})` : text;
}

const PRECEDENCE: Record<string, number> = { "+": 1, "-": 1, "*": 2, "/": 2, "^": 4 };

/** A formula as written, from its structure. */
export function printFormula(node: FormulaNode): string {
  const print = (current: FormulaNode, context = 0, right = false): string => {
    switch (current.kind) {
      case "number":
        return numberLiteral(current.value);
      case "text":
        return quoteText(current.value);
      case "reference":
        return `[${current.name}]`;
      case "negate": {
        const text = `-${print(current.operand, 3)}`;
        // (-2) ^ 2 keeps its parentheses: -2 ^ 2 is -(2 ^ 2).
        return context >= 4 && !right ? `(${text})` : text;
      }
      case "binary": {
        const own = PRECEDENCE[current.operator];
        const text = `${print(current.left, own)} ${current.operator} ${print(current.right, own, true)}`;
        // a - (b - c) and a / (b * c) keep their parentheses; ^ reads from the right, so (a ^ b) ^ c does.
        const rightToLeft = current.operator === "^";
        return own < context || (own === context && right !== rightToLeft) ? `(${text})` : text;
      }
      case "call":
        return `${current.name}(${current.args.map((arg) => print(arg)).join(", ")})`;
      case "chosen":
        return `count([${current.name}])`;
      case "bound":
        return `${current.which}([${current.name}])`;
      case "if":
        return `if(${printCondition(current.condition)}, ${print(current.then)}, ${print(current.otherwise)})`;
      case "aggregate": {
        if (current.route) {
          const { operator, limit, own, by } = current.route;
          const compared = own ? `own [${own.name}]` : numberLiteral(limit);
          return `share(sum(${print(current.value!)}) ${OPERATOR_TEXT[operator]} ${compared} along ${printSelector(current.selector)}${by ? ` by [${by.name}]` : ""})`;
        }
        const value = current.value ? `${print(current.value)} ` : "";
        const where = current.where ? ` where ${printCondition(current.where)}` : "";
        return `${current.fn}(${value}of ${printSelector(current.selector)}${where})`;
      }
    }
  };
  return print(node);
}
