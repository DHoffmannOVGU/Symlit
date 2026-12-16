import assert from "node:assert/strict";
import test from "node:test";
import { numberLiteral, parseFormula, printCondition, printFormula, type ConditionNode, formulaReader, tokenizeFormula } from "./formula";
import { builderFromRule, parseRuleCondition, printRuleCondition, ruleFromBuilder } from "./rule-text";

test("numberLiteral writes decimals without an exponent, and only as many digits as read back", () => {
  assert.equal(numberLiteral(0.5), "0.5");
  assert.equal(numberLiteral(42), "42");
  assert.equal(numberLiteral(-3.25), "-3.25");
  assert.equal(numberLiteral(0.000001), "0.000001");
  assert.equal(numberLiteral(1e-7), "0.0000001");
  assert.equal(numberLiteral(-1.5e-8), "-0.000000015");
  assert.equal(numberLiteral(1.2345e-7), "0.00000012345");
  assert.equal(numberLiteral(1e21), "1000000000000000000000");
  assert.equal(numberLiteral(1.5e22), "15000000000000000000000");
  for (const value of [1e-7, 1.2345e-7, 6.02214076e23, 1e21, 0.1, 123.456]) {
    assert.equal(Number(numberLiteral(value)), value);
  }
});

test("a formula with a very small or very large number prints so that it reads back", () => {
  for (const formula of ["[a] * 0.0000001", "[a] + 1000000000000000000000", "[a] / 0.00000000025"]) {
    const printed = printFormula(parseFormula(formula));
    assert.equal(printed, formula);
    assert.equal(printFormula(parseFormula(printed)), formula);
  }
});

test("a condition's small number stays a number, not a text in quotes", () => {
  const reader = formulaReader(tokenizeFormula("[tolerance] < 0.0000001"));
  const condition: ConditionNode = reader.condition();
  assert.equal(condition.kind === "compare" && condition.value, "0.0000001");
  assert.equal(printCondition(condition), "[tolerance] < 0.0000001");
});

test("a rule with a very small number prints back the same, also from the list view", () => {
  assert.equal(printRuleCondition(parseRuleCondition("[mass] * 0.0000001 > 2")), "[mass] * 0.0000001 > 2");
  const rule = parseRuleCondition("[tolerance] < 0.0000001");
  assert.equal(printRuleCondition(ruleFromBuilder(builderFromRule(rule)!)), "[tolerance] < 0.0000001");
});
