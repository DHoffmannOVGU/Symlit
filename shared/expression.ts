/**
 * The one expression language of formulas, conditions and rules.
 *
 * A formula's value, what follows `where` and `has`, the condition of
 * `if(…)` and a model rule's condition are one language, read here into one
 * tree. A condition is an expression that gives yes or no. Where it may
 * stand is checked after reading (a formula gives a value, a rule's
 * condition yes or no), not by a grammar of its own, so the same sentence
 * reads the same wherever it is written.
 *
 *   expression := and ("or" and)*
 *   and        := not ("and" not)*
 *   not        := "not" not | comparison
 *   comparison := sum [ ("=" | "!=" | "<" | ">" | "<=" | ">=" | "contains") sum
 *                     | "is" ["not"] "set" | "is" ("true" | "false") ]
 *   sum        := product (("+" | "-") product)*
 *   product    := unary (("*" | "/") unary)*
 *   unary      := "-" unary | power
 *   power      := primary ["^" unary]
 *   primary    := number | "text" | yes | no | true | false
 *               | ["own"] ("[attribute]" | name | type | description | instances)
 *               | "above" "[attribute]"   (in a sheet's column)
 *               | function "(" [expression ("," expression)*] ")"
 *               | "if" "(" expression "," expression "," expression ")"
 *               | aggregate "(" [expression] reach ["where" expression] ")"
 *               | "divisor" "(" expression reach ["where" expression] "," sum "," "method" ")"
 *               | "share" "(" "sum" "(" sum ")" comparator sum "along" selector ["by" "[attribute]"] ")"
 *               | quantifier reach ["where" not] [("has" | "have") not]
 *               | "(" expression ")"
 *   reach      := "of" selector | "along" selector
 *   selector   := ["incoming" | "outgoing"] "relationship" | "all" ["incoming" | "outgoing"]
 *   quantifier := any | some | all | every | none | no
 *
 * In a balance space over time (shared/balance-spaces.ts) a formula can also
 * read the time and look at the whole span:
 *
 *   primary    := … | "time" ["in" unit] | "time" "when" not
 *               | (min | max | avg | total) "(" expression "over" "time" ["in" unit] ")"
 *   power      := primary ["at" ("start" | "end" | primary [unit])] ["^" unary]
 *   stock      := "starts" "at" ("steady" | expression) "changes" "by" expression ["per" unit]
 *
 * `[x]` reads the element the expression is looking at: the element a
 * formula or rule belongs to, and inside an aggregate, a `where` or a `has`
 * the related element. `own [x]` reads the element the formula or rule
 * belongs to from anywhere. `above [x]`, in a sheet's column, reads the
 * nearest level above in the same row that has the attribute (#342).
 *
 * `instances` is how many an element stands for, by the quantities on the
 * relationships to its wholes (#316): 116 for a rack drawn once that a module
 * consists of ×116.
 *
 * `of "feeds"` takes the elements one step away; `along "feeds"` those any
 * number of steps away, each once, so that it ends on a ring (#147). Several
 * relationships can lead to one of them, so `link` reads none there.
 *
 * A phrase over related elements (`any of "consists of" where … has …`) has
 * no parentheses of its own, so its `where` and `has` end at the next `and`
 * or `or`; several conditions for them go in parentheses.
 */
import { divisorMethod, type DivisorMethod } from "./divisor";
import {
  AGGREGATE_FUNCTIONS,
  COMPARISON_SYMBOLS,
  FORMULA_FUNCTIONS,
  RELATED_ONLY_MESSAGE,
  ROUTE_OPERATORS,
  conditionOperatorText,
  dateText,
  numberLiteral,
  printReach,
  printSelector,
  quoteText,
  tokenizeFormula,
  type AggregateFunction,
  type ConditionOperator,
  type FormulaToken,
  type RelatedSelector,
  type RouteOperator,
} from "./formula";
import { timeUnitOf, TIME_UNIT_KEYS, type TimeUnit } from "./time-units";
import { isTableFunction } from "./lookup-table";
import { parseUnit } from "./unit-algebra";
import type { RelatedElement } from "./related-formula";
import type { WantedEntry } from "./value-lists";

/**
 * Whose attribute a reference names: the element looked at, `own` (the one
 * the formula belongs to), `source` or `target` (an end of the relationship
 * the formula belongs to), `link` (the relationship an aggregate followed
 * to the related element) (#98), or `above` (the levels above in a sheet's
 * row) (#342).
 */
export type ReferenceScope = "focus" | "own" | "source" | "target" | "link" | "above";
/** `source [x]`, `target [x]`, `link [x]` and `above [x]`: attributes of something else than the element or relationship itself. */
export const readsAcross = (reference: { scope: ReferenceScope }) => reference.scope !== "focus" && reference.scope !== "own";

/** What can be read of an element besides its attributes. */
export type ElementField = "name" | "type" | "description";

export type Quantifier = "any" | "all" | "none";

export type TruthWord = "yes" | "no" | "true" | "false";

/** The functions that take their values from related elements: `sum([mass] of "consists of")`. */
export type PathFunction = Exclude<AggregateFunction, "share">;

/**
 * One step along relationships: the related elements a selector reaches,
 * and the condition that keeps some of them. In `where`, `[x]` reads the
 * related element.
 */
export interface Step {
  selector: RelatedSelector;
  where: Expr | null;
}

/** `[mass]`, `own [mass]`. `start`/`end`: where the square brackets stand in the text. */
export interface ReferenceExpr {
  kind: "reference";
  scope: ReferenceScope;
  name: string;
  start?: number;
  end?: number;
  /** `[flow] for "NH3"`: of an attribute with a value for each entry of a list, that entry's. `start`/`end`: where its name stands, quotes included. */
  picked?: { entry: string; start?: number; end?: number };
  /** The entry its formula is being calculated for (see forEntry); never written. */
  entry?: { list: string; id: string };
  /** The levels above in the row it is being calculated for, the nearest first (see forRow); never written. */
  above?: readonly RelatedElement[];
}

/** Which entry of a list a reference reads. */
export const wantedEntry = (reference: ReferenceExpr): WantedEntry => (reference.picked ? { picked: reference.picked.entry } : reference.entry);

/** The functions that take the values of a list's entries together when they are given one value: sum([flow]). */
const LIST_FUNCTIONS: ReadonlySet<string> = new Set(["sum", "min", "max", "avg"]);
export const takesList = (node: CallExpr) => node.args.length === 1 && LIST_FUNCTIONS.has(node.name);

/** An expression as it is calculated for one entry of a list: each of its references reads that entry, unless it picks one itself. */
export function forEntry<E extends Expr>(node: E, entry: { list: string; id: string }): E {
  return withReferences(node, (reference) => ({ ...reference, entry }));
}

/** A copy of an expression with other references in it. */
function withReferences<E extends Expr>(node: E, change: (reference: ReferenceExpr) => ReferenceExpr): E {
  const visit = (part: unknown): unknown => {
    if (Array.isArray(part)) return part.map(visit);
    if (!part || typeof part !== "object") return part;
    if ((part as Expr).kind === "reference") return change(part as ReferenceExpr);
    return Object.fromEntries(Object.entries(part).map(([key, value]) => [key, visit(value)]));
  };
  return visit(node) as E;
}

/** An expression as a sheet's column calculates it for one row: `above [x]` reads the levels above in it, the nearest first. */
export function forRow<E extends Expr>(node: E, above: readonly RelatedElement[]): E {
  return withReferences(node, (reference) => (reference.scope === "above" ? { ...reference, above } : reference));
}

