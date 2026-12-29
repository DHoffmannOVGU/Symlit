/**
 * Works out the unit of a formula's result from the units of what it reads
 * (#56), and collects what does not fit:
 *
 * - adding, subtracting or comparing values of different quantities
 *   (kg + m) or of the same quantity in different units without converting
 *   (MWh + kWh);
 * - a result whose quantity differs from the attribute's unit (a formula
 *   that gives kg·m on an attribute in kg);
 * - a result in another unit of the same quantity with no conversion factor
 *   in the formula (`[energy]` in MWh on an attribute in GWh), or with the
 *   factor turned round (`* 1000` where `/ 1000` converts).
 *
 * A number in the formula is taken as a factor that may convert or carry
 * a unit of its own (`[days] * 24` in hours, `* 8760` hours a year), so
 * where one is involved only a factor turned round is reported. An
 * attribute without a unit fits anything. Nothing here changes a value: the
 * findings are warnings Validate shows.
 */
import { literalValue, readFormula, readOptionsOf, scopedComparisons, type AggregateExpr, type Expr, type QuantifiedExpr, type ReferenceExpr, type ReferenceScope, type ShareExpr } from "./expression";
import {
  isCalculatedAttribute,
  resolveAttributeReference,
  resolveRelatedAttribute,
  type GraphAttribute,
  type GraphElement,
  type RelatedCalculator,
  type RelatedElement,
} from "./related-formula";
import {
  conversionFactor,
  describeDimension,
  dimensionless,
  formatFactor,
  hasOwnWords,
  parseUnit,
  sameDimension,
  sameScale,
  temperatureConversion,
  temperatureSum,
  unitPower,
  unitProduct,
  type Unit,
} from "./unit-algebra";
import { FORMULA_FUNCTIONS, type RelatedSelector } from "./formula";

/**
 * What a part of a formula is known to be: a value in a unit; a plain value
 * that fits any unit (a number written in the formula, an attribute without
 * a unit); a date; or unknown (a text, a function this file does not follow).
 * `factor` is the product of the numbers written in the formula along the
 * way (NaN when it cannot be told), used to tell a conversion from none.
 */
export type InferredUnit =
  | { kind: "unit"; unit: Unit; factor: number }
  | { kind: "plain"; factor: number }
  | { kind: "date" }
  | { kind: "unknown" };

const UNKNOWN: InferredUnit = { kind: "unknown" };
const plain = (factor = 1): InferredUnit => ({ kind: "plain", factor });

/**
 * Where a formula's references and aggregates get their units from. The
 * entries of a list an attribute has values for share its unit, so any of
 * them tells it.
 */
export interface UnitSources {
  /** The unit of `[name]`: an attribute of the element the formula looks at; of `source [name]`, `link [name]`: of that. */
  reference(name: string, scope?: ReferenceScope): InferredUnit;
  /** The unit of a value over related elements: an aggregate, or a share of routes. Of a phrase (any of …), only its conditions are checked. */
  related(node: AggregateExpr | ShareExpr | QuantifiedExpr, warn: (message: string) => void): InferredUnit;
  /** The unit of `own [name]`: an attribute of the element the formula belongs to. */
  own(name: string): InferredUnit;
  /** The unit time is counted in where the formula names none: the balance space's. */
  time?(): string | null;
}

const sameFactor = (a: number, b: number) => (Number.isNaN(a) || Number.isNaN(b) ? false : sameScale(a, b));

