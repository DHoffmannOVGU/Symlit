import assert from "node:assert/strict";
import test from "node:test";
import type { NodeAttribute } from "@/components/flow/types";
import { guessColumns, hasHeadings, readCell, readCells, readHeading, readRows } from "./pasted-rows";

const attribute = (id: string, type: NodeAttribute["type"], more: Partial<NodeAttribute> = {}): NodeAttribute => ({ id, name: id, type, value: "", unit: "", ...more });
const part = [
  attribute("mass", "number", { unit: "kg" }),
  attribute("total", "derived", { formula: "1" }),
  attribute("status", "list", { options: ["in use", "spare"] }),
];

test("cells of a spreadsheet: tabs, line breaks, quoted cells, and quotes that are inches", () => {
  assert.deepEqual(readCells("Name\tmass\r\nPump\t3,2\r\n\r\n"), [["Name", "mass"], ["Pump", "3,2"]]);
  assert.deepEqual(readCells('"two\nlines"\t"say ""hi"""\nTV 24"\tx'), [["two\nlines", 'say "hi"'], ['TV 24"', "x"]]);
  assert.deepEqual(readCells('"A" pump\t1\nB'), [['"A" pump', "1"], ["B", ""]]);
  assert.deepEqual(readCells("  \n"), []);
});

test("a heading gives its unit in brackets or after in", () => {
  assert.deepEqual(readHeading("mass [kg]"), { name: "mass", unit: "kg" });
  assert.deepEqual(readHeading("Mass (g)"), { name: "Mass", unit: "g" });
  assert.deepEqual(readHeading("mass in kg"), { name: "mass", unit: "kg" });
  assert.deepEqual(readHeading("price (net)"), { name: "price (net)", unit: "" });
});

test("the first row is headings when it names a column or stands over numbers", () => {
  assert.equal(hasHeadings(readCells("Name\nPump\nTank"), []), true);
  assert.equal(hasHeadings(readCells("Teil\tMass [g]\nPump\t3"), part), true);
  assert.equal(hasHeadings(readCells("Teil\tGewicht\nPump\t3"), []), true);
  assert.equal(hasHeadings(readCells("Pump\t3\nTank\t4"), part), false);
  assert.equal(hasHeadings(readCells("Pump\nTank"), part), false);
});

test("columns: by heading, else in the type's order; unknown ones are new only without a type", () => {
  const headed = readCells("status\tName\tcolour\nspare\tPump\tred");
  assert.deepEqual(guessColumns(headed, true, part, true), [{ kind: "attribute", id: "status" }, { kind: "name" }, { kind: "none" }]);
  assert.deepEqual(guessColumns(readCells("Name\tmass [kg]\tcolour\nPump\t3\tred"), true, [], false), [
    { kind: "name" },
    { kind: "new", name: "mass", unit: "kg", type: "number" },
    { kind: "new", name: "colour", unit: "", type: "string" },
  ]);
  // Calculated attributes take no value.
  assert.deepEqual(guessColumns(readCells("Pump\t3\tspare\tx"), false, part, true), [
    { kind: "name" }, { kind: "attribute", id: "mass" }, { kind: "attribute", id: "status" }, { kind: "none" },
  ]);
});

test("cells are read as their attribute needs them, and what cannot be is said", () => {
  const mass = part[0];
  assert.equal(readCell(mass, "3,2").value, "3.2");
  assert.equal(readCell(mass, "3200 g").value, "3.2");
  assert.equal(readCell(mass, "500", "g").value, "0.5");
  assert.match(readCell(mass, "1,200").problem!, /two numbers/);
  assert.match(readCell(mass, "1,200", "g").problem!, /two numbers/);
  assert.match(readCell(mass, "3 m").problem!, /does not convert/);
  assert.match(readCell(attribute("n", "number"), "3 kg").problem!, /has none/);
  assert.equal(readCell(part[2], "SPARE").value, "spare");
  assert.match(readCell(part[2], "gone").problem!, /options/);
  assert.equal(readCell(attribute("ok", "boolean"), "ja").value, "true");
  assert.equal(readCell(attribute("d", "date"), "1.3.2026").value, "2026-03-01");
  assert.match(readCell(attribute("d", "date"), "31.2.2026").problem!, /Not a date/);
  assert.match(readCell(attribute("d", "date"), "3/1/2026").problem!, /Not a date/);
  assert.equal(readCell(attribute("m", "multiselect", { options: ["a", "b, c"] }), "b, c").value, JSON.stringify(["b, c"]));
});

test("rows give elements; a row without a name is left out, a cell that cannot be read stays empty", () => {
  const cells = readCells("Name\tmass\nPump\t3,2\nTank\t1,200\n\t5\nValve\t");
  const rows = readRows(cells, true, guessColumns(cells, true, part, true), part);
  assert.deepEqual(rows.elements.map(({ name, values }) => [name, values]), [["Pump", { mass: "3.2" }], ["Tank", { mass: "" }], ["Valve", {}]]);
  assert.equal(rows.nameless, 1);
  assert.deepEqual(rows.problems.map(({ row, column }) => [row, column]), [[2, 1]]);
});