export type Expr =
  /** `unit`: as written after it (`500 m`), where units are read (a requirement's check). */
  | { kind: "number"; value: number; unit?: string }
  /** A text in quotes. `start`/`end`: where it stands in the text, quotes included. */
  | { kind: "text"; value: string; start?: number; end?: number }
  /** `yes`, `no`, `true`, `false`, as written. */
  | { kind: "truth"; value: TruthWord }
  | ReferenceExpr
  /** `name`, `type`, `description`, `own name`: the element's name, type or description. */
  | { kind: "field"; scope: "focus" | "own"; field: ElementField }
  /** `instances`, `own instances`: how many the element stands for in the whole model (RelatedCalculator.instancesOf). */
  | InstancesExpr
  | { kind: "negate"; operand: Expr }
  | { kind: "binary"; operator: "+" | "-" | "*" | "/" | "^"; left: Expr; right: Expr }
  /** A function over values. `count([zones])`, `lowest([x])` and `highest([x])` are calls on one reference. */
  | { kind: "call"; name: string; args: Expr[] }
  /** `if([shape] = "ring", 1, 2)`: `then` when the condition holds, else `otherwise`. */
  | { kind: "if"; condition: Expr; then: Expr; otherwise: Expr }
  /**
   * `sum([mass] of "consists of" where [status] = "released")`: a value over
   * the related elements at the end of the path. In `value`, `[x]` reads the
   * related element. `value` is null for count. One step for now.
   * Only `divisor([votes] of "contests", 630, "sainte-lague")` has
   * `sharesOut`: the total its rounded quotients add up to, read where the
   * aggregate stands, and how they are rounded.
   */
  | { kind: "aggregate"; fn: PathFunction; value: Expr | null; path: Step[]; sharesOut?: { total: Expr; method: DivisorMethod } }
  /**
   * `share(sum([duration]) <= 240 along "followed by" by [share])`: the share
   * of the routes along a relationship whose total meets the comparison.
   * `value` is read on each element of a route, `limit` on the element the
   * formula belongs to, `by` on a branch (its relationship, or the element it
   * leads to). The path is the one relationship the routes follow.
   */
  | { kind: "share"; value: Expr; operator: RouteOperator; limit: Expr; path: Step[]; by: ReferenceExpr | null }
  /** `right` is null for is set, is not set, is true and is false. */
  | { kind: "compare"; operator: ConditionOperator; left: Expr; right: Expr | null }
  | { kind: "and" | "or"; left: Expr; right: Expr }
  | { kind: "not"; operand: Expr }
  /**
   * `any of "consists of" where type = "Battery" has [capacity] < 100`: of
   * the related elements at the end of the path, any (all, none) meets
   * `has`. Without `has`, it is about whether there are any. `all` over no
   * related elements does not hold.
   */
  | { kind: "quantified"; quantifier: Quantifier; path: Step[]; has: Expr | null }
  /** `time`, `time in h`: how far the balance space's span has got; without a unit, in the space's. */
  | { kind: "time"; unit: TimeUnit | null }
  /** `max([level] over time)`, `total([flow] over time in h)`: a value over the whole span as one number. */
  | { kind: "span"; fn: SpanFunction; value: Expr; unit: TimeUnit | null }
  /** `[level] at 6 h`, `[level] at start`: a value at one moment of the span. */
  | { kind: "moment"; value: Expr; at: Expr | "start" | "end"; unit: TimeUnit | null }
  /** `time when [level] < 5`: the first moment a condition holds. */
  | { kind: "when"; condition: Expr; unit: TimeUnit | null }
  /**
   * A Stock: `starts at 12000 changes by [in] - [out] per h`. `start` is null
   * for `starts at steady` (where nothing changes at the start of the span).
   * One that switches, `starts off turns on when [level] < 20 turns off when
   * [level] > 80`, holds 1 while on and 0 while off: its rate is 0, and
   * `turns` says when it changes over.
   */
  | { kind: "stock"; start: Expr | null; rate: Expr; per: TimeUnit; turns?: { on: Expr; off: Expr } };

/** How a value over a span becomes one number; `total` adds it up over the time (its integral). */
export type SpanFunction = "min" | "max" | "avg" | "total";
/** An expression about a balance space's span. */
export type TimeExpr = Extract<Expr, { kind: "time" | "span" | "moment" | "when" }>;
export interface InstancesExpr {
  kind: "instances";
  scope: "focus" | "own";
}
export type StockExpr = Extract<Expr, { kind: "stock" }>;
export type FieldExpr = Extract<Expr, { kind: "field" }>;
export type CallExpr = Extract<Expr, { kind: "call" }>;
export type AggregateExpr = Extract<Expr, { kind: "aggregate" }>;
export type ShareExpr = Extract<Expr, { kind: "share" }>;
export type CompareExpr = Extract<Expr, { kind: "compare" }>;
export type QuantifiedExpr = Extract<Expr, { kind: "quantified" }>;
/** An expression that looks at related elements: at the end of its path, `[x]` reads them. */
export type PathExpr = AggregateExpr | ShareExpr | QuantifiedExpr;

export interface ReadOptions {
  /**
   * Values of related elements may be read: aggregates (`… of "relationship"`),
   * `share(…)` and phrases (`any of …`). A Derived Formula sees only its own element.
   */
  related?: boolean;
  /** A Stock's formula: `starts at … changes by … per h`. It may read related elements. */
  stock?: boolean;
  /** A number may have a unit: `[spacing] <= 500 m`. It is compared with the units of the attributes, and changes no value. */
  units?: boolean;
  /** `above [x]` may be read: a sheet's column stands in a row, below the levels before its own. */
  above?: boolean;
}

/** Why `above [x]` has no meaning outside a sheet. */
export const ABOVE_OUTSIDE = "above [x] reads a level above in the row of a sheet, so only a sheet's column can use it.";

/** How the formula of an attribute of this kind is read. */
export const readOptionsOf = (type: string | undefined): ReadOptions => ({ related: type === "related" || type === "stock", stock: type === "stock" });

const QUANTIFIER_WORDS: ReadonlyMap<string, Quantifier> = new Map([
  ["any", "any"],
  ["some", "any"],
  ["all", "all"],
  ["every", "all"],
  ["none", "none"],
  ["no", "none"],
]);
const FIELD_WORDS: ReadonlySet<string> = new Set<ElementField>(["name", "type", "description"]);
const INSTANCES_WORD = "instances";
const TRUTH_WORDS: ReadonlySet<string> = new Set<TruthWord>(["yes", "no", "true", "false"]);
/** `average` is accepted for `avg`. */
const FUNCTION_ALIASES: ReadonlyMap<string, string> = new Map([["average", "avg"]]);
const SPAN_FUNCTIONS: ReadonlySet<string> = new Set<SpanFunction>(["min", "max", "avg", "total"]);
const TOTAL_SIGNATURE = "total adds a value up over the time: total([flow] over time in h).";
const STOCK_SIGNATURE =
  "A Stock reads: starts at 100 changes by [inflow] - [outflow] per h. One that is on or off reads: starts off turns on when [level] < 20 turns off when [level] > 80.";
const BOUND_FUNCTIONS: ReadonlySet<string> = new Set(["lowest", "highest"]);
/** Words that only stand inside an aggregate or a phrase over related elements. */
const PATH_WORDS: ReadonlySet<string> = new Set(["of", "where", "all", "incoming", "outgoing", "along", "by"]);
/** Words that join or end a condition and cannot start a value. */
const JOINING_WORDS: ReadonlySet<string> = new Set(["and", "or", "not", "is", "contains", "has", "have"]);

const IF_SIGNATURE = 'if takes a condition and two values: if([shape] = "ring", 1, 2).';
const SHARE_SIGNATURE = 'share reads share(sum([attribute]) <= 240 along "relationship" by [share]); "by" can be left out.';
const DIVISOR_SIGNATURE =
  'divisor reads divisor([votes] of "relationship", 630, "sainte-lague"): the values, the total their rounded quotients add up to, and "sainte-lague" (for round) or "dhondt" (for floor).';
const COUNT_SIGNATURE =
  'count reads count(of "relationship"), or count([attribute]) for the options chosen in a multiselect attribute.';
const BOUND_SIGNATURE = (which: string) =>
  `${which}([attribute]) reads the ${which} value of a Number's range: write one attribute in square brackets, such as ${which}([consumption]).`;