/** Two values that must be in the same unit: added, subtracted, compared, or either result of if/min/max. */
function agree(left: InferredUnit, right: InferredUnit, doing: string, warn: (message: string) => void): InferredUnit {
  if (left.kind === "unknown" || right.kind === "unknown") return UNKNOWN;
  if (left.kind === "date" || right.kind === "date") return left.kind === "date" ? left : right;
  const factor = sameFactor(left.factor, right.factor) ? left.factor : NaN;
  if (left.kind === "plain" && right.kind === "plain") return plain(factor);
  // A plain value (a number, an attribute without a unit) fits the other side, which keeps its factor: [mass] + 1.
  if (left.kind === "plain") return right;
  if (right.kind === "plain") return left;
  const a = (left as { unit: Unit }).unit;
  const b = (right as { unit: Unit }).unit;
  // A number in the formula may carry a unit of its own (8760 h a year, 9.81 m/s²): then only the plain cases are checked.
  const unconverted = sameScale(left.factor, 1) && sameScale(right.factor, 1);
  if (!unconverted) return { kind: "unit", unit: a, factor };
  const conversion = temperatureConversion(b, a);
  if (conversion) {
    warn(`it ${doing} temperatures in ${a.text} and ${b.text}, which count from different zero points (${b.text} to ${a.text}: ${conversion})`);
  } else if (!sameDimension(a, b)) {
    warn(`it ${doing} ${a.text} and ${b.text}, which measure different things (${describeDimension(a)} and ${describeDimension(b)})`);
  } else if (!sameScale(a.scale, b.scale)) {
    warn(`it ${doing} ${a.text} and ${b.text} without converting (1 ${a.text} = ${formatFactor(conversionFactor(a, b))} ${b.text})`);
  }
  return { kind: "unit", unit: a, factor };
}

function times(left: InferredUnit, right: InferredUnit, power: 1 | -1): InferredUnit {
  if (left.kind === "unknown" || right.kind === "unknown" || left.kind === "date" || right.kind === "date") return UNKNOWN;
  const factor = power === 1 ? left.factor * right.factor : left.factor / right.factor;
  if (left.kind === "plain" && right.kind === "plain") return plain(factor);
  const a = left.kind === "unit" ? left.unit : dimensionless();
  const b = right.kind === "unit" ? right.unit : dimensionless();
  return { kind: "unit", unit: unitProduct(a, b, power), factor };
}

/**
 * Temperatures added or subtracted (#324): a difference, or a temperature in
 * the scale it was in. One a plain number is added to is in no known scale any
 * more: the number may convert it ([T] + 273.15). Undefined for anything else.
 */
function temperaturesTogether(left: InferredUnit, right: InferredUnit, operator: "+" | "-"): InferredUnit | undefined {
  const [value, other] = left.kind === "unit" ? [left, right] : [right, left];
  if (value.kind !== "unit") return undefined;
  if (other.kind === "plain") {
    const { temperature, ...unit } = value.unit;
    return temperature ? { ...value, unit } : undefined;
  }
  if (left.kind !== "unit" || right.kind !== "unit" || !sameScale(left.factor, 1) || !sameScale(right.factor, 1)) return undefined;
  const unit = temperatureSum(left.unit, right.unit, operator);
  return unit ? { kind: "unit", unit, factor: 1 } : undefined;
}

const DAYS = parseUnit("d")!;
const MONTHS = parseUnit("months")!;

/**
 * A value added to or taken from a date counts as days (#403). One in
 * another time unit (months, years, hours) without a factor in the formula
 * is reported with the factor that converts it, and one that is not a time
 * at all (a length, a sum of money) is reported too.
 */
function dateStep(step: InferredUnit, doing: "adds" | "subtracts", warn: (message: string) => void): void {
  if (step.kind !== "unit" || !sameScale(step.factor, 1)) return;
  const to = doing === "adds" ? "to" : "from";
  if (!sameDimension(step.unit, DAYS)) {
    warn(`it ${doing} ${step.unit.text} ${to} a date, but only a time (in days) can be added to or taken from a date (${step.unit.text} is ${describeDimension(step.unit)})`);
  } else if (!sameScale(step.unit.scale, DAYS.scale)) {
    warn(
      `it ${doing} a value in ${step.unit.text} ${to} a date, which counts it as days: multiply by ${formatFactor(conversionFactor(step.unit, DAYS))} to convert` +
        (sameScale(step.unit.scale, MONTHS.scale) ? ", or use addmonths(date, n) for calendar months" : ""),
    );
  }
}

