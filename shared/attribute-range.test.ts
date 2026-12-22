import assert from "node:assert/strict";
import test from "node:test";
import { canHaveRange, cleanRange, outOfRangeIssues, rangeProblem, rangeText } from "./attribute-range";

test("a range keeps bounds that are numbers, trimmed, and is gone when neither is set", () => {
  assert.deepEqual(cleanRange({ min: " 400 ", max: "750" }), { min: "400", max: "750" });
  assert.deepEqual(cleanRange({ min: "", max: "750" }), { max: "750" });
  assert.deepEqual(cleanRange({ min: 0 }), { min: "0" });
  assert.deepEqual(cleanRange({ min: "-2.5e3" }), { min: "-2.5e3" });
  assert.equal(cleanRange({ min: "a lot", max: " " }), undefined);
  assert.equal(cleanRange({ min: Infinity }), undefined);
  assert.equal(cleanRange(null), undefined);
  assert.equal(cleanRange("400-750"), undefined);
});

test("a range reads as both bounds, or the one that is set, with the unit", () => {
  assert.equal(rangeText({ min: "400", max: "750" }, "Wh"), "400 – 750 Wh");
  assert.equal(rangeText({ min: "400" }, " Wh "), "≥ 400 Wh");
  assert.equal(rangeText({ max: "750" }), "≤ 750");
  assert.equal(rangeText(undefined, "Wh"), "");
});

test("numbers have a range, entered or calculated", () => {
  for (const type of ["number", "derived", "related"]) assert.equal(canHaveRange(type), true);
  for (const type of ["string", "date", "list", undefined]) assert.equal(canHaveRange(type), false);
});

test("a value outside its range, or a range that runs backwards, is a problem; an empty value is not", () => {
  const battery = { name: "capacity", type: "number", unit: "Wh", range: { min: "400", max: "750" } };
  assert.equal(rangeProblem({ ...battery, value: "500" }), null);
  assert.equal(rangeProblem({ ...battery, value: "400" }), null);
  assert.equal(rangeProblem({ ...battery, value: "750" }), null);
  assert.equal(rangeProblem({ ...battery, value: "" }), null);
  assert.equal(rangeProblem({ ...battery, value: "380" }), "380 Wh is below its range 400 – 750 Wh");
  assert.equal(rangeProblem({ ...battery, value: "800" }), "800 Wh is above its range 400 – 750 Wh");
  assert.equal(rangeProblem({ ...battery, value: "9", range: { max: "8" } }), "9 Wh is above its highest value, 8 Wh");
  assert.equal(rangeProblem({ ...battery, value: "-1", range: { min: "0" } }), "-1 Wh is below its lowest value, 0 Wh");
  assert.equal(
    rangeProblem({ ...battery, value: "", range: { min: "750", max: "400" } }),
    "its range 750 – 400 Wh runs backwards: the lowest value is above the highest",
  );
  // A range left on an attribute that is no longer a Number is not checked.
  assert.equal(rangeProblem({ ...battery, type: "string", value: "900" }), null);
});

test("Validate lists one issue per attribute out of its range", () => {
  const issues = outOfRangeIssues([
    {
      id: "pack",
      attributes: [
        { name: "capacity", type: "number", unit: "Wh", value: "800", range: { min: "400", max: "750" } },
        { name: "mass", type: "number", unit: "kg", value: "3.1", range: { max: "3.5" } },
      ],
    },
    { id: "frame", attributes: null },
  ]);
  assert.deepEqual(issues, [{ type: "node", id: "pack", message: '"capacity": 800 Wh is above its range 400 – 750 Wh.' }]);
});

test("lowest() and highest() parse, print and read a Number's range; without a bound its value stands for it", async () => {
  const { readFormula: parseFormula, printExpression: printFormula, formulaReferenceNames } = await import("./expression");
  const { RelatedCalculator } = await import("./related-formula");
  const parsed = parseFormula("round([battery capacity] * lowest([usable share]) / highest( [consumption] ))");
  assert.equal(printFormula(parsed), "round([battery capacity] * lowest([usable share]) / highest([consumption]))");
  assert.deepEqual(formulaReferenceNames(parsed), ["battery capacity", "usable share", "consumption"]);
  assert.throws(() => parseFormula("highest(2)"), /highest\(\[attribute\]\) reads the highest value of a Number's range/);
  assert.throws(() => parseFormula("lowest([a], [b])"), /lowest\(\[attribute\]\)/);

  const ranged = (name: string, value: string, range?: { min?: string; max?: string }) => ({ id: name, name, type: "number", value, ...(range ? { range } : {}) });
  const graph = {
    elements: [
      {
        id: "bike",
        name: "Courier",
        type: "Cargo bike",
        attributes: [
          ranged("consumption", "14", { min: "8", max: "20" }),
          ranged("usable share", "0.9", { min: "0.85", max: "0.95" }),
          ranged("payload", "100", { max: "100" }),
          { id: "worst", name: "worst range", type: "derived", value: "", formula: "round(1600 * lowest([usable share]) / highest([consumption]))" },
          { id: "best", name: "best range", type: "derived", value: "", formula: "round(1600 * highest([usable share]) / lowest([consumption]))" },
          { id: "heaviest", name: "heaviest", type: "related", value: "", formula: 'highest([payload]) + sum(highest([mass]) of "consists of")' },
          { id: "lightest payload", name: "lightest payload", type: "derived", value: "", formula: "lowest([payload])" },
          { id: "fallback", name: "fallback", type: "derived", value: "", formula: "ifempty(lowest([payload]), 0)" },
          { id: "wrong", name: "wrong", type: "derived", value: "", formula: "highest([colour])" },
          { id: "colour", name: "colour", type: "string", value: "red" },
          { id: "law", name: "scaling law", type: "derived", value: "", formula: "[payload] * 2", range: { max: "128" } },
          { id: "worst law", name: "worst law", type: "derived", value: "", formula: "highest([scaling law])" },
          { id: "best law", name: "best law", type: "derived", value: "", formula: "lowest([scaling law])" },
          { id: "worst of worst", name: "worst of worst", type: "derived", value: "", formula: "highest([worst range])" },
        ],
      },
      { id: "pack", name: "Pack", type: "Battery", attributes: [ranged("mass", "3.9", { min: "2.1", max: "4.3" })] },
      { id: "frame", name: "Frame", type: "Frame", attributes: [ranged("mass", "15", { min: "9", max: "16" })] },
    ],
    relationships: [
      { source: "bike", target: "pack", name: "consists of" },
      { source: "bike", target: "frame", name: "consists of" },
    ],
  };
  const calculator = new RelatedCalculator(graph);
  assert.equal(calculator.value("bike", "worst"), 68);
  assert.equal(calculator.value("bike", "best"), 190);
  // In an aggregate, the bound is the related element's.
  assert.equal(calculator.value("bike", "heaviest"), 120.3);
  // Only a highest value is given: the value itself is the lowest (#389).
  assert.equal(calculator.value("bike", "lightest payload"), 100);
  assert.equal(calculator.value("bike", "fallback"), 100);
  assert.throws(() => calculator.value("bike", "wrong"), /reads the range of a number, entered or calculated; "colour" is not one/);
  // A calculated value has bounds too, and without them its own value (#457).
  assert.equal(calculator.value("bike", "worst law"), 128);
  assert.equal(calculator.value("bike", "best law"), 200);
  assert.equal(calculator.value("bike", "worst of worst"), 68);
});
