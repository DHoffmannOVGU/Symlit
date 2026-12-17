import assert from "node:assert/strict";
import test from "node:test";
import type { ModelRule } from "./contracts";
import type { RelatedGraph } from "./related-formula";
import { checkId, graphWith, marginOf, WhatIf, whatIfKey } from "./what-if";

/** A bike with a battery: range from the battery's capacity, total mass from both. */
const graph = (): RelatedGraph => ({
  elements: [
    {
      id: "bike",
      name: "Family bike",
      type: "Cargo bike",
      attributes: [
        { id: "rider", name: "rider mass", type: "number", unit: "kg", value: "75", range: { min: "50", max: "120" } },
        { id: "consumption", name: "consumption", type: "number", unit: "Wh/km", value: "12" },
        { id: "colour", name: "colour", type: "string", value: "red" },
        { id: "limit", name: "permissible total weight", type: "number", unit: "kg", value: "200" },
        { id: "capacity", name: "battery capacity", type: "related", unit: "Wh", formula: 'sum([capacity] of "consists of")' },
        { id: "range", name: "assisted range", type: "derived", unit: "km", formula: "[battery capacity] / [consumption]" },
        { id: "total", name: "total mass", type: "related", unit: "kg", formula: '[rider mass] + 30 + sum([mass] of "consists of")' },
      ],
    },
    {
      id: "battery",
      name: "PowerTube",
      type: "Battery",
      attributes: [
        { id: "capacity", name: "capacity", type: "number", unit: "Wh", value: "600" },
        { id: "mass", name: "mass", type: "number", unit: "kg", value: "4" },
        { id: "price", name: "price", type: "number", unit: "EUR", value: "900" },
      ],
    },
  ],
  relationships: [{ id: "r1", source: "bike", target: "battery", name: "consists of" }],
});

const rules: ModelRule[] = [
  { id: "short", name: "Range below 60 km", enabled: true, targetType: "Cargo bike", expression: "[assisted range] < 60", outcome: { kind: "issue", severity: "error" } },
  { id: "heavy", name: "Too heavy", enabled: true, targetType: "Cargo bike", expression: "[total mass] > [permissible total weight]", outcome: { kind: "issue", severity: "error" } },
  { id: "red", name: "Red and heavy", enabled: true, targetType: "Cargo bike", expression: '[colour] = "red" and [total mass] > 150', outcome: { kind: "tag", label: "red and heavy" } },
  { id: "off", name: "Switched off", enabled: false, targetType: "all", expression: "[mass] > 1", outcome: { kind: "tag", label: "off" } },
  { id: "old", name: "No name", enabled: true, targetType: "all", check: "missing-name" },
];

const whatIf = () => new WhatIf(graph(), [{ rules, elementIds: ["bike", "battery"] }, { rules, elementIds: ["bike"] }]);

test("a check is one rule for one element it looks at, once", () => {
  assert.deepEqual(whatIf().checkIds, [checkId("short", "bike"), checkId("heavy", "bike"), checkId("red", "bike")]);
});

test("the model as it stands: what holds, and both sides of a comparison", () => {
  const state = whatIf().evaluate([]);
  assert.deepEqual(state.checks, [
    { holds: true, left: 50, right: 60 },
    { holds: false, left: 109, right: 200 },
    { holds: false },
  ]);
  assert.deepEqual(state.results, [600, 50, 109]);
});

test("other values go through formulas and relationships, and leave the model alone", () => {
  const model = graph();
  const desk = new WhatIf(model, [{ rules, elementIds: ["bike", "battery"] }]);
  const state = desk.evaluate([
    { elementId: "battery", attributeId: "capacity", value: 780 },
    { elementId: "bike", attributeId: "rider", value: 170 },
  ]);
  assert.deepEqual(state.checks.map((check) => check.holds), [false, true, true]);
  assert.deepEqual(state.results, [780, 65, 204]);
  assert.equal(model.elements[1].attributes[0].value, "600");
  assert.deepEqual(desk.evaluate([]).results, [600, 50, 109]);
});

test("only entered numbers take another value", () => {
  const changed = graphWith(graph(), [
    { elementId: "bike", attributeId: "colour", value: 3 },
    { elementId: "bike", attributeId: "range", value: 99 },
    { elementId: "gone", attributeId: "x", value: 1 },
    { elementId: "battery", attributeId: "mass", value: 5.5 },
  ]);
  assert.equal(changed.elements[0].attributes[2].value, "red");
  assert.equal(changed.elements[0].attributes[5].value, undefined);
  assert.equal(changed.elements[1].attributes[1].value, "5.5");
});

test("the desk names the entered numbers each check was calculated from, through formulas and relationships", () => {
  const desk = whatIf().desk();
  const byRule = new Map(desk.checks.map((check) => [check.ruleId, check]));
  assert.deepEqual(byRule.get("short")!.reads.sort(), [whatIfKey("battery", "capacity"), whatIfKey("bike", "consumption")].sort());
  assert.deepEqual(
    byRule.get("heavy")!.reads.sort(),
    [whatIfKey("battery", "mass"), whatIfKey("bike", "limit"), whatIfKey("bike", "rider")].sort(),
  );
  assert.deepEqual(
    { operator: byRule.get("heavy")!.operator, left: byRule.get("heavy")!.leftName, right: byRule.get("heavy")!.rightName, unit: byRule.get("heavy")!.unit },
    { operator: ">", left: "total mass", right: "permissible total weight", unit: "kg" },
  );
  assert.equal(byRule.get("red")!.operator, undefined);
  // A number no rule reads (the price) is not on the desk; a range comes along.
  assert.deepEqual(desk.numbers.map((number) => number.name).sort(), ["capacity", "consumption", "mass", "permissible total weight", "rider mass"]);
  const rider = desk.numbers.find((number) => number.name === "rider mass")!;
  assert.deepEqual({ value: rider.value, min: rider.min, max: rider.max, checks: rider.checks }, { value: 75, min: 50, max: 120, checks: 2 });
  assert.deepEqual(desk.results.map((result) => result.name), ["battery capacity", "assisted range", "total mass"]);
});

test("a grid gives each asked check over two numbers, the lowest row first", () => {
  const grid = whatIf().grid(
    [{ elementId: "bike", attributeId: "consumption", value: 10 }],
    { elementId: "battery", attributeId: "capacity", from: 400, to: 800, steps: 3 },
    { elementId: "bike", attributeId: "rider", from: 50, to: 170, steps: 2 },
    [checkId("short", "bike"), checkId("heavy", "bike"), "unknown"],
  );
  assert.deepEqual(grid.checkIds, [checkId("short", "bike"), checkId("heavy", "bike")]);
  // Range = capacity / 10: 40, 60, 80 km. Total mass = rider + 34: 84 and 204 kg.
  assert.deepEqual(grid.holds, ["100100", "000111"]);
  assert.deepEqual(grid.margins[0], [-20, 0, 20, -20, 0, 20]);
  assert.deepEqual(grid.margins[1], [116, 116, 116, -4, -4, -4]);
});

test("the margin is positive while a rule does not hold", () => {
  assert.equal(marginOf("<", 66, 60), 6);
  assert.equal(marginOf("<=", 47, 60), -13);
  assert.equal(marginOf(">", 157, 200), 43);
  assert.equal(marginOf(">=", 230, 200), -30);
});