const SAME_UNIT_FUNCTIONS = new Set(["min", "max", "sum", "avg", "ifempty"]);
const FIRST_ARGUMENT_FUNCTIONS = new Set(["round", "floor", "ceil", "abs"]);
/** A time in one of the units a span is given in; unknown without one. */
function timeIn(unit: string | null | undefined): InferredUnit {
  const parsed = unit ? parseUnit(unit) : undefined;
  return parsed ? { kind: "unit", unit: parsed, factor: 1 } : UNKNOWN;
}

const PLAIN_FUNCTIONS = new Set(["exp", "ln", "log", "sin", "cos", "tan", "asin", "acos", "atan", "rad", "deg", "factorial", "comb"]);

/** Angles (#262): asin, acos and atan give radians, deg() degrees, rad() radians. */
const RADIANS = parseUnit("rad")!;
const DEGREES = parseUnit("°")!;
const ANGLE_FUNCTIONS = new Set(["asin", "acos", "atan"]);
const TRIG_FUNCTIONS = new Set(["sin", "cos", "tan"]);
const angle = (unit: Unit): InferredUnit => ({ kind: "unit", unit, factor: 1 });

/** Whether a value is an angle in this unit as written: degrees with no factor that could convert them. */
const isAngleIn = (value: InferredUnit | undefined, unit: Unit) =>
  value?.kind === "unit" &&
  sameScale(value.factor, 1) &&
  Object.keys(value.unit.dimension).length === 0 &&
  sameScale(value.unit.scale, unit.scale) &&
  value.unit.text !== "" &&
  !hasOwnWords(value.unit);

/** Whether a unit is an angle (° or rad, as calculated). */
export const isAngleUnit = (unit: Unit) =>
  Object.keys(unit.dimension).length === 0 && (sameScale(unit.scale, RADIANS.scale) || sameScale(unit.scale, DEGREES.scale)) && /°|deg|rad/.test(unit.text);

