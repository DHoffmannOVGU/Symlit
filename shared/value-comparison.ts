/**
 * Comparing an attribute's value with a fixed value: what a model rule's
 * condition does, and what the `where` of a Related Formula does. Kept in one
 * place so that the two always agree.
 */
import { parseMultiselectValue } from "./attribute-values";
import type { modelRuleOperatorEnum } from "./contracts";

export type ComparisonOperator = (typeof modelRuleOperatorEnum)[number];

/** Operators that need no value to compare with. */
export const OPERATORS_WITHOUT_VALUE: readonly ComparisonOperator[] = ["exists", "missing", "is-true", "is-false"];

const TRUE_WORDS = ["true", "yes", "1"];

/** An ISO 8601 date, as a date attribute stores it, optionally with a time (2022-01-01, 2022-01-01T08:30). */
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/i;

/**
 * The moment an ISO date stands for, in milliseconds, or null when the text
 * is not a valid date. Without a time zone a time is read as UTC, so that a
 * comparison gives the same answer everywhere.
 */
export function parseIsoDate(text: string): number | null {
  const match = ISO_DATE.exec(text.trim());
  if (!match) return null;
  const [, year, month, day, hour, minute, second, zone] = match;
  const iso = `${year}-${month}-${day}T${hour ?? "00"}:${minute ?? "00"}:${second ?? "00"}${zone ? zone.toUpperCase() : "Z"}`;
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return null;
  // Date.parse rolls 2022-02-30 over to March: such a date is not valid.
  const check = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (check.getUTCMonth() !== Number(month) - 1 || check.getUTCDate() !== Number(day)) return null;
  return time;
}
const FALSE_WORDS = ["false", "no", "0"];

const DAY = 24 * 60 * 60 * 1000;

/**
 * An entered value as a formula reads it: a number, or for a date attribute
 * the days since 1970-01-01, so that `[end] - [start]` is a duration in days.
 * NaN when it is neither.
 */
export function formulaNumberOf(raw: string, type?: string): number {
  if (type === "date") {
    const time = parseIsoDate(raw);
    return time === null ? Number.NaN : time / DAY;
  }
  return Number(raw);
}

/**
 * A multiselect value is compared option by option: equals means "one of
 * them is", contains "one of them contains", is set "at least one is chosen".
 * Numbers compare with no option.
 */
function compareChosen(chosen: string[], operator: ComparisonOperator, expected: string): boolean {
  const options = chosen.map((option) => option.toLocaleLowerCase());
  const wanted = expected.toLocaleLowerCase();
  switch (operator) {
    case "exists":
      return options.length > 0;
    case "missing":
      return options.length === 0;
    case "equals":
      return !!wanted && options.includes(wanted);
    case "not-equals":
      return !!wanted && !options.includes(wanted);
    case "contains":
      return !!wanted && options.some((option) => option.includes(wanted));
    default:
      return false;
  }
}

/** Two values that < and > cannot answer: a text and a number, a date and a number, two texts. */
export class NotComparableError extends Error {}

/** Throws NotComparableError unless both values are numbers or both are dates. An empty value is not a mistake here. */
export function assertOrdered(rawValue: unknown, rawExpected: string | undefined): void {
  const sides = [rawValue, rawExpected].map((raw) => {
    const text = raw == null ? "" : String(raw).trim();
    const kind = text === "" ? "empty" : Number.isFinite(Number(text)) ? "number" : parseIsoDate(text) !== null ? "date" : "text";
    const long = text.length > 40 ? `${text.slice(0, 37)}...` : text;
    return { kind, shown: kind === "text" ? `"${long}"` : long };
  });
  const [value, expected] = sides;
  if (value.kind === "empty" || expected.kind === "empty") return;
  if (value.kind === expected.kind && value.kind !== "text") return;
  // The message names the side that is in the way: the text, or else the date.
  const [odd, other] = expected.kind === "text" && value.kind !== "text" || value.kind === "number" ? [expected, value] : [value, expected];
  throw new NotComparableError(`${odd.shown} is a ${odd.kind} and cannot be compared by size with ${other.shown}.`);
}

/**
 * Whether a value satisfies a comparison. `type` is the attribute's kind when
 * the value is an attribute's: a multiselect compares its chosen options, and
 * a Yes/No value equals yes, no, true or false alike. `expectedType` is the
 * same for the other side. Either being a number makes = and != compare numbers.
 */
export function compareValue(
  rawValue: unknown,
  operator: ComparisonOperator,
  rawExpected: string | undefined,
  type?: string,
  expectedType?: string,
): boolean {
  const expected = rawExpected?.trim() ?? "";
  if (!OPERATORS_WITHOUT_VALUE.includes(operator) && !expected) return false;
  if (type === "multiselect") return compareChosen(parseMultiselectValue(rawValue), operator, expected);
  const value = rawValue == null ? "" : String(rawValue).trim();
  const lowerValue = value.toLocaleLowerCase();
  const lowerExpected = expected.toLocaleLowerCase();
  // Yes/No: "= yes" and "= true" mean the same.
  const sameTruth =
    type === "boolean" &&
    ((TRUE_WORDS.includes(lowerValue) && TRUE_WORDS.includes(lowerExpected)) ||
      (FALSE_WORDS.includes(lowerValue) && FALSE_WORDS.includes(lowerExpected)));
  // A number equals the same number written differently (0.30 and 0.3); two texts stay texts ("1.10" is not "1.1").
  const sameNumber = (type === "number" || expectedType === "number") && value !== "" && Number.isFinite(Number(value)) && Number(value) === Number(expected);
  const same = sameTruth || sameNumber || sameDate(value, expected) || lowerValue === lowerExpected;
  switch (operator) {
    case "exists":
      return value.length > 0;
    case "missing":
      return value.length === 0;
    case "equals":
      return same;
    case "not-equals":
      return !same;
    case "contains":
      return lowerValue.includes(lowerExpected);
    case "is-true":
      return TRUE_WORDS.includes(lowerValue);
    case "is-false":
      return FALSE_WORDS.includes(lowerValue);
    default: {
      // An empty value is not smaller or larger than anything: it no longer reads as 0, which
      // made `has [limit] < own [power]` hold for a related element without a limit (#188).
      // A Related Formula treats an empty value as "not calculated yet" before it gets here.
      if (value === "") return false;
      const numericValue = Number(value);
      const numericExpected = Number(expected);
      if (Number.isFinite(numericValue) && Number.isFinite(numericExpected)) return ordered(numericValue, operator, numericExpected);
      // Two dates compare by time: 2023-05-01 > 2022-01-01.
      const dateValue = parseIsoDate(value);
      const dateExpected = parseIsoDate(expected);
      if (dateValue !== null && dateExpected !== null) return ordered(dateValue, operator, dateExpected);
      return false;
    }
  }
}

function ordered(value: number, operator: ComparisonOperator, expected: number): boolean {
  if (operator === "greater-than") return value > expected;
  if (operator === "greater-than-or-equal") return value >= expected;
  if (operator === "less-than") return value < expected;
  return value <= expected;
}

/** Two texts that are the same date, written differently (2022-01-01 and 2022-01-01T00:00). */
function sameDate(value: string, expected: string): boolean {
  const a = parseIsoDate(value);
  return a !== null && a === parseIsoDate(expected);
}
