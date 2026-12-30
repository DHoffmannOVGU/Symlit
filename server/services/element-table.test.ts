import assert from "node:assert/strict";
import test from "node:test";
import { attributeColumns, TableTooLargeError } from "./element-table";

const element = (attributes: Array<{ name: string; unit?: string }>) => ({ data: { attributes: attributes.map((attribute) => ({ type: "string", ...attribute })) } });

test("a table with too many cells is refused with what to do instead", () => {
  const wide = element(Array.from({ length: 2_000 }, (_, index) => ({ name: `a${index}` })));
  const elements = (count: number) => [wide, ...Array.from({ length: count - 1 }, () => element([]))];
  assert.equal(attributeColumns(elements(500)).headings.length, 2_000);
  assert.throws(
    () => attributeColumns(elements(501)),
    (error: TableTooLargeError) => error.status === 400 && /501 elements and 2000 different attributes is too large/.test(error.message),
  );
});

test("headings that differ only in the case of their unit are told apart, also when they are many", () => {
  const units = Array.from({ length: 1 << 15 }, (_, bits) => Array.from("abcdefghijklmno", (letter, at) => (bits & (1 << at) ? letter.toUpperCase() : letter)).join(""));
  const started = performance.now();
  const { headings } = attributeColumns([element(units.map((unit) => ({ name: "x", unit })))]);
  assert.equal(headings[1], "x (Abcdefghijklmno) (attribute)");
  assert.equal(headings[2], "x (aBcdefghijklmno) (attribute 2)");
  assert.equal(new Set(headings.map((heading) => heading.toLowerCase())).size, units.length);
  assert.ok(performance.now() - started < 3_000);
});