const CONDITION_SHAPE = "A condition compares (for example [mass] > 5) or checks (for example [mass] is set).";
const IF_VALUES = 'if gives one of its two values, and a condition is not a value: if([shape] = "ring", 1, 2).';
const NO_TRUTH_RESULT =
  'A formula gives a number, a text or a date, not yes or no. For a text, write it in quotes: if([mass] > 5, "yes", "no").';
const PICK_SHAPE = 'After "for" comes the name of a list\'s entry in quotes, right after the attribute: [flow] for "NH3".';
const SHARE_LIMIT = "share compares a route's total with a number or own [attribute].";
const ALONG_ONE_WAY = 'along goes one way, or it would come back at every step: along "feeds", along incoming "feeds", along all outgoing or along all incoming.';
const ALONG_NO_LINK = 'link [x] reads the relationship to the next element, and along can go over several to reach one. Use of "relationship" for a single step.';
const PHRASE_PART = (word: string) =>
  `"${word}" belongs to a phrase over related elements, such as any of "consists of" ${word} …; several conditions after where or has go in parentheses: where (… and …).`;

/** The error for a text in quotes where a calculation needs a number. */
const textInCalculation = (text: string) =>
  new Error(
    `Text in quotes cannot be calculated with: ${quoteText(text)}. A text can only be what a formula gives, as in if([hardness] < 8.4, "soft", "hard").`,
  );

/** Where an expression is written, for what it must give and how its mistakes are worded. */
type Place = "formula" | "condition";