export function inferUnit(node: Expr, sources: UnitSources, warn: (message: string) => void): InferredUnit {
  const infer = (child: Expr) => inferUnit(child, sources, warn);
  const unitOf = (reference: ReferenceExpr) =>
    reference.scope === "own" ? sources.own(reference.name) : sources.reference(reference.name, reference.scope);
  switch (node.kind) {
    case "number": {
      const unit = parseUnit(node.unit);
      return unit ? { kind: "unit", unit, factor: 1 } : plain(node.value);
    }
    case "reference":
      return unitOf(node);
    case "negate":
      return infer(node.operand);
    case "binary": {
      const left = infer(node.left);
      const right = infer(node.right);
      if (node.operator === "+" || node.operator === "-") {
        // Dates: a date minus a date is days; a date plus or minus days is a date.
        if (left.kind === "date" && right.kind === "date" && node.operator === "-") {
          return { kind: "unit", unit: parseUnit("d")!, factor: 1 };
        }
        if (left.kind === "date" || right.kind === "date") {
          if (left.kind === right.kind) return UNKNOWN; // Two dates added: the calculation refuses it (#430).
          dateStep(left.kind === "date" ? right : left, node.operator === "+" ? "adds" : "subtracts", warn);
          return { kind: "date" };
        }
        const temperature = temperaturesTogether(left, right, node.operator);
        if (temperature) return temperature;
        return agree(left, right, node.operator === "+" ? "adds" : "subtracts", warn);
      }
      if (node.operator === "*") return times(left, right, 1);
      if (node.operator === "/") return times(left, right, -1);
      // ^: only a written power keeps the unit.
      if (node.right.kind !== "number") return left.kind === "plain" ? plain(NaN) : UNKNOWN;
      if (left.kind === "plain") return plain(left.factor ** node.right.value);
      if (left.kind !== "unit") return UNKNOWN;
      return { kind: "unit", unit: unitPower(left.unit, node.right.value), factor: left.factor ** node.right.value };
    }
    case "call": {
      const name = node.name.toLowerCase();
      if (FORMULA_FUNCTIONS[name]?.givesDate) {
        node.args.forEach(infer);
        return { kind: "date" };
      }
      if (name === "months") return { kind: "unit", unit: MONTHS, factor: 1 };
      if (name === "year" || name === "month" || name === "day") return plain();
      if (name === "pi") return plain(Math.PI);
      // count([zones]) is a plain number; a bound of a range is in the attribute's own unit.
      const [first] = node.args;
      if (name === "count") return plain();
      if (name === "lowest" || name === "highest") return first?.kind === "reference" ? unitOf(first) : UNKNOWN;
      const args = node.args.map(infer);
      if (SAME_UNIT_FUNCTIONS.has(name) && args.length > 0) {
        return args.slice(1).reduce((result, arg) => agree(result, arg, `takes ${name} of`, warn), args[0]);
      }
      if (FIRST_ARGUMENT_FUNCTIONS.has(name) && args.length > 0) return args[0];
      if (name === "sqrt" && args[0]?.kind === "unit") {
        return { kind: "unit", unit: unitPower(args[0].unit, 0.5), factor: Math.sqrt(args[0].factor) };
      }
      if (name === "pow" && node.args[1]?.kind === "number" && args[0]?.kind === "unit") {
        const power = node.args[1].value;
        return { kind: "unit", unit: unitPower(args[0].unit, power), factor: args[0].factor ** power };
      }
      if (TRIG_FUNCTIONS.has(name) && isAngleIn(args[0], DEGREES)) {
        warn(`it takes ${name} of an angle in ${(args[0] as { unit: Unit }).unit.text}, but ${name} reads radians: write ${name}(rad(…))`);
      }
      if (ANGLE_FUNCTIONS.has(name)) return angle(RADIANS);
      if (name === "deg") {
        if (isAngleIn(args[0], DEGREES)) warn(`it takes deg of an angle already in ${(args[0] as { unit: Unit }).unit.text}: deg turns radians into degrees`);
        return angle(DEGREES);
      }
      if (name === "rad") {
        if (isAngleIn(args[0], RADIANS)) warn(`it takes rad of an angle already in ${(args[0] as { unit: Unit }).unit.text}: rad turns degrees into radians`);
        return angle(RADIANS);
      }
      if (PLAIN_FUNCTIONS.has(name) || name === "sqrt" || name === "pow") return plain(NaN);
      return UNKNOWN;
    }
    case "if": {
      checkCondition(node.condition, sources, warn);
      return agree(infer(node.then), infer(node.otherwise), "gives either", warn);
    }
    case "aggregate":
    case "share":
      return sources.related(node, warn);
    case "time":
      return timeIn(node.unit ?? sources.time?.());
    case "when":
      checkCondition(node.condition, sources, warn);
      return timeIn(node.unit ?? sources.time?.());
    case "moment":
      return infer(node.value);
    case "span": {
      const value = infer(node.value);
      return node.fn === "total" ? times(value, timeIn(node.unit ?? sources.time?.()), 1) : value;
    }
    case "stock": {
      if (node.turns) {
        checkCondition(node.turns.on, sources, warn);
        checkCondition(node.turns.off, sources, warn);
        return UNKNOWN;
      }
      // What a rate brings in over its time, beside what is there at the start.
      const change = times(infer(node.rate), timeIn(node.per), 1);
      return node.start ? agree(infer(node.start), change, "starts at and changes by", warn) : change;
    }
    default:
      // A text, a name, yes or no: no unit to tell.
      return UNKNOWN;
  }
}

