/**
 * The range of an attribute: the lowest and highest value it may take, beside
 * its current value. It records engineering knowledge (a battery of 400 to
 * 750 Wh, a tolerance, a design limit on a result) that a single number loses.
 * Formulas and rules keep calculating with the current value; Validate says
 * when that value lies outside its range. Bounds are stored as entered, like
 * values: strings.
 */
import { isNumericKind } from "./attribute-kinds";
import type { ValidationIssue } from "./model-validation";
import { type RangeBound } from "./formula";
import { convertedValue, parseUnit } from "./unit-algebra";
import { unfoldAttributes, type ValueList } from "./value-lists";
import type { GraphAttribute, RelatedCalculator, RelatedGraph } from "./related-formula";

export interface AttributeRange {
  min?: string;
  max?: string;
  /** The bound itself is not in the range: "below 12", not "12 at most" (#445). */
  minExclusive?: true;
  maxExclusive?: true;
  /**
   * The unit of the bounds, where it is not the attribute's: a limit of
   * 125 mmHg stays one when the attribute's unit becomes kPa (#621).
   */
  unit?: string;
}

/** Numbers have a range: entered ones, and calculated ones, where it is a limit on the result (#309). */
export const canHaveRange = isNumericKind;

const numberText = (raw: unknown): string | undefined => {
  if (typeof raw === "number") return Number.isFinite(raw) ? String(raw) : undefined;
  if (typeof raw !== "string") return undefined;
  const text = raw.trim();
  return text !== "" && Number.isFinite(Number(text)) ? text : undefined;
};

const unitText = (raw: unknown) => (typeof raw === "string" ? raw.trim() : "");

/** Which of the bounds that are set are not in the range themselves. */
const openBounds = (raw: { minExclusive?: unknown; maxExclusive?: unknown }, min: unknown, max: unknown): Pick<AttributeRange, "minExclusive" | "maxExclusive"> => ({
  ...(min !== undefined && raw.minExclusive === true ? { minExclusive: true } : {}),
  ...(max !== undefined && raw.maxExclusive === true ? { maxExclusive: true } : {}),
});

/**
 * The range as stored: bounds that are numbers, trimmed, and their unit when
 * it is given; undefined when neither bound is set. Lenient about what it
 * reads, so stored data of any shape gives a clean range or none.
 */
export function cleanRange(raw: unknown): AttributeRange | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const min = numberText((raw as { min?: unknown }).min);
  const max = numberText((raw as { max?: unknown }).max);
  if (min === undefined && max === undefined) return undefined;
  const unit = unitText((raw as { unit?: unknown }).unit);
  return { ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}), ...openBounds(raw, min, max), ...(unit ? { unit } : {}) };
}

/** Whether two ranges have the same bounds, whatever unit they are in. */
export const sameBounds = (a: unknown, b: unknown) => {
  const [left, right] = [cleanRange(a), cleanRange(b)];
  return (
    left?.min === right?.min && left?.max === right?.max && left?.minExclusive === right?.minExclusive && left?.maxExclusive === right?.maxExclusive
  );
};

/** An attribute's range with the unit its bounds are in, also where that is the attribute's own. */
export function rangeWithUnit(attribute: { range?: unknown; unit?: unknown }): AttributeRange | undefined {
  const range = cleanRange(attribute.range);
  const unit = range?.unit ?? unitText(attribute.unit);
  return range && unit ? { ...range, unit } : range;
}

/** A range as an attribute in this unit holds it: it names its unit only where that is another one. */
export function rangeForUnit(range: AttributeRange | undefined, unit: unknown): AttributeRange | undefined {
  if (!range?.unit) return range;
  const { unit: given, ...bounds } = range;
  const own = unitText(unit);
  return !own || own === given ? bounds : range;
}

/**
 * A range after its attribute's unit changed: the bounds stay what they were,
 * so they keep the unit they were given in.
 */
export const rangeAfterUnitChange = (attribute: { range?: unknown; unit?: unknown }, unit: string) => {
  const range = rangeWithUnit(attribute);
  // Without a unit now, the bounds still know theirs, for when one is chosen again.
  return unit.trim() ? rangeForUnit(range, unit) : range;
};

/** An attribute with another unit from now on: its limit of 125 mmHg stays one when its values are in kPa (#621). */
export const inUnit = <A extends { range?: unknown; unit?: unknown }>(attribute: A, unit: string): A => ({
  ...attribute,
  unit,
  ...(cleanRange(attribute.range) ? { range: rangeAfterUnitChange(attribute, unit) } : {}),
});