function read(text: string, tokens: FormulaToken[], place: Place, related: boolean, stock = false, units?: ReadonlyMap<number, string>, sheet = false): Expr {
  let position = 0;
  const peek = (offset = 0): FormulaToken | undefined => tokens[position + offset];
  const isSymbol = (token: FormulaToken | undefined, value: string) => token?.type === "symbol" && token.value === value;
  const wordOf = (token: FormulaToken | undefined) => (token?.type === "name" ? token.value.toLowerCase() : "");
  const isWord = (token: FormulaToken | undefined, word: string) => wordOf(token) === word;
  const written = (token: FormulaToken) => text.slice(token.start, token.end);
  const incomplete = place === "condition" ? "The condition is incomplete." : "Formula is incomplete.";
  /** The mistake of a value that does not come: after what it is missing, when something stands before it. */
  const missingAfter = (before: FormulaToken | undefined) =>
    new Error(before ? `${incomplete.slice(0, -1)}: something is missing after "${written(before)}".` : incomplete);
  const expectClose = () => {
    if (!isSymbol(tokens[position++], ")")) throw new Error("Mismatched parentheses.");
  };
  const needsRelated = () => {
    if (!related) throw new Error(RELATED_ONLY_MESSAGE);
  };
  /** `[mass]`, or `[flow] for "NH3"`; `position` is after the square brackets. */
  const referenceOf = (token: FormulaToken & { type: "reference" }, scope: ReferenceScope): ReferenceExpr => {
    const reference: ReferenceExpr = { kind: "reference", scope, name: token.value, start: token.start, end: token.end };
    if (!isWord(peek(), "for")) return reference;
    position += 1;
    const entry = tokens[position++];
    if (entry?.type !== "string" || !entry.value.trim()) throw new Error(PICK_SHAPE);
    return { ...reference, picked: { entry: entry.value.trim(), start: entry.start, end: entry.end } };
  };

  /** Which related elements: what follows `of` or `along`. */
  const selector = (after: "of" | "along" = "of"): RelatedSelector => {
    if (isWord(peek(), "all")) {
      position += 1;
      if (isWord(peek(), "outgoing") || isWord(peek(), "incoming")) {
        return { direction: wordOf(tokens[position++]) as "outgoing" | "incoming", relationship: null };
      }
      return { direction: "both", relationship: null };
    }
    let direction: RelatedSelector["direction"] = "outgoing";
    if (isWord(peek(), "incoming") || isWord(peek(), "outgoing")) {
      direction = wordOf(tokens[position++]) as "outgoing" | "incoming";
    }
    const name = tokens[position++];
    if (name?.type !== "string" || !name.value.trim()) {
      throw new Error(`After "${after}" comes a relationship's name in quotes, for example ${after} "consists of", or all${after === "along" ? " outgoing" : ""}.`);
    }
    return { direction, relationship: name.value.trim(), start: name.start, end: name.end };
  };

  /** The related elements an aggregate or a phrase looks at, from "of" (the next ones) or "along" (however many steps away) on. */
  const reach = (): RelatedSelector => {
    if (!isWord(tokens[position++], "along")) return selector();
    const found = selector("along");
    if (found.direction === "both") throw new Error(ALONG_ONE_WAY);
    return { ...found, along: true };
  };
  const startsReach = (token: FormulaToken | undefined) => isWord(token, "of") || isWord(token, "along");
  /** Along several steps there is no one relationship to read (`parts`: what is read on the elements reached). */
  const assertNoLink = (step: Step, parts: Array<Expr | null>) => {
    if (step.selector.along && parts.some((part) => part && frameReferences(part).some(({ scope }) => scope === "link"))) throw new Error(ALONG_NO_LINK);
  };

  /** How two steps are written, for who wrote `of … of …`; `position` is at the second "of". */
  const twoSteps = (fn: PathFunction, value: Expr | null, first: Step): string => {
    // An element that several of the steps in between lead to would count for each of them.
    if (first.selector.along || isWord(peek(), "along")) return "Follow one relationship here, and give the elements in between a Related Formula for the other.";
    position += 1;
    let second: RelatedSelector | null = null;
    try {
      second = selector();
    } catch {
      // The advice then goes without the second relationship's name.
    }
    // Adding up, the lowest and the highest of all are those of the parts; an average or a list of all is not.
    const nests = fn === "sum" || fn === "count" || fn === "min" || fn === "max" || fn === "only";
    if (!nests || !second || first.where) {
      return `Give the elements in between a Related Formula that ${fn === "count" ? "counts" : "takes"} the first step, and ${fn === "count" ? "add it up" : `${fn} that`} here.`;
    }
    const inner = `${fn}(${value ? `${printExpression(value)} ` : ""}of ${printSelector(first.selector)})`;
    return `For two steps, write one aggregate inside the other, the inner one is taken on each element the outer one reaches: ${fn === "count" ? "sum" : fn}(${inner} of ${printSelector(second)}). Or give the elements in between a Related Formula for the first step.`;
  };

  /** A time unit after `in` or `per`, or null when the word is not there. */
  const unitAfter = (word: "in" | "per"): TimeUnit | null => {
    if (!isWord(peek(), word)) return null;
    position += 1;
    const unit = timeUnitOf(wordOf(tokens[position++]));
    if (!unit) throw new Error(`After "${word}" comes a unit of time: ${TIME_UNIT_KEYS.join(", ")}.`);
    return unit;
  };

  /** The rest of max([level] over time), from "over" to its closing parenthesis. */
  const overTime = (fn: string, value: Expr): Expr => {
    position += 1; // "over"
    if (!isWord(tokens[position++], "time")) throw new Error('After "over" comes time: max([level] over time).');
    if (!SPAN_FUNCTIONS.has(fn)) {
      throw new Error(`${fn} does not go over time; min, max, avg and total do.${fn === "sum" ? ` ${TOTAL_SIGNATURE}` : ""}`);
    }
    const unit = unitAfter("in");
    if (unit && fn !== "total") throw new Error(`Only total takes a unit of time: ${fn}(… over time) is in the value's own unit.`);
    expectClose();
    return { kind: "span", fn: fn as SpanFunction, value, unit };
  };

  /** The rest of an aggregate, from "of" to its closing parenthesis. */
  const aggregate = (fn: PathFunction, value: Expr | null): Expr => {
    needsRelated();
    if (!startsReach(peek())) {
      throw new Error(fn === "count" ? COUNT_SIGNATURE : `${fn} over related elements reads ${fn}([attribute] of "relationship").`);
    }
    const step: Step = { selector: reach(), where: null };
    if (isWord(peek(), "where")) {
      position += 1;
      step.where = expression();
    }
    assertNoLink(step, [value, step.where]);
    if (startsReach(peek())) {
      // sum([x] of "made by" of "contains"): two steps (#183).
      throw new Error(`An aggregate follows one relationship only, not "of … of …". ${twoSteps(fn, value, step)}`);
    }
    if (fn === "divisor") {
      // divisor([votes] of "contests", 630, "sainte-lague"): the total and the method follow.
      if (!isSymbol(tokens[position++], ",") || isSymbol(peek(), ")")) throw new Error(DIVISOR_SIGNATURE);
      const total = sum();
      if (!isSymbol(tokens[position++], ",")) throw new Error(DIVISOR_SIGNATURE);
      const written = tokens[position++];
      const method = written?.type === "string" ? divisorMethod(written.value) : null;
      if (!method || !isSymbol(tokens[position++], ")")) throw new Error(DIVISOR_SIGNATURE);
      return { kind: "aggregate", fn, value, path: [step], sharesOut: { total, method } };
    }
    if (!isSymbol(peek(), ")")) {
      throw new Error(isSymbol(peek(), ",") ? "An aggregate takes one value: sum([attribute] of …)." : "Mismatched parentheses.");
    }
    position += 1;
    return { kind: "aggregate", fn, value, path: [step] };
  };

  /** share(sum([duration]) <= 240 along "followed by" by [share]), from after its opening parenthesis. */
  const share = (): Expr => {
    needsRelated();
    if (!isWord(tokens[position++], "sum") || !isSymbol(tokens[position++], "(")) throw new Error(SHARE_SIGNATURE);
    const value = sum();
    expectClose();
    const symbol = tokens[position++];
    const operator = symbol?.type === "symbol" ? COMPARISON_SYMBOLS[symbol.value] : undefined;
    if (!operator || !(ROUTE_OPERATORS as readonly string[]).includes(operator)) {
      throw new Error(`share compares a route's total with =, !=, <, >, <= or >=. ${SHARE_SIGNATURE}`);
    }
    if (isWord(peek(), "along")) throw new Error(SHARE_LIMIT);
    const limit = sum();
    if (limit.kind === "text") throw new Error(SHARE_LIMIT);
    if (!isWord(tokens[position++], "along")) throw new Error(SHARE_SIGNATURE);
    if (isWord(peek(), "all")) throw new Error('A route follows one relationship: along "followed by", or along incoming "followed by".');
    const step: Step = { selector: selector(), where: null };
    let by: ReferenceExpr | null = null;
    if (isWord(peek(), "by")) {
      position += 1;
      const reference = tokens[position++];
      if (reference?.type !== "reference") throw new Error("After by comes the attribute that holds a branch's share: by [share].");
      by = referenceOf(reference, "focus");
    }
    if (!isSymbol(peek(), ")")) throw new Error(SHARE_SIGNATURE);
    position += 1;
    return { kind: "share", value, operator: operator as RouteOperator, limit, path: [step], by };
  };

  /** any of "consists of" where … has …, from "of" (or "along") on. */
  const quantified = (quantifier: Quantifier): Expr => {
    needsRelated();
    const step: Step = { selector: reach(), where: null };
    if (isWord(peek(), "where")) {
      position += 1;
      step.where = not();
    }
    let has: Expr | null = null;
    if (isWord(peek(), "has") || isWord(peek(), "have")) {
      position += 1;
      has = not();
    }
    assertNoLink(step, [step.where, has]);
    return { kind: "quantified", quantifier, path: [step], has };
  };

  /** A function call or an aggregate, from its name on. */
  const named = (token: FormulaToken & { type: "name" }): Expr => {
    const lower = token.value.toLowerCase();
    // own [mass], own name: the element the formula or rule belongs to.
    if (lower === "own") {
      const next = peek();
      if (next?.type === "reference") {
        position += 1;
        return referenceOf(next, "own");
      }
      if (FIELD_WORDS.has(wordOf(next)) && !isSymbol(peek(1), "(")) {
        position += 1;
        return { kind: "field", scope: "own", field: wordOf(next) as ElementField };
      }
      if (isWord(next, INSTANCES_WORD) && !isSymbol(peek(1), "(")) {
        needsRelated();
        position += 1;
        return { kind: "instances", scope: "own" };
      }
      throw new Error("After own comes an attribute in square brackets, name, type, description or instances: own [mass].");
    }
    // source [level], target [level], link [share]: a relationship's ends, and the relationship followed.
    if (lower === "source" || lower === "target" || lower === "link") {
      const next = peek();
      if (next?.type === "reference") {
        position += 1;
        return referenceOf(next, lower);
      }
      if (!isSymbol(next, "(")) throw new Error(`After ${lower} comes an attribute in square brackets: ${lower} [mass].`);
    }
    // above [severity]: the nearest level above in a sheet's row that has it.
    if (lower === "above") {
      const next = peek();
      if (!sheet) throw new Error(ABOVE_OUTSIDE);
      if (next?.type !== "reference") throw new Error("After above comes an attribute in square brackets: above [severity].");
      position += 1;
      return referenceOf(next, "above");
    }
    // any of "consists of" …: a condition over related elements.
    const quantifier = QUANTIFIER_WORDS.get(lower);
    if (quantifier && startsReach(peek())) return quantified(quantifier);
    const called = isSymbol(peek(), "(");
    // time, time in h, time when [level] < 5: a balance space's span.
    if (lower === "time" && !called) {
      const unit = unitAfter("in");
      if (!isWord(peek(), "when")) return { kind: "time", unit };
      position += 1;
      return { kind: "when", condition: not(), unit };
    }
    if (lower === "total") {
      if (!called) throw new Error(TOTAL_SIGNATURE);
      position += 1;
      const value = expression();
      if (!isWord(peek(), "over")) throw new Error(`${TOTAL_SIGNATURE} To add up related elements, write sum([attribute] of "relationship").`);
      return overTime("total", value);
    }
    if (FIELD_WORDS.has(lower) && !called) return { kind: "field", scope: "focus", field: lower as ElementField };
    if (lower === INSTANCES_WORD && !called) {
      needsRelated();
      return { kind: "instances", scope: "focus" };
    }
    if (TRUTH_WORDS.has(lower) && !called) return { kind: "truth", value: lower as TruthWord };
    if (lower === "if") {
      if (!called) throw new Error(`"${token.value}" needs its values in parentheses: ${IF_SIGNATURE}`);
      position += 1;
      if (isSymbol(peek(), ")")) throw new Error(IF_SIGNATURE);
      const condition = expression();
      if (!isSymbol(tokens[position++], ",")) throw new Error(IF_SIGNATURE);
      const then = expression();
      if (!isSymbol(tokens[position++], ",")) throw new Error(IF_SIGNATURE);
      const otherwise = expression();
      if (isSymbol(peek(), ",")) throw new Error(IF_SIGNATURE);
      expectClose();
      return { kind: "if", condition, then, otherwise };
    }
    // pi and today need no parentheses (#175).
    if ((lower === "pi" || lower === "today") && !called) return { kind: "call", name: lower, args: [] };
    if (lower === "share") {
      if (!called) throw new Error(SHARE_SIGNATURE);
      position += 1;
      return share();
    }
    const fnName = FUNCTION_ALIASES.get(lower) ?? lower;
    const isAggregate = fnName !== "share" && (AGGREGATE_FUNCTIONS as readonly string[]).includes(fnName);
    const isBound = BOUND_FUNCTIONS.has(fnName);
    const fn = Object.hasOwn(FORMULA_FUNCTIONS, fnName) ? FORMULA_FUNCTIONS[fnName] : undefined;
    if (!fn && !isAggregate && !isBound) {
      if (PATH_WORDS.has(lower)) {
        throw new Error(related ? `"${token.value}" belongs inside an aggregate such as sum([attribute] of "relationship").` : RELATED_ONLY_MESSAGE);
      }
      if (JOINING_WORDS.has(lower)) throw new Error(`Something is missing before "${token.value}".`);
      if (called) {
        throw new Error(
          `Unknown function "${token.value}". Functions: ${Object.keys(FORMULA_FUNCTIONS).join(", ")}${related ? ", count" : ""}. Attributes go in square brackets.`,
        );
      }
      throw new Error(`"${token.value}": attributes go in square brackets ([${token.value}]), texts in quotes ("${token.value}").`);
    }
    if (fnName === "divisor" && !called) throw new Error(DIVISOR_SIGNATURE);
    const signature = fn ? fn.signature : isBound ? `${fnName}([attribute])` : `${fnName}([attribute] of "relationship")`;
    if (!called) throw new Error(`"${token.value}" needs its values in parentheses: ${signature}.`);
    position += 1;
    // count(of "consists of"): counts related elements, without a value.
    if (isAggregate && startsReach(peek())) {
      if (fnName !== "count") throw new Error(`${fnName} needs a value before "${wordOf(peek())}": ${fnName}([attribute] of …).`);
      return aggregate("count", null);
    }
    const args: Expr[] = [];
    if (!isSymbol(peek(), ")")) {
      args.push(expression());
      // max([level] over time): the value over a balance space's span.
      if (isWord(peek(), "over")) return overTime(fnName, args[0]);
      // sum([mass] of "consists of"): the value is followed by "of".
      if (isAggregate && startsReach(peek())) {
        if (fnName === "count") throw new Error(COUNT_SIGNATURE);
        return aggregate(fnName as PathFunction, args[0]);
      }
      while (isSymbol(peek(), ",")) {
        position += 1;
        args.push(expression());
      }
    }
    expectClose();
    if (fnName === "count") {
      // count([zones]): the options chosen in a multiselect attribute (#148).
      if (args.length !== 1 || args[0].kind !== "reference") throw new Error(COUNT_SIGNATURE);
      return { kind: "call", name: "count", args };
    }
    if (isBound) {
      // lowest([consumption]), highest([consumption]): a bound of a Number's range.
      if (args.length !== 1 || args[0].kind !== "reference") throw new Error(BOUND_SIGNATURE(fnName));
      return { kind: "call", name: fnName, args };
    }
    if (fnName === "divisor") throw new Error(related ? DIVISOR_SIGNATURE : RELATED_ONLY_MESSAGE);
    if (!fn) throw new Error(`${fnName} over related elements reads ${fnName}([attribute] of "relationship").`);
    if (args.length < fn.minArgs || args.length > fn.maxArgs) throw new Error(`${token.value} takes ${fn.signature}.`);
    return { kind: "call", name: fnName, args };
  };

  const primary = (): Expr => {
    const before = tokens[position - 1];
    const token = tokens[position++];
    if (!token) throw missingAfter(before);
    if (token.type === "number") {
      const unit = units?.get(token.start);
      return { kind: "number", value: token.value, ...(unit ? { unit } : {}) };
    }
    if (token.type === "reference") return referenceOf(token, "focus");
    if (token.type === "string") return { kind: "text", value: token.value, start: token.start, end: token.end };
    if (token.type === "name") return named(token);
    if (isSymbol(token, "(")) {
      const inner = expression();
      expectClose();
      return inner;
    }
    if (isSymbol(token, ")")) {
      if (position === 1) throw new Error("Mismatched parentheses.");
      throw missingAfter(before);
    }
    if (isSymbol(token, ",")) throw new Error("A comma only separates the values of a function.");
    throw new Error(`Something is missing before "${written(token)}".`);
  };
  // A minus in front of a value: "-3", "2 * -3", "-[mass]". It binds less
  // tightly than ^, as in mathematics: -2 ^ 2 is -4.
  const unary = (): Expr => {
    if (isSymbol(peek(), "-")) {
      position += 1;
      return { kind: "negate", operand: unary() };
    }
    return power();
  };
  // x ^ y, read from the right: 2 ^ 3 ^ 2 is 2 ^ 9. The exponent may have a minus: 2 ^ -1.
  const power = (): Expr => {
    let base = primary();
    // [level] at 6 h, [level] at end: at one moment of a balance space's span.
    if (isWord(peek(), "at")) {
      position += 1;
      const word = wordOf(peek());
      if (word === "start" || word === "end") {
        position += 1;
        base = { kind: "moment", value: base, at: word, unit: null };
      } else {
        const at = primary();
        const unit = timeUnitOf(wordOf(peek())) ?? null;
        if (unit) position += 1;
        base = { kind: "moment", value: base, at, unit };
      }
    }
    if (!isSymbol(peek(), "^")) return base;
    position += 1;
    return { kind: "binary", operator: "^", left: base, right: unary() };
  };
  const product = (): Expr => {
    let node = unary();
    while (isSymbol(peek(), "*") || isSymbol(peek(), "/")) {
      const operator = (tokens[position++] as { value: "*" | "/" }).value;
      node = { kind: "binary", operator, left: node, right: unary() };
    }
    return node;
  };
  const sum = (): Expr => {
    let node = product();
    while (isSymbol(peek(), "+") || isSymbol(peek(), "-")) {
      const operator = (tokens[position++] as { value: "+" | "-" }).value;
      node = { kind: "binary", operator, left: node, right: product() };
    }
    return node;
  };
  const comparison = (): Expr => {
    const left = sum();
    if (isWord(peek(), "is")) {
      position += 1;
      const negated = isWord(peek(), "not");
      if (negated) position += 1;
      const word = tokens[position++];
      if (isWord(word, "set")) return { kind: "compare", operator: negated ? "missing" : "exists", left, right: null };
      if (!negated && (isWord(word, "true") || isWord(word, "false"))) {
        return { kind: "compare", operator: isWord(word, "true") ? "is-true" : "is-false", left, right: null };
      }
      throw new Error('Write "is set", "is not set", "is true" or "is false".');
    }
    if (isWord(peek(), "contains")) {
      position += 1;
      return { kind: "compare", operator: "contains", left, right: sum() };
    }
    const symbol = peek();
    const operator = symbol?.type === "symbol" ? COMPARISON_SYMBOLS[symbol.value] : undefined;
    if (!operator) return left;
    position += 1;
    return { kind: "compare", operator, left, right: sum() };
  };
  function not(): Expr {
    if (isWord(peek(), "not")) {
      position += 1;
      return { kind: "not", operand: not() };
    }
    return comparison();
  }
  const and = (): Expr => {
    let node = not();
    while (isWord(peek(), "and")) {
      position += 1;
      node = { kind: "and", left: node, right: not() };
    }
    return node;
  };
  function expression(): Expr {
    let node = and();
    while (isWord(peek(), "or")) {
      position += 1;
      node = { kind: "or", left: node, right: and() };
    }
    return node;
  }

  /** `turns on when … turns off when …`, in either order. */
  function switchAfter(on: boolean): Expr {
    const conditions: { on?: Expr; off?: Expr } = {};
    while (peek()) {
      const to = isWord(peek(1), "on") ? "on" : isWord(peek(1), "off") ? "off" : null;
      if (!isWord(peek(), "turns") || !to || !isWord(peek(2), "when") || conditions[to]) {
        if (conditions.on && conditions.off) break;
        throw new Error(STOCK_SIGNATURE);
      }
      position += 3;
      conditions[to] = expression();
    }
    if (!conditions.on || !conditions.off) throw new Error(STOCK_SIGNATURE);
    return {
      kind: "stock",
      start: { kind: "number", value: on ? 1 : 0 },
      rate: { kind: "number", value: 0 },
      per: "s",
      turns: { on: conditions.on, off: conditions.off },
    };
  }

  let node: Expr;
  if (stock) {
    const word = (expected: string) => {
      if (!isWord(tokens[position++], expected)) throw new Error(STOCK_SIGNATURE);
    };
    word("starts");
    if (isWord(peek(), "on") || isWord(peek(), "off")) {
      node = switchAfter(isWord(tokens[position++], "on"));
    } else {
      word("at");
      let start: Expr | null = null;
      if (isWord(peek(), "steady")) position += 1;
      else start = expression();
      word("changes");
      word("by");
      const rate = expression();
      const per = unitAfter("per");
      if (!per) throw new Error(`A Stock's rate says per what time it is: … per h (${TIME_UNIT_KEYS.join(", ")}).`);
      node = { kind: "stock", start, rate, per };
    }
  } else {
    if (isWord(peek(), "starts") && (isWord(peek(1), "at") || isWord(peek(2), "turns"))) throw new Error('"starts at … changes by …" belongs to an attribute of the kind Stock.');
    node = expression();
  }
  const rest = peek();
  if (rest) {
    if (isSymbol(rest, ")")) throw new Error("Mismatched parentheses.");
    if (isSymbol(rest, ",")) throw new Error("A comma only separates the values of a function.");
    if (isWord(rest, "has") || isWord(rest, "have") || (place === "condition" && isWord(rest, "where"))) {
      throw new Error(PHRASE_PART(written(rest)));
    }
    if (PATH_WORDS.has(wordOf(rest))) {
      throw new Error(related ? `"${written(rest)}" belongs inside an aggregate such as sum([attribute] of "relationship").` : RELATED_ONLY_MESSAGE);
    }
    // What stands before it: a finished condition (then and / or is missing), or a value not compared yet.
    let last = node;
    while (last.kind === "and" || last.kind === "or" || last.kind === "not") last = last.kind === "not" ? last.operand : last.right;
    if (expressionGives(last) === "truth") throw new Error(`Unexpected "${written(rest)}": combine conditions with and / or.`);
    if (place === "condition") {
      throw new Error(`Unexpected "${written(rest)}": compare with =, !=, <, >, <=, >=, contains, or write is set / is true.`);
    }
    throw new Error(incomplete);
  }
  return node;
}

