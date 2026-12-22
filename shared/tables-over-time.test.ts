import assert from "node:assert/strict";
import test from "node:test";
import { RelatedCalculator, type GraphAttribute } from "./related-formula";

const attribute = (name: string, type: string, rest: Partial<GraphAttribute>): GraphAttribute => ({ id: `a-${name}`, name, type, value: "", ...rest });
const near = (actual: unknown, expected: number) => assert.ok(typeof actual === "number" && Math.abs(actual - expected) <= 1e-6 * Math.max(1, Math.abs(expected)), `${actual} is not ${expected}`);
const DAY = "from ; pump ; price\n0 ; 100 ; 50\n2.5 ; 0 ; 80\n7 ; 40 ; -10";
const calculate = (formulas: Record<string, string>, span = 10) => {
  const attributes = [
    attribute("day", "table", { value: DAY }),
    attribute("limits", "table", { value: "until ; share\n< 4 ; 1\n>= 4 ; 0.5" }),
    attribute("held", "stock", { formula: 'starts at 0 changes by step([day], time in h, "pump") per h' }),
    ...Object.entries(formulas).map(([name, formula]) => attribute(name, "derived", { formula })),
  ];
  const calculator = new RelatedCalculator({ elements: [{ id: "plant", name: "Plant", type: "", attributes }], relationships: [], spaces: [{ id: "space", name: "Space", members: ["plant"], time: { span, step: 1, unit: "h" } }] });
  return { calculator, value: (name: string) => calculator.value("plant", `a-${name}`) };
};

test("a schedule in one table: each row holds until the next, and its steps are met exactly", () => {
  const { calculator, value } = calculate({
    cost: 'total(step([day], time in h, "pump") * step([day], time in h, "price") over time in h)',
    first: 'step([day], time in h) at 1 h',
    "at the step": 'step([day], time in h) at 2.5 h',
    "by lookup": "total(lookup([limits], time in h) over time in h)",
    between: "total(interpolate([day], time in h) over time in h)",
  });
  near(value("held"), 100 * 2.5 + 40 * 3);
  near(value("cost"), 100 * 50 * 2.5 - 40 * 10 * 3);
  assert.equal(value("first"), 100);
  near(value("by lookup"), 4 + 6 * 0.5);
  near(value("between"), 50 * 2.5 + 20 * 4.5 + 40 * 3);
  const points = calculator.curve("space", "plant", "a-held");
  assert.ok(points.some(({ time }) => Math.abs(time - 2.5) < 1e-9), "the curve has a point at the step");
  assert.equal(value("at the step"), 0);
});

test("a value no stock depends on is followed through its own steps", () => {
  const { value } = calculate({
    share: "avg(if(time in h < 3.3, 1, 0) over time)",
    pulse: "max(if(time in h > 3.3 and time in h < 3.4, 1, 0) over time)",
    begins: "time when if(time in h > 3.3 and time in h < 3.4, 1, 0) > 0",
  });
  near(value("share"), 0.33);
  assert.equal(value("pulse"), 1);
  near(value("begins"), 3.3);
});

test("a table says what is wrong with what is asked of it", () => {
  const { value } = calculate({ early: "step([day], 0 - 1)", column: 'step([day], 3, "prize")', plain: 'step([day], 3, "price") + interpolate([day], 1.25, "price")' });
  assert.throws(() => value("early"), /\[a?.*day\] starts after -1|starts after -1/);
  assert.throws(() => value("column"), /"prize" is not a number, nor a column of values .* from, pump, price/);
  assert.equal(value("plain"), 80 + 65);
});