/** Whether a side of a comparison is a number without a unit, or a text, written in the condition. */
const fitsAnyUnit = (side: Expr): boolean =>
  literalValue(side) !== null && !(side.kind === "number" && side.unit) && !(side.kind === "negate" && side.operand.kind === "number" && side.operand.unit);

/**
 * A comparison of two values that are read or calculated compares two units:
 * `[max voltage] < own [voltage]`. A number or text written in the condition
 * fits any unit.
 */
export function checkCondition(condition: Expr, sources: UnitSources, warn: (message: string) => void): void {
  switch (condition.kind) {
    case "and":
    case "or":
      checkCondition(condition.left, sources, warn);
      checkCondition(condition.right, sources, warn);
      return;
    case "not":
      checkCondition(condition.operand, sources, warn);
      return;
    case "compare":
      if (!condition.right || fitsAnyUnit(condition.left) || fitsAnyUnit(condition.right)) return;
      agree(inferUnit(condition.left, sources, warn), inferUnit(condition.right, sources, warn), "compares", warn);
      return;
    case "quantified":
      sources.related(condition, warn);
      return;
    default:
      return;
  }
}

/**
 * Whether the result fits the attribute's own unit. Units with a word of
 * their own ("doses") are compared only when the words are the same ("kg
 * CO2e" into "t CO2e"). Different words are left alone: there is no telling
 * whether "kg CO2e" is meant to be kg, and the headcount (people) of the
 * doctors' teams rightly fills an attribute in doctors.
 */
export function resultUnitProblem(result: InferredUnit, declared: Unit | undefined): string | null {
  if (!declared || result.kind !== "unit") return null;
  const unit = result.unit;
  if (Number.isNaN(result.factor)) return null;
  const unconverted = sameScale(result.factor, 1);
  if ((hasOwnWords(declared) || hasOwnWords(unit)) && !sameDimension(unit, declared)) return null;
  const conversion = unconverted ? temperatureConversion(unit, declared) : null;
  if (conversion) {
    return `it gives a temperature in ${unit.text}, but the attribute is in ${declared.text}, which counts from another zero point: ${conversion} to convert`;
  }
  // A number in the formula may carry a unit (8760 h a year): a quantity that differs is only reported without one.
  if (!sameDimension(unit, declared)) {
    if (!unconverted) return null;
    return `it gives ${describeDimension(unit)}${unit.text ? ` (${unit.text})` : ""}, but the attribute's unit ${declared.text} is ${describeDimension(declared)}`;
  }
  if (sameScale(unit.scale, declared.scale)) return null;
  const needed = conversionFactor(unit, declared);
  const from = unit.text || "a plain number";
  // Radians where degrees are wanted, or the other way round (#262): deg() and rad() convert.
  if (unconverted && isAngleUnit(unit) && isAngleUnit(declared)) {
    const into = sameScale(declared.scale, DEGREES.scale) ? "deg" : "rad";
    return `it gives an angle in ${unit.text}, but the attribute is in ${declared.text}: write ${into}(…) to convert`;
  }
  if (unconverted) {
    return `it gives ${from}, but the attribute is in ${declared.text}: multiply by ${formatFactor(needed)} to convert`;
  }
  // The factor turned round: * 1000 where / 1000 converts.
  if (sameScale(result.factor, 1 / needed)) {
    return `it converts ${from} to ${declared.text} by ${formatFactor(result.factor)}, but 1 ${from} = ${formatFactor(needed)} ${declared.text}`;
  }
  return null;
}

/** The unit of an attribute as a formula reads it. */
type AttributeUnit = (owner: GraphElement, attribute: GraphAttribute) => InferredUnit;

/**
 * Units across a model: of each attribute (its own unit, or the one its
 * formula works out) and what each formula does not fit.
 */
export class FormulaUnits {
  private memo = new Map<string, { result: InferredUnit; problems: string[] }>();
  private busy = new Set<string>();

  constructor(private calculator: RelatedCalculator) {}

