import assert from "node:assert/strict";
import test from "node:test";
import { RelatedCalculator, type RelatedGraph } from "./related-formula";
import { ruleHolds } from "./rule-evaluation";
import { parseRuleCondition } from "./rule-text";
import { compareValue, parseIsoDate } from "./value-comparison";

test("ISO dates are read, with or without a time", () => {
  assert.equal(parseIsoDate("2022-01-01"), Date.UTC(2022, 0, 1));
  assert.equal(parseIsoDate("2022-01-01T08:30"), Date.UTC(2022, 0, 1, 8, 30));
  assert.equal(parseIsoDate("2022-01-01 08:30:15"), Date.UTC(2022, 0, 1, 8, 30, 15));
  assert.equal(parseIsoDate("2022-01-01T08:30:00+02:00"), Date.UTC(2022, 0, 1, 6, 30));
  assert.equal(parseIsoDate("2022-01-01T08:30:00z"), Date.UTC(2022, 0, 1, 8, 30));
  for (const text of ["", "2022", "01.01.2022", "2022-1-1", "2022-02-30", "2022-13-01", "tomorrow"]) {
    assert.equal(parseIsoDate(text), null, text);
  }
});

test("dates compare by time", () => {
  assert.equal(compareValue("2023-05-01", "greater-than", "2022-01-01", "date"), true);
  assert.equal(compareValue("2021-12-31", "greater-than", "2022-01-01", "date"), false);
  assert.equal(compareValue("2021-12-31", "less-than", "2022-01-01"), true, "without the attribute's type too");
  assert.equal(compareValue("2022-01-01", "greater-than-or-equal", "2022-01-01"), true);
  assert.equal(compareValue("2022-01-01", "less-than-or-equal", "2022-01-01T00:00"), true);
  assert.equal(compareValue("2022-01-01T12:00", "greater-than", "2022-01-01"), true);
  // Written differently, the same day.
  assert.equal(compareValue("2022-01-01", "equals", "2022-01-01T00:00:00Z"), true);
  assert.equal(compareValue("2022-01-01", "not-equals", "2022-01-01T00:00:00Z"), false);
  assert.equal(compareValue("2022-01-02", "not-equals", "2022-01-01"), true);
  // Not a date on one side: no order, as before.
  assert.equal(compareValue("", "greater-than", "2022-01-01", "date"), false);
  assert.equal(compareValue("soon", "less-than", "2022-01-01"), false);
  assert.equal(compareValue("2022-02-30", "greater-than", "2022-01-01"), false);
  // Numbers still compare as numbers.
  assert.equal(compareValue("10", "greater-than", "9"), true);
});

test("a model rule compares a date attribute with a date (#50)", () => {
  const graph: RelatedGraph = {
    elements: [
      { id: "T1", name: "Turbine 1", type: "Turbine", attributes: [{ id: "a", name: "commissioned", type: "date", value: "2019-08-15" }] },
      { id: "T2", name: "Turbine 2", type: "Turbine", attributes: [{ id: "a", name: "commissioned", type: "date", value: "2023-03-01" }] },
      {
        id: "T3",
        name: "Turbine 3",
        type: "Turbine",
        attributes: [
          { id: "a", name: "commissioned", type: "date", value: "2023-03-01" },
          { id: "b", name: "decommissioned", type: "date", value: "2022-01-01" },
        ],
      },
    ],
    relationships: [],
  };
  const calculator = new RelatedCalculator(graph);
  const holds = (text: string, id: string) => ruleHolds(parseRuleCondition(text), graph.elements.find((e) => e.id === id)!, calculator);
  assert.equal(holds('[commissioned] > "2022-01-01"', "T1"), false);
  assert.equal(holds('[commissioned] > "2022-01-01"', "T2"), true);
  assert.equal(holds('"2022-01-01" < [commissioned]', "T2"), true);
  assert.equal(holds('[commissioned] <= "2019-08-15"', "T1"), true);
  assert.equal(holds("[decommissioned] < [commissioned]", "T3"), true);
});

test("an empty value is not smaller or larger than anything (#188)", () => {
  for (const operator of ["less-than", "less-than-or-equal", "greater-than", "greater-than-or-equal"] as const) {
    assert.equal(compareValue("", operator, "600", "number"), false, operator);
    assert.equal(compareValue(null, operator, "600"), false, operator);
  }
  // A value of 0 still compares as 0.
  assert.equal(compareValue("0", "less-than", "600", "number"), true);
  // Is not set still holds for it.
  assert.equal(compareValue("", "missing", undefined, "number"), true);
});

test("a has comparison does not hold for a related element without the value (#188)", () => {
  const number = (id: string, name: string, value: string) => ({ id, name, type: "number", value });
  const graph: RelatedGraph = {
    elements: [
      { id: "C", name: "GEN4", type: "Car generation", attributes: [number("p", "max power", "600"), number("m", "min mass", "900")] },
      { id: "R1", name: "GEN4 power", type: "Requirement", attributes: [number("l", "max power limit", "600"), number("n", "min mass limit", "")] },
      { id: "R2", name: "GEN4 minimum mass", type: "Requirement", attributes: [number("l", "max power limit", ""), number("n", "min mass limit", "880")] },
      { id: "R3", name: "GEN4 recycled content", type: "Requirement", attributes: [number("l", "max power limit", ""), number("n", "min mass limit", "")] },
    ],
    relationships: ["R1", "R2", "R3"].map((target) => ({ source: "C", target, name: "must meet" })),
  };
  const calculator = new RelatedCalculator(graph);
  const holds = (text: string) => ruleHolds(parseRuleCondition(text), graph.elements[0], calculator);
  // GEN4's 600 kW is within the only limit there is: no requirement without a limit counts.
  assert.equal(holds('any of "must meet" has [max power limit] < own [max power]'), false);
  assert.equal(holds('any of "must meet" has [max power limit] >= own [max power]'), true);
  assert.equal(holds('any of "must meet" has [min mass limit] > own [min mass]'), false);
  assert.equal(holds('none of "must meet" has [max power limit] < own [max power]'), true);
  // The same for an element's own empty value.
  const bare = { id: "X", name: "X", type: "Car generation", attributes: [number("p", "max power", "")] };
  assert.equal(ruleHolds(parseRuleCondition("[max power] < 600"), bare, calculator), false);
  assert.equal(ruleHolds(parseRuleCondition("[max power] is not set"), bare, calculator), true);
});