/** The bounds in another unit, or null when they do not convert. */
export function convertedRange(range: AttributeRange, from: string | undefined, to: string | undefined): AttributeRange | null {
  const [source, target] = [parseUnit(from), parseUnit(to)];
  if (!source || !target) return null;
  const converted = (bound: string | undefined) => {
    if (bound === undefined) return undefined;
    const value = convertedValue(Number(bound), source, target);
    return value === null ? null : String(Number(value.toPrecision(12)));
  };
  const [min, max] = [converted(range.min), converted(range.max)];
  if (min === null || max === null) return null;
  return { ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}), ...openBounds(range, min, max) };
}

/** Whether a range names a unit of its own, other than its attribute's. */
const inOtherUnit = (range: AttributeRange, unit: unknown) => !!range.unit && range.unit !== unitText(unit);

/** An attribute's bounds in the attribute's own unit; null when they are in one that does not convert to it. */
function boundsInOwnUnit(range: AttributeRange, unit: unknown): AttributeRange | null {
  return inOtherUnit(range, unit) ? convertedRange(range, range.unit, unitText(unit)) : range;
}

/** The range as people read it: "400 – 750 Wh", "≥ 400 Wh", "< 750 Wh", "12 – below 17 g/L", or "" when there is none. */
export function rangeText(raw: unknown, unit?: string): string {
  const range = cleanRange(raw);
  if (!range) return "";
  const shownUnit = range.unit ?? unit?.trim();
  const suffix = shownUnit ? ` ${shownUnit}` : "";
  if (range.min !== undefined && range.max !== undefined) return `${range.minExclusive ? "above " : ""}${range.min} – ${range.maxExclusive ? "below " : ""}${range.max}${suffix}`;
  if (range.min !== undefined) return `${range.minExclusive ? ">" : "≥"} ${range.min}${suffix}`;
  return `${range.maxExclusive ? "<" : "≤"} ${range.max}${suffix}`;
}

/** An attribute as the range check reads it. */
export interface RangeCheckAttribute {
  id?: string;
  name?: string;
  type?: string;
  value?: unknown;
  unit?: string;
  range?: unknown;
}

/**
 * What is wrong with an attribute's range, or null: a lowest value above the
 * highest, or a current value outside the range. An empty value is not
 * checked: it is not known yet.
 */
export function rangeProblem(attribute: RangeCheckAttribute): string | null {
  if (!canHaveRange(attribute.type)) return null;
  const range = cleanRange(attribute.range);
  if (!range) return null;
  const shown = rangeText(range, attribute.unit);
  if (range.min !== undefined && range.max !== undefined && Number(range.min) > Number(range.max)) {
    return `its range ${shown} runs backwards: the lowest value is above the highest`;
  }
  if (range.min !== undefined && range.max !== undefined && Number(range.min) === Number(range.max) && (range.minExclusive || range.maxExclusive)) {
    return `its range ${shown} holds no value`;
  }
  const raw = attribute.value == null ? "" : String(attribute.value).trim();
  if (raw === "" || !Number.isFinite(Number(raw))) return null;
  const value = Number(raw);
  const own = unitText(attribute.unit);
  const other = inOtherUnit(range, own);
  const bounds = boundsInOwnUnit(range, own);
  if (!bounds) {
    return own
      ? `its range ${shown} cannot be checked, because the value is in ${own}`
      : `its range ${shown} cannot be checked, because the value has no unit`;
  }
  // A bound that was converted is not exact in its last digits.
  const slack = (bound: number) => (other ? 1e-9 * Math.abs(bound) : 0);
  const [min, max] = [bounds.min, bounds.max].map((bound) => (bound === undefined ? undefined : Number(bound)));
  const boundUnit = range.unit ?? own;
  const inBoundUnit = () => {
    const converted = convertedRange({ min: raw }, own, range.unit)?.min;
    return converted === undefined ? "" : ` (${Number(Number(converted).toPrecision(6))} ${range.unit})`;
  };
  const written = `${raw}${own ? ` ${own}` : ""}${other ? inBoundUnit() : ""}`;
  const suffix = boundUnit ? ` ${boundUnit}` : "";
  const both = min !== undefined && max !== undefined;
  if (min !== undefined && value < min - slack(min)) {
    return both ? `${written} is below its range ${shown}` : `${written} is below its lowest value, ${range.min}${suffix}`;
  }
  if (max !== undefined && value > max + slack(max)) {
    return both ? `${written} is above its range ${shown}` : `${written} is above its highest value, ${range.max}${suffix}`;
  }
  // On a bound that is not in the range itself (#445).
  const on = (bound: number | undefined) => bound !== undefined && Math.abs(value - bound) <= slack(bound);
  if ((bounds.minExclusive && on(min)) || (bounds.maxExclusive && on(max))) {
    return `${written} is not in its range ${shown}, which leaves out ${on(max) && bounds.maxExclusive ? range.max : range.min}${suffix} itself`;
  }
  return null;
}

