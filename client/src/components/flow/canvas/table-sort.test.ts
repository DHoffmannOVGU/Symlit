import assert from "node:assert/strict";
import { test } from "node:test";
import { dateInputType } from "@shared/attribute-values";
import { nextSort, sortKeyOf, sortRows } from "./table-sort";

const order = (type: string, values: Array<string | null>, descending = false) =>
  sortRows(values, (value) => (value === null ? "" : sortKeyOf({ type, value } as never)), descending);

test("numbers sort as numbers and dates in time, empty cells last either way", () => {
  assert.deepEqual(order("number", ["10", "", "9", null, "-1"]), ["-1", "9", "10", "", null]);
  assert.deepEqual(order("related", ["10", "", "9"], true), ["10", "9", ""]);
  assert.deepEqual(order("date", ["2026-01-15T00:15", "2026-01-15", "2025-12-31"]), ["2025-12-31", "2026-01-15", "2026-01-15T00:15"]);
});

test("texts sort without case, numbers in them as numbers, and equal rows keep their order", () => {
  assert.deepEqual(order("string", ["Item 10", "item 9", "Äpfel"]), ["Äpfel", "item 9", "Item 10"]);
  const rows = [{ id: 1, v: "a" }, { id: 2, v: "A" }, { id: 3, v: "a" }];
  assert.deepEqual(sortRows(rows, (row) => row.v, true).map((row) => row.id), [1, 2, 3]);
});

test("a heading goes ascending, descending, then back", () => {
  const first = nextSort(null, "name");
  assert.deepEqual(first, { column: "name", descending: false });
  const second = nextSort(first, "name");
  assert.deepEqual(second, { column: "name", descending: true });
  assert.equal(nextSort(second, "name"), null);
  assert.deepEqual(nextSort(second, "type"), { column: "type", descending: false });
});

test("a date is entered in a field that can show what is stored (#420)", () => {
  assert.equal(dateInputType(""), "date");
  assert.equal(dateInputType("2026-01-15"), "date");
  assert.equal(dateInputType("2026-01-15T00:15"), "datetime-local");
  assert.equal(dateInputType("2026-01-15T00:15:00Z"), "text");
  assert.equal(dateInputType("2026-01-15 00:15"), "text");
  assert.equal(dateInputType("2030-13-45"), "text");
});
