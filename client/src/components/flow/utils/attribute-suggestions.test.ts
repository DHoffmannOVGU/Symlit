import assert from "node:assert/strict";
import test from "node:test";
import type { NodeAttribute } from "../types";
import { attributeLike, attributeSuggestions } from "./attribute-suggestions";

const attribute = (name: string, more: Partial<NodeAttribute> = {}): NodeAttribute =>
  ({ id: `id-${name}`, name, value: "130", unit: "kg", type: "number", ...more }) as NodeAttribute;

test("offers what other relationships have and this one lacks, the most frequent first", () => {
  const others = [[attribute("cost", { unit: "€" }), attribute("weight")], [attribute("Weight ")], undefined, [attribute("length", { unit: "m" })]];
  assert.deepEqual(attributeSuggestions([], others).map(({ name }) => name), ["weight", "cost", "length"]);
  assert.deepEqual(attributeSuggestions([attribute("WEIGHT")], others).map(({ name }) => name), ["cost", "length"]);
  assert.equal(attributeSuggestions([], others, 1).length, 1);
});

test("the same name in another unit is another offer", () => {
  assert.deepEqual(attributeSuggestions([], [[attribute("weight")], [attribute("weight", { unit: "t" })]]).map(({ unit }) => unit), ["kg", "t"]);
});

test("does not offer what a metamodel gives, formulas or tables", () => {
  const others = [
    [
      attribute("from type", { inheritedFrom: { nodeId: "t", attrId: "a" } }),
      attribute("total", { type: "derived", formula: "[attr:x] * 2" }),
      attribute("sum", { type: "related" }),
      attribute("prices", { type: "table" }),
      attribute(" "),
    ],
  ];
  assert.deepEqual(attributeSuggestions([], others), []);
});

test("the new attribute is set up the same, without the other's value or its source", () => {
  const source = attribute("weight", { range: { min: "0" }, metadata: [{ key: "source", value: "scale" }], description: "Net" } as Partial<NodeAttribute>);
  assert.deepEqual(attributeLike(source, "new"), { id: "new", name: "weight", value: "", unit: "kg", type: "number", description: "Net", range: { min: "0" } });
});
