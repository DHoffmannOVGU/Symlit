import assert from "node:assert/strict";
import test from "node:test";
import { evaluateFormula, formatFormulaValue, FormulaDate, type FormulaValue } from "./formula";
import { readFormula } from "./expression";

const calc = (formula: string, values: Record<string, FormulaValue> = {}) =>
  formatFormulaValue(evaluateFormula(readFormula(formula), { value: ({ name }) => values[name] }));
const message = (formula: string) => {
  try {
    return calc(formula);
  } catch (error) {
    return (error as Error).message;
  }
};

test("trigonometry in radians, rad/deg and pi (#175)", () => {
  assert.equal(calc("sin(rad(30))"), "0.5");
  assert.equal(calc("cos(pi)"), "-1");
  assert.equal(calc("pi()"), calc("pi"));
  assert.equal(calc("tan(rad(45))"), "1");
  assert.equal(calc("deg(asin(1))"), "90");
  assert.equal(calc("deg(acos(0))"), "90");
  assert.equal(calc("deg(atan(1))"), "45");
  assert.equal(calc("deg(atan(1, -1))"), "135", "atan(y, x) knows the quadrant");
  // Galileo: slant range to a satellite at 10° elevation (a = 29,600 km, Re = 6,371 km).
  const range = Number(
    calc("sqrt([a] ^ 2 - ([Re] * cos(rad([mask]))) ^ 2) - [Re] * sin(rad([mask]))", { a: 29600, Re: 6371, mask: 10 }),
  );
  assert.ok(Math.abs(range - 27821.08) < 0.01, String(range));
  // Orbital period, in hours.
  assert.ok(Math.abs(Number(calc("2 * pi * sqrt([a] ^ 3 / 398600.4418) / 3600", { a: 29600 })) - 14.08) < 0.01);
  assert.match(message("asin(2)"), /from -1 to 1/);
  assert.match(message("sin()"), /sin takes sin\(x\)/);
  assert.match(message("pi(1)"), /pi takes pi/);
});

test("today() is today's date, and a date in quotes calculates as a date (#175)", () => {
  const now = new Date();
  const iso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  assert.equal(calc("today()"), iso);
  assert.equal(calc("today"), iso);
  assert.ok(evaluateFormula(readFormula("today()"), { value: () => 0 }) instanceof FormulaDate);
  // The issue's age of a satellite: ("2026-12-13" - [launch date]) / 365.25.
  const launch = new FormulaDate(Date.UTC(2016, 10, 17) / 86_400_000);
  assert.equal(calc('round(("2026-12-13" - [launch date]) / 365.25, 2)', { "launch date": launch }), "10.07");
  assert.equal(calc('"2026-12-13" + 30'), "2027-01-12");
  assert.equal(calc('max("2026-12-13", [launch date])', { "launch date": launch }), "2026-12-13");
  assert.equal(calc("today() - today()"), "0");
  // Only a valid date in quotes calculates; other texts are still refused.
  assert.match(message('"2026-13-45" + 1'), /Text in quotes cannot be calculated with/);
  assert.match(message('"soft" * 2'), /Text in quotes cannot be calculated with/);
});

test("a path of two relationships is refused with a message that says what to write instead; a condition that calculates reads (#183)", () => {
  const refusal = (formula: string) => {
    try {
      readFormula(formula, { related: true });
      return "accepted";
    } catch (error) {
      return (error as Error).message;
    }
  };
  assert.match(refusal('sum([living wage bonus] of "made by" of "contains")'), /one relationship only, not "of … of …".*Related Formula/);
  assert.match(refusal('count(of "made by" of "contains")'), /one relationship only/);
  // Since the one reader, a condition calculates on both sides and own stands on either (expression-calculation.test.ts).
  assert.equal(refusal('if(count(of "made by" where [country] = "China") > 0, [production CO2], 0)'), "accepted");
  assert.equal(refusal("if(round([mass]) > 2, 1, 0)"), "accepted");
  assert.equal(refusal('sum([grist mass] of incoming "includes step" where own [kind] = "lautering")'), "accepted");
  assert.equal(refusal('sum([grist mass] of incoming "includes step" where [kind] = own [kind])'), "accepted");
});