/**
 * What an expression gives: yes or no (`truth`), a number, text or date
 * (`value`), or `either` for an attribute, whose value may be a yes/no.
 */
export type Gives = "truth" | "value" | "either";

export function expressionGives(node: Expr): Gives {
  switch (node.kind) {
    case "truth":
    case "compare":
    case "and":
    case "or":
    case "not":
    case "quantified":
      return "truth";
    case "reference":
      return "either";
    default:
      return "value";
  }
}

/**
 * Where a part of an expression stands, for what it may be there: what a
 * formula gives (`result`), a value that is calculated with (`number`), one
 * side of a comparison (`operand`), or a condition (`truth`).
 */
type Position = "result" | "number" | "operand" | "truth";

/**
 * Checks that every part gives what its place needs: a calculation takes no
 * yes/no and no text (a date in quotes aside), a condition is no bare value
 * (a yes/no attribute aside), and a text in quotes only stands where it is
 * what the formula gives or what a comparison compares with. Throws an Error
 * that says what is wrong.
 */
function check(node: Expr, at: Position): void {
  switch (node.kind) {
    case "text":
      // A date in quotes calculates as a date: ("2026-12-13" - [launch date]) / 365.25 (#175).
      if (at === "number" && !dateText(node.value)) throw textInCalculation(node.value);
      break;
    case "field":
      if (at === "number") throw new Error(`An element's ${node.field} is a text and cannot be calculated with.`);
      break;
    case "negate":
      check(node.operand, "number");
      break;
    case "binary":
      check(node.left, "number");
      check(node.right, "number");
      break;
    case "call": {
      // ifempty gives one of its values as it is; every other function calculates with them.
      const inner = node.name === "ifempty" && at !== "number" ? "result" : "number";
      // lookup, interpolate and step take a table first; a text is looked up, or names a column (#222).
      const table = isTableFunction(node.name);
      node.args.forEach((arg, index) => check(arg, table && (index === 0 || node.name === "lookup" || arg.kind === "text") ? "result" : inner));
      break;
    }
    case "if":
      check(node.condition, "truth");
      for (const branch of [node.then, node.otherwise]) {
        if (branch.kind === "truth") throw new Error(NO_TRUTH_RESULT);
        if (expressionGives(branch) === "truth") throw new Error(IF_VALUES);
        check(branch, at === "number" ? "number" : "result");
      }
      break;
    case "aggregate":
      // list and only take a value as it is, so also an element's name: list(name of "at berth").
      if (node.value && !(node.value.kind === "field" && (node.fn === "list" || node.fn === "only"))) check(node.value, "number");
      if (node.sharesOut) check(node.sharesOut.total, "number");
      for (const step of node.path) if (step.where) check(step.where, "truth");
      break;
    case "share":
      check(node.value, "number");
      check(node.limit, "number");
      break;
    case "compare":
      check(node.left, "operand");
      if (node.right) check(node.right, "operand");
      break;
    case "and":
    case "or":
      check(node.left, "truth");
      check(node.right, "truth");
      break;
    case "not":
      check(node.operand, "truth");
      break;
    case "quantified":
      for (const step of node.path) if (step.where) check(step.where, "truth");
      if (node.has) check(node.has, "truth");
      break;
    case "span":
      check(node.value, "number");
      break;
    case "moment":
      check(node.value, at === "number" ? "number" : "result");
      if (typeof node.at !== "string") check(node.at, "number");
      break;
    case "when":
      check(node.condition, "truth");
      break;
    case "stock":
      if (node.start) check(node.start, "number");
      check(node.rate, "number");
      if (node.turns) {
        check(node.turns.on, "truth");
        check(node.turns.off, "truth");
      }
      break;
    default:
      break;
  }
  const gives = expressionGives(node);
  // yes and no are what a comparison compares with: [released] = yes.
  const isAsked = gives === "truth" && node.kind !== "truth";
  switch (at) {
    case "truth":
      // An attribute alone is a condition when it holds yes or no: [released] and [mass] < 5.
      if (!isAsked && node.kind !== "reference") throw new Error(CONDITION_SHAPE);
      break;
    case "number":
      if (gives === "truth") throw new Error("Yes or no cannot be calculated with. To turn a condition into a number, write if(…, 1, 0).");
      break;
    case "operand":
      if (isAsked) {
        throw new Error(
          node.kind === "quantified"
            ? `"${node.quantifier} of …" is a condition of its own and cannot be compared.`
            : "A condition is yes or no by itself and cannot be compared again.",
        );
      }
      break;
    case "result":
      if (node.kind === "truth") throw new Error(NO_TRUTH_RESULT);
      if (isAsked) {
        const what = node.kind === "compare" && node.right ? `"${conditionOperatorText(node.operator)}" compares values` : "A condition stands";
        throw new Error(`${what} only in a condition: after where, or in if(…). For example if([shape] = "ring", 1, 2).`);
      }
      break;
  }
}

