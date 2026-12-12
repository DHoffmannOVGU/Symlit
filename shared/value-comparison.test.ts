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
