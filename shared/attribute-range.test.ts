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

test("only Number attributes have a range", () => {
  assert.equal(canHaveRange("number"), true);
  for (const type of ["string", "derived", "related", "date", "list", undefined]) assert.equal(canHaveRange(type), false);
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