/**
 * Reads a formula: an expression that gives a value (a number, a text or a
 * date). Throws an Error that says what is wrong.
 */
export function readFormula(text: string, options: ReadOptions = {}): Expr {
  const tokens = tokenizeFormula(text);
  if (tokens.length === 0) throw new Error("Formula is required.");
  const node = read(text, tokens, "formula", options.related ?? false, options.stock, undefined, options.above);
  check(node, "result");
  return node;
}

/** What can stand after a number and is no unit. */
const NOT_A_UNIT: ReadonlySet<string> = new Set([...Array.from(JOINING_WORDS), ...Array.from(PATH_WORDS), "over", "at", "in", "per", "for"]);

/**
 * The units written after numbers (`500 m`, `3.5 W/m²K`), by where their
 * number starts, and the text with spaces in their place, so that everything
 * else in it stays where it was. A time after `at` belongs to that moment.
 */
function takeUnits(text: string): { rest: string; found: Map<number, string> } {
  const found = new Map<number, string>();
  // An unclosed bracket or quote takes the rest: it is looked for once, and reported when the text is read.
  const pieces = /\[[^\]]*(?:\]|$)|"[^"]*(?:"|$)|“[^”]*(?:”|$)|„[^“”]*(?:[“”]|$)|[A-Za-z_][A-Za-z0-9_]*|(\d+(?:\.\d+)?|\.\d+)(\s*)([^\s\d()[\],<>=!"“„^*+-][^\s()[\],<>=!"“„*+]*)?/g;
  let before = "";
  const rest = text.replace(pieces, (piece: string, number: string | undefined, space: string, unit: string | undefined, start: number) => {
    const isTime = before === "at";
    before = piece.toLowerCase();
    if (number === undefined || !unit || isTime || unit.startsWith("/") || NOT_A_UNIT.has(unit.toLowerCase()) || !parseUnit(unit)) return piece;
    found.set(start, unit);
    return `${number}${space}${" ".repeat(unit.length)}`;
  });
  return { rest, found };
}