  /** The unit an attribute's values are in: as entered, or worked out from its formula. */
  attributeUnit: AttributeUnit = (owner, attribute) => {
    const declared = parseUnit((attribute as { unit?: string }).unit);
    if (declared) return { kind: "unit", unit: declared, factor: 1 };
    if (attribute.type === "date") return { kind: "date" };
    if (!isCalculatedAttribute(attribute)) return attribute.type === "number" || attribute.type === undefined ? plain() : UNKNOWN;
    const result = this.calculated(owner, attribute).result;
    // A result scaled by a number in its formula is in a unit nobody named.
    if (result.kind === "unit" && !sameScale(result.factor, 1)) return UNKNOWN;
    return result.kind === "unit" ? { ...result, factor: 1 } : result.kind === "plain" ? plain() : result;
  };

  /** A calculated attribute's result unit and what in its formula does not fit. */
  calculated(owner: GraphElement, attribute: GraphAttribute): { result: InferredUnit; problems: string[] } {
    const key = `${owner.id}\u0000${attribute.id}`;
    const known = this.memo.get(key);
    if (known) return known;
    const problems: string[] = [];
    const formula = typeof attribute.formula === "string" ? attribute.formula.trim() : "";
    if (!formula || this.busy.has(key)) return { result: UNKNOWN, problems };
    let node: Expr;
    try {
      node = readFormula(formula, readOptionsOf(attribute.type));
    } catch {
      return { result: UNKNOWN, problems };
    }
    this.busy.add(key);
    try {
      const warn = (message: string) => {
        if (!problems.includes(message)) problems.push(message);
      };
      const result = inferUnit(node, this.sourcesOf(owner, attribute.id), warn);
      this.memo.set(key, { result, problems });
      return { result, problems };
    } finally {
      this.busy.delete(key);
    }
  }

  /** What does not fit in a rule's condition, for an element it looks at (#410). */
  conditionProblems(owner: GraphElement, condition: Expr): string[] {
    const problems = new Set<string>();
    checkCondition(condition, this.sourcesOf(owner), (message) => problems.add(message));
    return Array.from(problems);
  }

  /**
   * What does not fit in a requirement's check (shared/requirement-check.ts),
   * which is read on each of the elements that satisfy it. A number without
   * a unit fits one unit only, so elements whose values are in different
   * ones cannot be compared with the same number. `isFollowed`: whether a
   * selector names the relationship that leads to them.
   */
  checkProblems(requirement: GraphElement, elements: RelatedElement[], check: Expr, isFollowed: (selector: RelatedSelector) => boolean): string[] {
    const problems = new Set<string>();
    const warn = (message: string) => void problems.add(message);
    const { own } = this.sourcesOf(requirement);
    const sources = elements.map((element): UnitSources => ({
      reference: this.unitsAt(element),
      own,
      related: (path, said) => this.related(isFollowed(path.path[0].selector) ? requirement : element, path, own, said),
      time: () => this.calculator.timeUnitOf(element.id),
    }));
    for (const each of sources) checkCondition(check, each, warn);
    for (const { left, right } of scopedComparisons(check).flatMap(({ node, related }) => (related ? [] : [node]))) {
      if (!right || fitsAnyUnit(left) === fitsAnyUnit(right)) continue;
      const read = fitsAnyUnit(left) ? right : left;
      const units = sources.flatMap((each, index) => {
        const unit = inferUnit(read, each, () => {});
        return unit.kind === "unit" ? [{ unit: unit.unit, element: elements[index] }] : [];
      });
      const [first] = units;
      const other = units.find(({ unit }) => !sameDimension(unit, first.unit) || !sameScale(unit.scale, first.unit.scale));
      if (!other) continue;
      warn(
        `it compares one number with values in ${first.unit.text || "no unit"} (${first.element.name || "an element"}) and ${other.unit.text || "no unit"} (${other.element.name || "an element"})` +
          (sameDimension(first.unit, other.unit) ? `: 1 ${first.unit.text} = ${formatFactor(conversionFactor(first.unit, other.unit))} ${other.unit.text}` : ", which measure different things"),
      );
    }
    return Array.from(problems);
  }