/** What is wrong with an attribute that has a value for each entry of a list: the first entry's problem, with its name; or null. */
export function entriesRangeProblem(attribute: RangeCheckAttribute & { id: string; name: string }, lists: ValueList[]): string | null {
  for (const { of, ...each } of unfoldAttributes<GraphAttribute>([attribute as GraphAttribute], lists)) {
    const problem = of && rangeProblem(each);
    if (problem) return `for ${of.entry.name}, ${problem}`;
  }
  return null;
}

/**
 * One issue per attribute of the given elements whose value lies outside its
 * range, or whose range runs backwards. A calculated value is the one the
 * calculator gives, when there is one: the stored value may be out of date.
 */
export function outOfRangeIssues(
  elements: Array<{ id: string; attributes?: RangeCheckAttribute[] | null }>,
  calculator?: Pick<RelatedCalculator, "calculatedValues" | "element"> & Partial<Pick<RelatedCalculator, "overMoments" | "value">>,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const during = calculator ? outOfRangeDuring(elements, calculator) : new Map<RangeCheckAttribute, string>();
  for (const element of elements) {
    for (const attribute of element.attributes ?? []) {
      const sometime = during.get(attribute);
      if (sometime) {
        issues.push({ type: "node", id: element.id, message: `"${(attribute.name ?? "").trim() || "An attribute"}": ${sometime}.` });
        continue;
      }
      const calculated = attribute.type !== "number" && !!attribute.id && !!cleanRange(attribute.range);
      const value =
        calculated && calculator?.element(element.id) ? calculator.calculatedValues(element.id).get(attribute.id!) : attribute.value;
      const problem = rangeProblem({ ...attribute, value });
      if (!problem) continue;
      issues.push({ type: "node", id: element.id, message: `"${(attribute.name ?? "").trim() || "An attribute"}": ${problem}.` });
    }
  }
  return issues;
}

/**
 * Ranges copied from a type before they kept their unit (#621): the element's
 * attribute is in another unit than the type's, but its range still has the
 * type's numbers, so 125 mmHg reads as 125 kPa. Nothing is said where the
 * numbers mean the same in both units (0, or m3 and m³).
 */
export function rangeUnitIssues(
  elements: Array<{ id: string; attributes?: Array<RangeCheckAttribute & { inheritedFrom?: unknown }> | null }>,
  types: Array<{ id: string; attributes?: unknown }>,
): ValidationIssue[] {
  const byId = new Map(types.map((type) => [type.id, type.attributes]));
  return elements.flatMap((element) =>
    (element.attributes ?? []).flatMap((attribute): ValidationIssue[] => {
      const range = cleanRange(attribute.range);
      const from = attribute.inheritedFrom as { nodeId?: unknown; attrId?: unknown } | null | undefined;
      if (!range || range.unit || !from || !canHaveRange(attribute.type)) return [];
      const defined = byId.get(String(from.nodeId));
      const typeAttribute = Array.isArray(defined)
        ? (defined as RangeCheckAttribute[]).find((candidate) => candidate?.id === from.attrId)
        : undefined;
      if (!typeAttribute || !sameBounds(range, typeAttribute.range)) return [];
      const [own, meant] = [unitText(attribute.unit), rangeWithUnit(typeAttribute)?.unit];
      if (!own || !meant || own === meant) return [];
      const converted = convertedRange(range, meant, own);
      if (converted && sameBounds(converted, convertedRange(range, own, own))) return [];
      return [
        {
          type: "node",
          id: element.id,
          message: `"${(attribute.name ?? "").trim() || "An attribute"}": its range ${rangeText(range, own)} has the numbers of its type's range, ${rangeText(typeAttribute.range, typeAttribute.unit)}, but another unit. "Use the type's" in the element's panel gives it the type's.`,
        },
      ];
    }),
  );
}

/** Of the solver's last digits: a tank filled to its brim is not over it. */
const SPAN_TOLERANCE = 1e-6;

