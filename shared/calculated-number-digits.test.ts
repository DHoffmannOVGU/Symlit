import assert from "node:assert/strict";
import test from "node:test";
import { readFormula } from "./expression";
import { evaluateFormula, formatFormulaValue } from "./formula";

/* A calculated number keeps the digits that make it what it is (#431): it was cut to six decimals. */

const shown = (formula: string) => formatFormulaValue(evaluateFormula(readFormula(formula), { value: () => 0 }));

test("small values and values close to a whole number are shown, not rounded away", () => {
  assert.equal(shown("1 / 2000000"), "5e-7");
  assert.equal(shown("-1 / 2000000"), "-5e-7");
  assert.equal(shown("0.00002915 * 1.5"), "0.000043725");
  assert.equal(shown("100 - 0.0000001"), "99.9999999");
  assert.equal(shown("1 / 14.4 * 1.12"), "0.0777778");
});

test("other values read as before, without the noise of the calculation", () => {
  assert.equal(shown("1 / 3"), "0.333333");
  assert.equal(shown("195 / 19"), "10.263158");
  assert.equal(shown("0.1 + 0.2"), "0.3");
  assert.equal(shown("1.1 * 1.1 * 100"), "121");
  assert.equal(shown("2 ^ 40 / 7"), "157073089682.2857");
  assert.equal(shown("6 / 3"), "2");
  assert.equal(shown("156 - 0.000000005"), "156");
  assert.equal(shown("12345678901 + 0.0000001"), "12345678901");
  assert.equal(shown("0"), "0");
});

test("a difference that cancels out is 0, not the rounding of the calculation", () => {
  assert.equal(shown("0.1 + 0.2 - 0.3"), "0");
  assert.equal(shown("100000.1 - 33333.4 - 66666.7"), "0");
  // A real small difference stays.
  assert.equal(shown("1.0000001 - 1"), "1e-7");
});
