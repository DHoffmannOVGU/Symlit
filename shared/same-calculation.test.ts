import { test } from "node:test";
import assert from "node:assert/strict";
import { calculatorAfter, calculatorFor } from "./model-rules";
import type { GraphAttribute, GraphElement, RelatedGraph } from "./related-formula";
import { sameCalculation } from "./same-calculation";

const number = (value: string): GraphAttribute => ({ id: "in", name: "in", type: "number", value });
const stock = (value?: string, formula = "starts at 0 changes by [in] per h"): GraphAttribute => ({ id: "level", name: "level", type: "stock", formula, value });
const tank = (attributes: GraphAttribute[]): GraphElement => ({ id: "tank", name: "tank", type: "Tank", attributes });
const graph = (attributes: GraphAttribute[], more: Partial<RelatedGraph> = {}): RelatedGraph => ({
  elements: [tank(attributes)],
  relationships: [{ id: "r", source: "tank", target: "tank", name: "feeds", attributes: [{ id: "flow", name: "flow", type: "derived", formula: "1", value: "1" }] }],
  spaces: [{ id: "s", name: "Plant", members: ["tank"], time: { span: 2, step: 1, unit: "h" } }],
  typeParents: new Map([["a", new Set(["b"])]]),
  ...more,
});

test("the results stored with formulas make no difference", () => {
  assert.ok(sameCalculation(graph([number("5"), stock()]), graph([number("5"), stock("10")])));
  assert.ok(sameCalculation(graph([number("5"), { ...stock(), values: { a: "1" } }]), graph([number("5"), { ...stock(), values: { a: "2" } }])));
  assert.ok(sameCalculation(graph([{ ...number("5"), options: undefined }]), graph([number("5")])), "an undefined field is an absent one");
});

test("whatever a calculation reads does", () => {
  const before = graph([number("5"), stock("10")]);
  const others: Record<string, RelatedGraph> = {
    "an entered value": graph([number("6"), stock("10")]),
    "a formula": graph([number("5"), stock("10", "starts at 1 changes by [in] per h")]),
    "a kind of attribute": graph([number("5"), { ...stock("10"), type: "number" }]),
    "an attribute more": graph([number("5"), stock("10"), { ...number("1"), id: "x", name: "x" }]),
    "a name": { ...before, elements: [{ ...before.elements[0], name: "vat" }] },
    "an element more": { ...before, elements: [...before.elements, { ...tank([]), id: "other" }] },
    "a relationship": { ...before, relationships: [] },
    "a value stored on a relationship": { ...before, relationships: [{ ...before.relationships[0], attributes: [{ id: "flow", name: "flow", type: "derived", formula: "1", value: "2" }] }] },
    "a time": graph([number("5"), stock("10")], { spaces: [{ id: "s", name: "Plant", members: ["tank"], time: { span: 3, step: 1, unit: "h" } }] }),
    "a supertype": graph([number("5"), stock("10")], { typeParents: new Map([["a", new Set(["c"])]]) }),
  };
  for (const [what, other] of Object.entries(others)) assert.ok(!sameCalculation(before, other), what);
});

test("a graph with new results takes over the calculator of the one they came from", () => {
  const before = graph([number("5"), stock()]);
  const calculator = calculatorFor(before);
  const value = calculator.calculatedValues("tank").get("level");
  assert.equal(value, "10");
  assert.equal(calculatorAfter(graph([number("5"), stock(value)]), [before]), calculator);
  const edited = calculatorAfter(graph([number("6"), stock(value)]), [before]);
  assert.notEqual(edited, calculator);
  assert.equal(edited.calculatedValues("tank").get("level"), "12");
});

test("a calculator that has used up half of what it may do is not handed on", () => {
  const before = graph([number("5"), stock()]);
  const calculator = calculatorFor(before);
  calculator.work.spend(calculator.work.limit * 0.6);
  const after = calculatorAfter(graph([number("5"), stock("10")]), [before]);
  assert.notEqual(after, calculator);
  assert.equal(after.calculatedValues("tank").get("level"), "10");
});