/** What is outside its range at some moment of a balance space's time span, with the first moment it is. */
function outOfRangeDuring(
  elements: Array<{ id: string; attributes?: RangeCheckAttribute[] | null }>,
  calculator: Partial<Pick<RelatedCalculator, "overMoments" | "value">>,
): Map<RangeCheckAttribute, string> {
  const found = new Map<RangeCheckAttribute, string>();
  if (!calculator.overMoments || !calculator.value) return found;
  type Watched = { id: string; attribute: RangeCheckAttribute };
  const read = ({ id, attribute }: Watched) => {
    try {
      return calculator.value!(id, attribute.id!);
    } catch {
      return null;
    }
  };
  const watched: Watched[] = elements.flatMap((element) =>
    (element.attributes ?? [])
      .filter((attribute) => attribute.type !== "number" && !!attribute.id && canHaveRange(attribute.type) && !!cleanRange(attribute.range))
      .map((attribute) => ({ id: element.id, attribute })),
  );
  if (watched.length === 0) return found;
  // How large each gets: what counts as a rounding of a bound at 0.
  const largest = new Map(watched.map((item) => [item, 0]));
  calculator.overMoments(watched, read, (item) => {
    const value = read(item);
    if (typeof value === "number") largest.set(item, Math.max(largest.get(item)!, Math.abs(value)));
  });
  calculator.overMoments(watched, read, (item, moment) => {
    const { attribute } = item;
    const value = read(item);
    if (typeof value !== "number" || found.has(attribute)) return false;
    const range = boundsInOwnUnit(cleanRange(attribute.range)!, attribute.unit) ?? {};
    const near = [range.min, range.max].some((bound) => bound !== undefined && Math.abs(value - Number(bound)) <= SPAN_TOLERANCE * largest.get(item)!);
    const problem = near ? null : rangeProblem({ ...attribute, value: Number(value.toPrecision(6)) });
    if (problem) found.set(attribute, `${moment}, ${problem}`);
    return !!problem;
  });
  return found;
}

/**
 * The same for the attributes of relationships (#353): a mark of 11 where the
 * range is 1 to 10. The issue names the relationship by its two ends.
 */
export function outOfRangeRelationshipIssues(
  relationships: Array<{ id: string; source: string; target: string; name?: string; attributes?: RangeCheckAttribute[] | null }>,
  graph: Pick<RelatedGraph, "elements">,
  calculator?: Pick<RelatedCalculator, "currentValue" | "link">,
): ValidationIssue[] {
  if (!relationships.some((relationship) => relationship.attributes?.some((attribute) => cleanRange(attribute?.range)))) return [];
  const names = new Map(graph.elements.map((element) => [element.id, element.name.trim()]));
  const nameOf = (id: string) => names.get(id) || "an unnamed element";
  const issues: ValidationIssue[] = [];
  for (const relationship of relationships) {
    const attributes = relationship.attributes ?? [];
    for (const attribute of attributes) {
      if (!cleanRange(attribute.range)) continue;
      const link = calculator?.link(relationship.id) ?? { id: `range:${relationship.id}`, name: relationship.name ?? "", type: "", attributes: attributes as GraphAttribute[] };
      const value = calculator ? calculator.currentValue(link, attribute as GraphAttribute) : attribute.value;
      const problem = rangeProblem({ ...attribute, value });
      if (!problem) continue;
      const label = relationship.name?.trim() ? `"${relationship.name.trim()}"` : "The relationship";
      issues.push({
        type: "edge",
        id: relationship.id,
        message: `${label} from ${nameOf(relationship.source)} to ${nameOf(relationship.target)}: "${(attribute.name ?? "").trim() || "An attribute"}": ${problem}.`,
      });
    }
  }
  return issues;
}

/**
 * What `lowest([x])` and `highest([x])` give: the bound of the attribute's
 * range, as a number in the attribute's unit, entered or calculated (#457);
 * undefined when that bound is not set, and the attribute's value stands for it.
 */
export function rangeBound(
  attribute: { name?: string; type?: string; unit?: string; range?: unknown },
  which: RangeBound,
  displayName = attribute.name ?? "",
): number | undefined {
  if (!canHaveRange(attribute.type)) {
    throw new Error(`${which}([${displayName}]) reads the range of a number, entered or calculated; "${displayName}" is not one.`);
  }
  const side = which === "lowest" ? "min" : "max";
  const range = cleanRange(attribute.range);
  if (range?.[side] === undefined) return undefined;
  const bounds = boundsInOwnUnit(range, attribute.unit);
  if (!bounds) {
    throw new Error(`${which}([${displayName}]) is ${range[side]} ${range.unit}, which does not convert to the attribute's unit${attribute.unit?.trim() ? `, ${attribute.unit.trim()}` : ""}.`);
  }
  const bound = bounds[side];
  return bound === undefined ? undefined : Number(bound);
}