/**
 * Reads a condition: an expression that gives yes or no, as a model rule
 * holds and as `where`, `has` and `if(…)` take. Empty text is no condition
 * (null). Throws an Error that says what is wrong.
 */
export function readCondition(text: string, options: ReadOptions = {}): Expr | null {
  const units = options.units ? takeUnits(text) : null;
  const tokens = tokenizeFormula(units?.rest ?? text);
  if (tokens.length === 0) return null;
  const node = read(text, tokens, "condition", options.related ?? true, false, units?.found);
  check(node, "truth");
  return node;
}

const PRECEDENCE: Record<string, number> = { "+": 1, "-": 1, "*": 2, "/": 2, "^": 4 };

const chainOf = (node: Expr, kind: "and" | "or"): Expr[] =>
  node.kind === kind ? [...chainOf(node.left, kind), ...chainOf(node.right, kind)] : [node];

/**
 * An expression as written, from its structure: reading the text again gives
 * the same structure. Conditions joined by `and` (or by `or`) print as one
 * chain, which reads back grouped from the left whatever its grouping was;
 * an `or` inside an `and`, anything joined under `not`, and several
 * conditions after `where` or `has` of a phrase keep their parentheses.
 */
export function printExpression(node: Expr): string {
  /**
   * `parent`: what the condition stands in; `part`: directly after where or
   * has of a phrase. `open`: a where or has that follows would be read as
   * this condition's, so a phrase here needs parentheses.
   */
  const condition = (current: Expr, parent: "top" | "and" | "or" | "not" | "part", open = parent === "part"): string => {
    switch (current.kind) {
      case "and":
      case "or": {
        const text = chainOf(current, current.kind)
          .map((item) => condition(item, current.kind as "and" | "or"))
          .join(` ${current.kind} `);
        const wrap = parent === "not" || parent === "part" || (parent === "and" && current.kind === "or");
        return wrap ? `(${text})` : text;
      }
      case "not":
        return `not ${condition(current.operand, "not", open)}`;
      case "compare": {
        const operator = conditionOperatorText(current.operator);
        return current.right ? `${operand(current.left)} ${operator} ${operand(current.right)}` : `${operand(current.left)} ${operator}`;
      }
      case "quantified": {
        const [step] = current.path;
        const parts = [`${current.quantifier} ${printReach(step.selector)}`];
        if (step.where) parts.push(`where ${condition(step.where, "part")}`);
        if (current.has) parts.push(`${current.quantifier === "all" ? "have" : "has"} ${condition(current.has, "part")}`);
        return open ? `(${parts.join(" ")})` : parts.join(" ");
      }
      default:
        return value(current);
    }
  };
  /** One side of a comparison: a condition there keeps its parentheses. */
  const operand = (current: Expr) => (isCondition(current) ? `(${condition(current, "top")})` : value(current));
  const value = (current: Expr, context = 0, right = false): string => {
    switch (current.kind) {
      case "number":
        return `${numberLiteral(current.value)}${current.unit ? ` ${current.unit}` : ""}`;
      case "text":
        return quoteText(current.value);
      case "truth":
        return current.value;
      case "reference":
        return `${current.scope === "focus" ? "" : `${current.scope} `}[${current.name}]${current.picked ? ` for ${quoteText(current.picked.entry)}` : ""}`;
      case "field":
        return current.scope === "own" ? `own ${current.field}` : current.field;
      case "instances":
        return current.scope === "own" ? `own ${INSTANCES_WORD}` : INSTANCES_WORD;
      case "negate": {
        const text = `-${value(current.operand, 3)}`;
        // (-2) ^ 2 keeps its parentheses: -2 ^ 2 is -(2 ^ 2).
        return context >= 4 && !right ? `(${text})` : text;
      }
      case "binary": {
        const own = PRECEDENCE[current.operator];
        const text = `${value(current.left, own)} ${current.operator} ${value(current.right, own, true)}`;
        // a - (b - c) and a / (b * c) keep their parentheses; ^ reads from the right, so (a ^ b) ^ c does.
        const rightToLeft = current.operator === "^";
        return own < context || (own === context && right !== rightToLeft) ? `(${text})` : text;
      }
      case "call":
        return `${current.name}(${current.args.map((arg) => condition(arg, "top")).join(", ")})`;
      case "if":
        return `if(${condition(current.condition, "top")}, ${condition(current.then, "top")}, ${condition(current.otherwise, "top")})`;
      case "aggregate": {
        const [step] = current.path;
        const given = current.value ? `${condition(current.value, "top")} ` : "";
        const where = step.where ? ` where ${condition(step.where, "top")}` : "";
        const sharesOut = current.sharesOut ? `, ${value(current.sharesOut.total)}, ${quoteText(current.sharesOut.method)}` : "";
        return `${current.fn}(${given}${printReach(step.selector)}${where}${sharesOut})`;
      }
      case "share": {
        const [step] = current.path;
        const by = current.by ? ` by ${value(current.by)}` : "";
        return `share(sum(${value(current.value)}) ${conditionOperatorText(current.operator)} ${value(current.limit)} along ${printSelector(step.selector)}${by})`;
      }
      case "time":
        return current.unit ? `time in ${current.unit}` : "time";
      case "span":
        return `${current.fn}(${condition(current.value, "top")} over time${current.unit ? ` in ${current.unit}` : ""})`;
      case "moment": {
        const at = typeof current.at === "string" ? current.at : `${value(current.at, 9)}${current.unit ? ` ${current.unit}` : ""}`;
        const text = `${value(current.value, 9)} at ${at}`;
        return context >= 4 ? `(${text})` : text;
      }
      case "when": {
        // Its condition would go on into what follows.
        const text = `time${current.unit ? ` in ${current.unit}` : ""} when ${condition(current.condition, "not")}`;
        return context > 0 ? `(${text})` : text;
      }
      case "stock":
        if (current.turns) {
          const starts = current.start?.kind === "number" && current.start.value === 1 ? "on" : "off";
          return `starts ${starts} turns on when ${condition(current.turns.on, "top")} turns off when ${condition(current.turns.off, "top")}`;
        }
        return `starts at ${current.start ? condition(current.start, "top") : "steady"} changes by ${condition(current.rate, "top")} per ${current.per}`;
      default:
        // A condition where a value stands.
        return `(${condition(current, "top")})`;
    }
  };
  return condition(node, "top");
}

const isCondition = (node: Expr) =>
  node.kind === "compare" || node.kind === "and" || node.kind === "or" || node.kind === "not" || node.kind === "quantified";

/**
 * The value a number, a text in quotes or yes/no stands for, as text; null
 * for anything that is read or calculated.
 */
export function literalValue(node: Expr | null): string | null {
  if (!node) return null;
  if (node.kind === "text" || node.kind === "truth") return node.value;
  if (node.kind === "number") return numberLiteral(node.value);
  if (node.kind === "negate" && node.operand.kind === "number") return numberLiteral(-node.operand.value);
  return null;
}

/**
 * The references an expression reads on the element it is calculated for,
 * in the order they are written: those outside every aggregate, share and
 * phrase over related elements. Inside one of those, `[x]` reads a related
 * element. `look` can put other expressions in the place of a call's values,
 * and is shown each aggregate, share and phrase that is passed by.
 */
