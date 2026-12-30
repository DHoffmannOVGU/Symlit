import { convertedValue, parseUnit } from "@shared/unit-algebra";
import { numberLiteral } from "@shared/formula";
import type { NodeAttribute } from "../types";

/** What stands under a column of the elements table: its sum, or why there is none (#642). */
export type ColumnTotal =
  | {
      sum: string;
      unit: string;
      /** How many values are added up. */
      count: number;
      /** Values in another unit, converted to the sum's. */
      converted: number;
      /** Values calculated over other elements, such as a total mass: added up, they would count those twice. */
      calculatedOver: number;
      /** Entered values that are no number ("ca. 14"). */
      unreadable: number;
    }
  | { sum: null; units: [string, string] };

const unitOf = (attribute: NodeAttribute) => attribute.unit?.trim() ?? "";
const PER_PART = new Set(["%", "‰", "ppm", "ppb"]);
/** 20 °C and 21 °C are not 41 °C, and shares of different wholes do not add up either. */
const addsUp = (unit: string) => !PER_PART.has(unit) && !parseUnit(unit)?.temperature;

/** Whether a value comes from other elements, directly or through the element's own formulas. */
function readsOthers(attribute: NodeAttribute, own: NodeAttribute[], seen = new Set<string>()): boolean {
  if (attribute.type === "related" || attribute.type === "stock") return true;
  if (attribute.type !== "derived" || seen.has(attribute.id)) return false;
  seen.add(attribute.id);
  const names = Array.from((attribute.formula ?? "").matchAll(/\[([^\]]+)\]/g), ([, name]) => name.trim().toLowerCase());
  return own.some((other) => (names.includes(other.name.trim().toLowerCase()) || names.includes(`attr:${other.id}`.toLowerCase())) && readsOthers(other, own, seen));
}

/** The sum of a number column over these rows; null where there is nothing to add up. */
export function columnTotal(rows: Array<{ attributes: NodeAttribute[] }>, column: string): ColumnTotal | null {
  const key = column.trim().toLowerCase();
  let calculatedOver = 0;
  let unreadable = 0;
  const values: Array<{ value: number; unit: string }> = [];
  for (const { attributes } of rows) {
    const attribute = attributes.find((candidate) => candidate.name.trim().toLowerCase() === key);
    if (!attribute || !["number", "derived", "related", "stock"].includes(attribute.type)) continue;
    const text = String(attribute.value ?? "").trim();
    if (text === "") continue;
    const value = Number(text);
    // A formula can give a text or a date; that is no failed number.
    if (!Number.isFinite(value)) unreadable += attribute.type === "number" ? 1 : 0;
    else if (readsOthers(attribute, attributes)) calculatedOver += 1;
    else values.push({ value, unit: unitOf(attribute) });
  }
  if (values.length < 2 || values.some(({ unit }) => !addsUp(unit))) return null;
  const { unit } = values[0];
  const to = parseUnit(unit);
  let sum = 0;
  let converted = 0;
  for (const each of values) {
    if (each.unit === unit) {
      sum += each.value;
      continue;
    }
    const from = parseUnit(each.unit);
    const value = from && to ? convertedValue(each.value, from, to) : null;
    if (value === null) return { sum: null, units: [unit, each.unit] };
    sum += value;
    converted += 1;
  }
  // A converted value is rarely round: 255.0111 mmHg says enough.
  return { sum: numberLiteral(Number(sum.toPrecision(converted > 0 ? 7 : 12))), unit, count: values.length, converted, calculatedOver, unreadable };
}

/** What the sum leaves out or changes, in words; empty when it is simply all of them. */
export function totalNotes(total: Extract<ColumnTotal, { sum: string }>): string[] {
  const { converted, calculatedOver, unreadable, unit } = total;
  return [
    ...(converted > 0 ? [`${converted} converted to ${unit}`] : []),
    ...(calculatedOver > 0 ? [`without ${calculatedOver} calculated over other elements`] : []),
    ...(unreadable > 0 ? [`without ${unreadable} that ${unreadable === 1 ? "is" : "are"} no number`] : []),
  ];
}