  /** The units of what is read of a related element, or of the relationship to it. */
  private unitsAt(candidate: RelatedElement) {
    return (name: string, scope?: ReferenceScope): InferredUnit => {
      try {
        if (scope === "link") return candidate.via ? this.attributeUnit(candidate.via, resolveAttributeReference(name, candidate.via.attributes, undefined, "any")) : UNKNOWN;
        const { owner: holder, attribute } = resolveRelatedAttribute(name, candidate, "any");
        return this.attributeUnit(holder, attribute);
      } catch {
        return UNKNOWN;
      }
    };
  }

  /** Where an element's formula (of the attribute `exclude`) or a rule about it gets its units from. */
  private sourcesOf(owner: GraphElement, exclude?: string): UnitSources {
    const own = (name: string): InferredUnit => {
      try {
        return this.attributeUnit(owner, resolveAttributeReference(name, owner.attributes, exclude, "any"));
      } catch {
        return UNKNOWN;
      }
    };
    const reference = (name: string, scope?: ReferenceScope): InferredUnit => {
      if (scope !== "source" && scope !== "target") return scope === "link" ? UNKNOWN : own(name);
      try {
        const { owner: end, attribute } = this.calculator.resolveEnd(name, scope, owner, "any");
        return this.attributeUnit(end, attribute);
      } catch {
        return UNKNOWN;
      }
    };
    return { reference, own, related: (path, warn) => this.related(owner, path, own, warn), time: () => this.calculator.timeUnitOf(owner.id) };
  }

  private related(
    owner: GraphElement,
    node: AggregateExpr | ShareExpr | QuantifiedExpr,
    own: (name: string) => InferredUnit,
    warn: (message: string) => void,
  ): InferredUnit {
    const [step] = node.path;
    const related: RelatedElement[] = this.calculator.related(owner.id, step.selector);
    const ofCandidate = (candidate: RelatedElement) => this.unitsAt(candidate);
    if (node.kind === "share") return this.share(owner, node, ofCandidate, own, warn);
    const nested = this.nested(own, warn);
    for (const condition of [step.where, node.kind === "quantified" ? node.has : null]) {
      if (!condition) continue;
      for (const candidate of related) checkCondition(condition, { reference: ofCandidate(candidate), own, related: nested(candidate) }, warn);
    }
    if (node.kind === "quantified") return UNKNOWN;
    if (node.fn === "count") return plain();
    if (node.fn === "list" || !node.value) return UNKNOWN;
    const taken = this.summed(node.fn, node.value, related, ofCandidate, own, warn);
    if (!node.sharesOut) return taken;
    // The values divided by the divisor give the total, so it is in their unit per the total's.
    const total = inferUnit(node.sharesOut.total, { reference: own, own, related: () => UNKNOWN }, warn);
    return total.kind === "unit" ? times(taken, total, -1) : taken;
  }

  /**
   * The unit of an aggregate inside another, on one of the related elements,
   * as its value is calculated (#459); `own` stays the formula's element. What
   * does not fit in it is said for the first element only: it is one mistake.
   */
  private nested(own: (name: string) => InferredUnit, warn: (message: string) => void) {
    const told = new Set<AggregateExpr | ShareExpr | QuantifiedExpr>();
    return (candidate: RelatedElement): UnitSources["related"] =>
      (inner) => {
        const problems: string[] = [];
        const unit = this.related(candidate, inner, own, (message) => problems.push(message));
        if (problems.length > 0 && !told.has(inner)) {
          told.add(inner);
          problems.forEach(warn);
        }
        return unit;
      };
  }

