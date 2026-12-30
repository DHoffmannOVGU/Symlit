import assert from "node:assert/strict";
import test from "node:test";
import type { NodeAttribute } from "../types";
import { columnTotal, totalNotes } from "./table-totals";

/* The sum under a number column of the elements table (#642). */

const attribute = (name: string, value: string, unit = "", type: NodeAttribute["type"] = "number", formula?: string) =>
  ({ id: name, name, type, value, unit, formula }) as NodeAttribute;
const cost = (...cells: Array<[string, string?, NodeAttribute["type"]?]>) => cells.map(([value, unit, type]) => ({ attributes: [attribute("Cost", value, unit, type)] }));
const sumOf = (rows: Array<{ attributes: NodeAttribute[] }>, column = "cost") => {
  const total = columnTotal(rows, column);
  return total && (total.sum === null ? total.units : [total.sum, total.unit, ...totalNotes(total)]);
};

test("a column of numbers is added up, without rounding noise", () => {
  assert.deepEqual(sumOf(cost(["120", "€"], ["80.5", "€"], ["", "€"])), ["200.5", "€"]);
  assert.deepEqual(sumOf(cost(["0.1"], ["0.2"])), ["0.3", ""]);
});

test("nothing is said where there is nothing to add up", () => {
  assert.equal(sumOf(cost(["120", "€"])), null);
  assert.equal(sumOf(cost(["oak", "", "string"], ["12", "", "string"])), null);
  assert.equal(sumOf(cost(["20", "°C"], ["21", "°C"])), null);
  assert.equal(sumOf(cost(["20", "%"], ["21", "%"])), null);
});

test("values in other units are converted and counted; those that do not convert give no sum", () => {
  assert.deepEqual(sumOf(cost(["1", "t"], ["500", "kg"])), ["1.5", "t", "1 converted to t"]);
  assert.deepEqual(sumOf(cost(["120", "mmHg"], ["18", "kPa"])), ["255.0111", "mmHg", "1 converted to mmHg"]);
  assert.deepEqual(sumOf(cost(["1", "t"], ["500", "m"])), ["t", "m"]);
  assert.deepEqual(sumOf(cost(["1", "t"], ["500", ""])), ["t", ""]);
});

test("a total over other elements is not added to them, also when a formula reads it", () => {
  const parts = [{ attributes: [attribute("mass", "3", "kg")] }, { attributes: [attribute("mass", "4", "kg")] }];
  const whole = { attributes: [attribute("mass", "7", "kg", "related", 'sum([mass] of "consists of")')] };
  assert.deepEqual(sumOf([whole, ...parts], "mass"), ["7", "kg", "without 1 calculated over other elements"]);
  const withMargin = { attributes: [attribute("parts", "7", "kg", "related"), attribute("mass", "8", "kg", "derived", "[parts] + 1")] };
  assert.deepEqual(sumOf([withMargin, ...parts], "mass"), ["7", "kg", "without 1 calculated over other elements"]);
  const own = { attributes: [attribute("length", "2"), attribute("mass", "8", "kg", "derived", "[length] * 4")] };
  assert.deepEqual(sumOf([own, ...parts], "mass"), ["15", "kg"]);
});

test("a value that is no number is said to be left out", () => {
  assert.deepEqual(sumOf(cost(["ca. 14", "€"], ["10", "€"], ["5", "€"])), ["15", "€", "without 1 that is no number"]);
});
