/**
 * The range of a Number attribute: the lowest and highest value it may take,
 * beside its current value. It records engineering knowledge (a battery of
 * 400 to 750 Wh, a tolerance) that a single number loses. Formulas and rules
 * keep calculating with the current value; Validate says when that value lies
 * outside its range. Bounds are stored as entered, like values: strings.
 */
import type { ValidationIssue } from "./model-validation";
import { FormulaPendingError, type RangeBound } from "./formula";

export interface AttributeRange {
  min?: string;
  max?: string;
}

/** Only entered numbers have a range; a calculated value follows its formula. */
export const canHaveRange = (type: string | undefined) => type === "number";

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
  name?: string;
  type?: string;
  value?: unknown;
  unit?: string;
  range?: unknown;
}

/**
 * What is wrong with a Number attribute's range, or null: a lowest value
 * above the highest, or a current value outside the range. An empty value is
 * not checked: it is not known yet.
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

/**
 * One issue per Number attribute of the given elements whose value lies
 * outside its range, or whose range runs backwards.
 */
export function outOfRangeIssues(
  elements: Array<{ id: string; attributes?: RangeCheckAttribute[] | null }>,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  for (const element of elements) {
    for (const attribute of element.attributes ?? []) {
      const problem = rangeProblem(attribute);
      if (!problem) continue;
      issues.push({ type: "node", id: element.id, message: `"${(attribute.name ?? "").trim() || "An attribute"}": ${problem}.` });
    }
  }
  return issues;
}

/**
 * What `lowest([x])` and `highest([x])` give: the bound of the attribute's
 * range, as a number. Only an entered Number has a range; a bound that is
 * not set makes the formula not calculated yet, so ifempty can fall back.
 */
export function rangeBound(
  attribute: { name?: string; type?: string; range?: unknown },
  which: RangeBound,
  displayName = attribute.name ?? "",
): number {
  if (!canHaveRange(attribute.type)) {
    throw new Error(`${which}([${displayName}]) reads the range of a Number attribute; "${displayName}" is not one.`);
  }
  const bound = cleanRange(attribute.range)?.[which === "lowest" ? "min" : "max"];
  if (bound === undefined) throw new FormulaPendingError(`"${displayName}" has no ${which} value in its range yet.`);
  return Number(bound);
}
