import assert from "node:assert/strict";
import test from "node:test";
import { readFormula } from "./expression";
import { evaluateFormula } from "./formula";
import { resultUnitProblem } from "./formula-units";
import { conversionFactor, formatFactor, parseUnit } from "./unit-algebra";

/*
 * A unit warning says "multiply by …": the factor it shows must read in a
 * formula as it stands and give the conversion exactly.
 */

test("factors are written as a formula reads them", () => {
  assert.equal(formatFactor(1000), "1000");
  assert.equal(formatFactor(1e6), "1000000");
  assert.equal(formatFactor(24), "24");
  assert.equal(formatFactor(30.4375), "30.4375");
  assert.equal(formatFactor(0.001), "0.001");
  assert.equal(formatFactor(1e-9), "0.000000001");
  assert.equal(formatFactor(1 / 24), "1/24");
  assert.equal(formatFactor(1 / 3.6), "1/3.6");
  assert.equal(formatFactor(1 / 0.0254), "1/0.0254");
  // Neither a short decimal nor a short reciprocal: rounded as before.
  assert.equal(formatFactor(Math.PI), "3.14159");
  assert.equal(formatFactor(1 / Math.PI), "0.318");
});

test("the factor a unit warning names converts exactly when typed in", () => {
  const pairs: Array<[string, string]> = [
    ["kWh", "Wh"], ["MWh", "GWh"], ["h", "d"], ["d", "h"], ["min", "h"], ["mm³", "m³"], ["ns", "s"],
    ["km/h", "m/s"], ["m", "in"], ["µF", "F"], ["kW", "MW"], ["month", "d"],
  ];
  for (const [from, to] of pairs) {
    const result = { kind: "unit" as const, unit: parseUnit(from)!, factor: 1 };
    const problem = resultUnitProblem(result, parseUnit(to));
    const written = /multiply by (\S+) to convert$/.exec(problem ?? "")?.[1];
    assert.ok(written, `${from} → ${to}: ${problem}`);
    const value = evaluateFormula(readFormula(`1 * ${written}`), { value: () => 0 });
    const expected = conversionFactor(parseUnit(from)!, parseUnit(to)!);
    assert.ok(Math.abs(Number(value) - expected) <= 1e-9 * expected, `${from} → ${to}: ${written} gives ${String(value)}, not ${expected}`);
  }
});
