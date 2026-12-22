/**
 * The range of an attribute: the lowest and highest value it may take, beside
 * its current value. It records engineering knowledge (a battery of 400 to
 * 750 Wh, a tolerance, a design limit on a result) that a single number loses.
 * Formulas and rules keep calculating with the current value; Validate says
 * when that value lies outside its range. Bounds are stored as entered, like
 * values: strings.
 */
import type { ValidationIssue } from "./model-validation";
import { type RangeBound } from "./formula";
import { unfoldAttributes, type ValueList } from "./value-lists";
import type { GraphAttribute, RelatedCalculator, RelatedGraph } from "./related-formula";

export interface AttributeRange {
  min?: string;
  max?: string;
}

/** Numbers have a range: entered ones, and calculated ones, where it is a limit on the result (#309). */
export const canHaveRange = (type: string | undefined) => type === "number" || type === "derived" || type === "related" || type === "stock";

const numberText = (raw: unknown): string | undefined => {
  if (typeof raw === "number") return Number.isFinite(raw) ? String(raw) : undefined;
  if (typeof raw !== "string") return undefined;
  const text = raw.trim();
  return text !== "" && Number.isFinite(Number(text)) ? text : undefined;
};

/**
 * The range as stored: bounds that are numbers, trimmed; undefined when
 * neither is set. Lenient about what it reads, so stored data of any shape
 * gives a clean range or none.
 */
export function cleanRange(raw: unknown): AttributeRange | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const min = numberText((raw as { min?: unknown }).min);
  const max = numberText((raw as { max?: unknown }).max);
  if (min === undefined && max === undefined) return undefined;
  return { ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) };
}

export const sameRange = (a: unknown, b: unknown) => {
  const [left, right] = [cleanRange(a), cleanRange(b)];
  return left?.min === right?.min && left?.max === right?.max;
};

/** The range as people read it: "400 – 750 Wh", "≥ 400 Wh", "≤ 750 Wh", or "" when there is none. */
export function rangeText(raw: unknown, unit?: string): string {
  const range = cleanRange(raw);
  if (!range) return "";
  const suffix = unit?.trim() ? ` ${unit.trim()}` : "";
  if (range.min !== undefined && range.max !== undefined) return `${range.min} – ${range.max}${suffix}`;
  if (range.min !== undefined) return `≥ ${range.min}${suffix}`;
  return `≤ ${range.max}${suffix}`;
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
  const min = range.min !== undefined ? Number(range.min) : undefined;
  const max = range.max !== undefined ? Number(range.max) : undefined;
  const shown = rangeText(range, attribute.unit);
  if (min !== undefined && max !== undefined && min > max) {
    return `its range ${shown} runs backwards: the lowest value is above the highest`;
  }
  const raw = attribute.value == null ? "" : String(attribute.value).trim();
  if (raw === "" || !Number.isFinite(Number(raw))) return null;
  const value = Number(raw);
  const unit = attribute.unit?.trim() ? ` ${attribute.unit.trim()}` : "";
  const both = min !== undefined && max !== undefined;
  if (min !== undefined && value < min) {
    return both ? `${raw}${unit} is below its range ${shown}` : `${raw}${unit} is below its lowest value, ${range.min}${unit}`;
  }
  if (max !== undefined && value > max) {
    return both ? `${raw}${unit} is above its range ${shown}` : `${raw}${unit} is above its highest value, ${range.max}${unit}`;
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
    const range = cleanRange(attribute.range)!;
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
 * range, as a number, entered or calculated (#457); undefined when that bound
 * is not set, and the attribute's value stands for it.
 */
export function rangeBound(
  attribute: { name?: string; type?: string; range?: unknown },
  which: RangeBound,
  displayName = attribute.name ?? "",
): number | undefined {
  if (!canHaveRange(attribute.type)) {
    throw new Error(`${which}([${displayName}]) reads the range of a number, entered or calculated; "${displayName}" is not one.`);
  }
  const bound = cleanRange(attribute.range)?.[which === "lowest" ? "min" : "max"];
  return bound === undefined ? undefined : Number(bound);
}
