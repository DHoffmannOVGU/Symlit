import { displayAttributeValue } from "@shared/attribute-values";
import { parseIsoDate } from "@shared/value-comparison";
import type { NodeAttribute } from "../types";

/** The column a table is sorted by. */
export type TableSort = { column: string; descending: boolean };

/** What a click on a heading does: ascending, descending, then the table's own order again. */
export function nextSort(current: TableSort | null, column: string): TableSort | null {
  if (current?.column !== column) return { column, descending: false };
  return current.descending ? null : { column, descending: true };
}

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** A cell as it is sorted: a number, or a date in time, or else its text; "" when it is empty. */
export function sortKeyOf(attribute: Pick<NodeAttribute, "type" | "value"> | undefined): number | string {
  if (!attribute) return "";
  const text = displayAttributeValue(attribute).trim();
  if (text === "") return "";
  if (attribute.type === "date") return parseIsoDate(text) ?? text;
  if (attribute.type === "string" || attribute.type === "list") return text;
  const number = Number(text);
  return Number.isFinite(number) ? number : text;
}

/** The rows in the order of a column. Empty cells come last either way; rows that are equal keep their order. */
export function sortRows<Row>(rows: Row[], keyOf: (row: Row) => number | string, descending: boolean): Row[] {
  const direction = descending ? -1 : 1;
  return rows
    .map((row) => ({ row, key: keyOf(row) }))
    .sort((a, b) => {
      if (a.key === "" || b.key === "") return (a.key === "" ? 1 : 0) - (b.key === "" ? 1 : 0);
      if (typeof a.key === "number" && typeof b.key === "number") return direction * (a.key - b.key);
      // Numbers before texts, where a column has both.
      if (typeof a.key !== typeof b.key) return typeof a.key === "number" ? -1 : 1;
      return direction * collator.compare(String(a.key), String(b.key));
    })
    .map(({ row }) => row);
}