export function frameReferences(node: Expr, look?: { values?(call: CallExpr): Expr[] | null; path?(path: PathExpr): void }): ReferenceExpr[] {
  const found: ReferenceExpr[] = [];
  const visit = (current: Expr): void => {
    switch (current.kind) {
      case "reference":
        found.push(current);
        return;
      case "negate":
      case "not":
        visit(current.operand);
        return;
      case "binary":
      case "and":
      case "or":
        visit(current.left);
        visit(current.right);
        return;
      case "compare":
        visit(current.left);
        if (current.right) visit(current.right);
        return;
      case "call":
        (look?.values?.(current) ?? current.args).forEach(visit);
        return;
      case "aggregate":
      case "share":
      case "quantified":
        look?.path?.(current);
        return;
      case "if":
        visit(current.condition);
        visit(current.then);
        visit(current.otherwise);
        return;
      case "span":
        visit(current.value);
        return;
      case "moment":
        visit(current.value);
        if (typeof current.at !== "string") visit(current.at);
        return;
      case "when":
        visit(current.condition);
        return;
      case "stock":
        if (current.start) visit(current.start);
        visit(current.rate);
        if (current.turns) {
          visit(current.turns.on);
          visit(current.turns.off);
        }
        return;
      default:
        return;
    }
  };
  visit(node);
  return found;
}

/** The names of `frameReferences`: the attributes of its own element a formula needs to be there. */
export const formulaReferenceNames = (node: Expr): string[] =>
  frameReferences(node).flatMap((reference) => (readsAcross(reference) ? [] : [reference.name]));

/** An aggregate, share or phrase of an expression. */
export interface FoundPath {
  node: PathExpr;
  /** It stands inside another one, so it starts at a related element, not at the expression's own. */
  nested: boolean;
}

/** A reference in an expression's text, and whose attribute it names. */
export interface ScopedReference {
  name: string;
  start: number;
  end: number;
  /**
   * null: an attribute of the element the expression belongs to. Otherwise
   * the aggregate, share or phrase whose related elements have it.
   */
  within: PathExpr | null;
  /** `within` stands inside another aggregate, share or phrase. */
  nested: boolean;
  /** It stands in what an aggregate or share takes from each related element, not in a `where` or `has`. */
  taken: boolean;
}

/** Visits every part of an expression with the aggregate, share or phrase whose related elements it reads. */
function walk(
  node: Expr,
  visitor: { reference?(reference: ReferenceExpr, within: FoundPath | null, taken: boolean): void; path?(found: FoundPath): void; compare?(node: CompareExpr, within: FoundPath | null): void; call?(node: CallExpr): void; instances?(node: InstancesExpr, within: FoundPath | null): void },
): void {
  const visit = (current: Expr, within: FoundPath | null, taken: boolean): void => {
    const inside = (path: PathExpr): FoundPath => {
      const found = { node: path, nested: within !== null };
      visitor.path?.(found);
      return found;
    };
    switch (current.kind) {
      case "reference":
        visitor.reference?.(current, within, taken);
        return;
      case "instances":
        visitor.instances?.(current, within);
        return;
      case "negate":
      case "not":
        visit(current.operand, within, taken);
        return;
      case "binary":
      case "and":
      case "or":
        visit(current.left, within, taken);
        visit(current.right, within, taken);
        return;
      case "compare":
        visitor.compare?.(current, within);
        visit(current.left, within, taken);
        if (current.right) visit(current.right, within, taken);
        return;
      case "call":
        visitor.call?.(current);
        current.args.forEach((arg) => visit(arg, within, taken));
        return;
      case "if":
        visit(current.condition, within, taken);
        visit(current.then, within, taken);
        visit(current.otherwise, within, taken);
        return;
      case "aggregate": {
        const found = inside(current);
        if (current.value) visit(current.value, found, true);
        for (const step of current.path) if (step.where) visit(step.where, found, false);
        // The total a divisor shares out is read where the aggregate stands.
        if (current.sharesOut) visit(current.sharesOut.total, within, taken);
        return;
      }
      case "share": {
        const found = inside(current);
        visit(current.value, found, true);
        // The limit is read where the share stands; by [share] on a branch.
        visit(current.limit, within, taken);
        if (current.by) visitor.reference?.(current.by, found, false);
        return;
      }
      case "span":
        visit(current.value, within, taken);
        return;
      case "moment":
        visit(current.value, within, taken);
        if (typeof current.at !== "string") visit(current.at, within, taken);
        return;
      case "when":
        visit(current.condition, within, taken);
        return;
      case "stock":
        if (current.start) visit(current.start, within, taken);
        visit(current.rate, within, taken);
        if (current.turns) {
          visit(current.turns.on, within, taken);
          visit(current.turns.off, within, taken);
        }
        return;
      case "quantified": {
        const found = inside(current);
        for (const step of current.path) if (step.where) visit(step.where, found, false);
        if (current.has) visit(current.has, found, false);
        return;
      }
      default:
        return;
    }
  };
  visit(node, null, false);
}

/**
 * Every reference of an expression with where it stands, in the order they
 * are written. One that reads across (`source [x]`) is not among them: it is
 * matched by name and never linked to an attribute of this element.
 */
export function scopedReferences(node: Expr): ScopedReference[] {
  const found: ScopedReference[] = [];
  walk(node, {
    reference: (reference, within, taken) => {
      if (reference.start === undefined || reference.end === undefined || readsAcross(reference)) return;
      // `own [x]` is the attribute of the element the expression belongs to, wherever it stands.
      const related = reference.scope === "own" ? null : within;
      found.push({
        name: reference.name,
        start: reference.start,
        end: reference.end,
        within: related?.node ?? null,
        nested: related?.nested ?? false,
        taken: related !== null && taken,
      });
    },
  });
  return found.sort((a, b) => a.start - b.start);
}

/** The entries of lists an expression picks (`[flow] for "NH3"`), with where their names stand. */
export function pickedEntries(node: Expr): Array<{ entry: string; start: number; end: number }> {
  const found: Array<{ entry: string; start: number; end: number }> = [];
  walk(node, {
    reference: ({ picked }) => {
      if (picked && picked.start !== undefined && picked.end !== undefined) found.push({ entry: picked.entry, start: picked.start, end: picked.end });
    },
  });
  return found;
}

/** The aggregates, shares and phrases that read how many each of their related elements stands for: sum([power] * instances of "cools"). */
export function pathsReadingInstances(node: Expr): Set<PathExpr> {
  const found = new Set<PathExpr>();
  walk(node, {
    instances: ({ scope }, within) => {
      if (scope === "focus" && within) found.add(within.node);
    },
  });
  return found;
}

/** The aggregates, shares and phrases of an expression, in the order they are written. */
export function pathExpressions(node: Expr): FoundPath[] {
  const found: FoundPath[] = [];
  walk(node, { path: (path) => found.push(path) });
  return found;
}

/** A relationship an expression names after `of` or `along`, with where its name stands. */
export type NamedSelector = RelatedSelector & { relationship: string; start: number; end: number; nested: boolean };

/** The relationships an expression names, in the order they are written. */
export function namedSelectors(node: Expr): NamedSelector[] {
  return pathExpressions(node)
    .flatMap(({ node: path, nested }) => path.path.map((step) => ({ ...step.selector, nested })))
    .filter((selector): selector is NamedSelector => selector.relationship !== null && selector.start !== undefined && selector.end !== undefined)
    .sort((a, b) => a.start - b.start);
}

/** The comparisons of an expression, wherever they stand, in the order they are written; `related`: about a related element. */
export function scopedComparisons(node: Expr): Array<{ node: CompareExpr; related: boolean }> {
  const found: Array<{ node: CompareExpr; related: boolean }> = [];
  walk(node, { compare: (compare, within) => found.push({ node: compare, related: within !== null }) });
  return found;
}

export const comparisons = (node: Expr): CompareExpr[] => scopedComparisons(node).map((comparison) => comparison.node);

/** The calls of a function in an expression, wherever they stand. */
export function callsOf(node: Expr, name: string): CallExpr[] {
  const found: CallExpr[] = [];
  walk(node, { call: (call) => call.name === name && found.push(call) });
  return found;
}
