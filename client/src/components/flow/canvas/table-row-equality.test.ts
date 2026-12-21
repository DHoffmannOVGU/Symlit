import assert from "node:assert/strict";
import test from "node:test";
import { sameContent, sameTableRowProps } from "./table-row-equality";

const onSelect = () => {};

test("a rebuilt row with the same fields, tags and attribute objects is the same", () => {
  const mass = { id: "a1", name: "mass", type: "number", value: "4", options: ["x"] };
  const props = (tags: Array<{ label: string; color?: string }>) => ({
    row: { id: "n1", name: "Pump", attributes: [mass], tags },
    isSelected: false,
    attributeColumns: ["mass"],
    onSelect,
  });
  assert.equal(sameTableRowProps(props([{ label: "heavy", color: "#f00" }]), props([{ label: "heavy", color: "#f00" }])), true);
});

test("any change a row shows makes it different", () => {
  const base = { row: { id: "n1", name: "Pump", attributes: [{ id: "a1", value: "4" }], tags: [] as Array<{ label: string }> }, isSelected: false, columns: ["mass"] };
  const changed = [
    { ...base, isSelected: true },
    { ...base, columns: ["mass", "power"] },
    { ...base, row: { ...base.row, name: "Pump 2" } },
    { ...base, row: { ...base.row, attributes: [{ id: "a1", value: "5" }] } },
    { ...base, row: { ...base.row, tags: [{ label: "heavy" }] } },
    { ...base, onSelect: () => {} },
  ];
  for (const next of changed) assert.equal(sameTableRowProps(base, next), false, JSON.stringify(next));
});

test("new callbacks are a change: only stable handlers let rows skip rendering", () => {
  assert.equal(sameTableRowProps({ onChange: () => {} }, { onChange: () => {} }), false);
});

test("below the depth limit, objects are compared by identity", () => {
  assert.equal(sameContent({ a: { b: 1 } }, { a: { b: 1 } }, 1), false);
  assert.equal(sameContent({ a: { b: 1 } }, { a: { b: 1 } }, 2), true);
  assert.equal(sameContent([1, 2], { 0: 1, 1: 2 }, 3), false);
  assert.equal(sameContent({ a: undefined }, { b: undefined }, 3), false);
  assert.equal(sameContent(Number.NaN, Number.NaN, 0), true);
});