  /**
   * `share(sum([duration]) <= own [budget] along "then")` (#246): a route's
   * total adds up the value over this element and those along the
   * relationship, so their units must agree, and so must the limit's. The
   * result is a percentage, whatever the total is in.
   */
  private share(
    owner: GraphElement,
    node: ShareExpr,
    ofCandidate: (candidate: RelatedElement) => (name: string) => InferredUnit,
    own: (name: string) => InferredUnit,
    warn: (message: string) => void,
  ): InferredUnit {
    const [step] = node.path;
    const onRoutes: RelatedElement[] = [owner];
    const seen = new Set([owner.id]);
    for (let index = 0; index < onRoutes.length && onRoutes.length < 1000; index += 1) {
      for (const next of this.calculator.related(onRoutes[index].id, step.selector)) {
        if (seen.has(next.id)) continue;
        seen.add(next.id);
        onRoutes.push(next);
      }
    }
    const total = this.summed("share", node.value, onRoutes, ofCandidate, own, warn);
    // The limit is this element's: own [budget].
    if (node.limit.kind === "reference") agree(total, own(node.limit.name), "compares a route's total in", warn);
    const percent = parseUnit("%");
    return percent ? { kind: "unit", unit: percent, factor: 1 } : plain();
  }

  /** The unit of `value` added up over these elements, which must agree. */
  private summed(
    fn: string,
    value: Expr,
    related: RelatedElement[],
    ofCandidate: (candidate: RelatedElement) => (name: string) => InferredUnit,
    own: (name: string) => InferredUnit,
    warn: (message: string) => void,
  ): InferredUnit {
    // Each related element's value, in its units; they must agree to be added up.
    const nested = this.nested(own, warn);
    const values = related.map((candidate) => ({
      candidate,
      unit: inferUnit(value, { reference: ofCandidate(candidate), own, related: nested(candidate) }, warn),
    }));
    const withUnit = values.filter((value): value is { candidate: RelatedElement; unit: InferredUnit & { kind: "unit" } } => value.unit.kind === "unit");
    if (withUnit.length === 0) return values.some((value) => value.unit.kind === "plain") ? plain(values[0].unit.kind === "plain" ? values[0].unit.factor : 1) : UNKNOWN;
    const first = withUnit[0];
    for (const other of withUnit.slice(1)) {
      const a = first.unit.unit;
      const b = other.unit.unit;
      const conversion = temperatureConversion(b, a);
      if (!conversion && sameDimension(a, b) && sameScale(a.scale, b.scale)) continue;
      warn(
        `it takes ${fn} over values in ${a.text} (${first.candidate.name || "an element"}) and ${b.text} (${other.candidate.name || "an element"})` +
          (conversion
            ? `, temperatures that count from different zero points (${b.text} to ${a.text}: ${conversion})`
            : sameDimension(a, b) ? ` without converting (1 ${a.text} = ${formatFactor(conversionFactor(a, b))} ${b.text})` : ", which measure different things"),
      );
      break;
    }
    return first.unit;
  }
}

/** Display text for a worked-out unit ("kWh", "€/MWh"); "" when there is none to show. */
export function inferredUnitText(result: InferredUnit): string {
  return result.kind === "unit" && sameScale(result.factor, 1) ? result.unit.text : "";
}

/**
 * What the attribute editor shows for a calculated attribute: the unit its
 * formula works out ("kW·h"; "" when there is none to show) and what does
 * not fit, as Validate words it.
 */
export function formulaUnitsOf(calculator: RelatedCalculator, elementId: string, attributeId: string): { unit: string; problems: string[] } {
  const element = calculator.element(elementId);
  const attribute = element?.attributes.find((candidate) => candidate.id === attributeId);
  if (!element || !attribute || !isCalculatedAttribute(attribute)) return { unit: "", problems: [] };
  const { result, problems } = new FormulaUnits(calculator).calculated(element, attribute);
  const problem = resultUnitProblem(result, parseUnit(attribute.unit));
  return { unit: inferredUnitText(result), problems: problem ? [...problems, problem] : problems };
}
