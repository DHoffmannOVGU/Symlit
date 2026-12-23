import assert from "node:assert/strict";
import test from "node:test";
import { readFormula } from "./expression";
import { evaluateFormula, formatFormulaValue, UnusableValueError } from "./formula";
import { formulaUnitsOf } from "./formula-units";
import { RelatedCalculator } from "./related-formula";
import { formulaLoopIssues } from "./model-validation";

/* Taking dates apart (#401), calendar months (#446), what a date cannot do (#430), and counting (#432). */

const calc = (formula: string) =>
  formatFormulaValue(evaluateFormula(readFormula(formula), { value: ({ name }) => { throw new Error(name); } }));

test("year, month and day take a date apart, and date puts one together", () => {
  assert.equal(calc('year("2026-02-28")'), "2026");
  assert.equal(calc('month("2026-02-28T23:59")'), "2");
  assert.equal(calc('day("1969-12-31")'), "31");
  assert.equal(calc('date(year("2025-09-14") + 1, 1, 1)'), "2026-01-01");
  assert.equal(calc('date(2026, 3, 1) - date(2026, 2, 1)'), "28");
  assert.throws(() => calc("date(2026, 2, 30)"), /no day 30 in month 2 of year 2026/);
  assert.throws(() => calc("date(2026, 1.5, 1)"), UnusableValueError);
  assert.throws(() => calc("year(2026)"), /year takes a date, not 2026/);
});

test("months counts whole calendar months, and addmonths keeps to the month's end", () => {
  assert.equal(calc('months("2026-05-12", "2027-05-12")'), "12");
  assert.equal(calc('months("2026-05-12", "2027-05-11")'), "11");
  // Across a leap day, where days / 30.4375 would let a day too early pass.
  assert.equal(calc('months("2027-05-12", "2028-05-11")'), "11");
  assert.equal(calc('months("2027-05-12", "2026-05-12")'), "-12");
  assert.equal(calc('addmonths("2026-01-31", 1)'), "2026-02-28");
  assert.equal(calc('addmonths("2028-01-31", 1)'), "2028-02-29");
  assert.equal(calc('addmonths("2026-01-31", -2)'), "2025-11-30");
  assert.equal(calc('addmonths("2026-11-15T12:00", 3)'), "2027-02-15T12:00");
  // The two agree: a month from 31 January is over on 28 February.
  assert.equal(calc('months("2026-01-31", "2026-02-28")'), "1");
  assert.equal(calc('months("2026-01-31", "2026-02-27")'), "0");
  assert.throws(() => calc('addmonths("2026-01-31", 0.5)'), /whole number/);
});

test("a date is not a number: adding two, or multiplying one, is a mistake", () => {
  for (const formula of ['"2026-02-01" + "2026-01-01"', '"2026-02-01" * 2', '3 - "2026-02-01"', '-"2026-02-01"', '"2026-02-01" / 7']) {
    assert.throws(() => calc(formula), /A date can only have days added or taken away/, formula);
  }
  assert.equal(calc('3 + "2026-02-01"'), "2026-02-04");
  assert.equal(calc('"2026-02-01" - 1'), "2026-01-31");
});

test("comb and factorial count, so that k of n can be written", () => {
  assert.equal(calc("comb(3, 2)"), "3");
  assert.equal(calc("comb(52, 5)"), "2598960");
  assert.equal(calc("comb(2, 3)"), "0");
  assert.equal(calc("factorial(0) + factorial(5)"), "121");
  // 2 of 3 replicas at 99.723 % (#432).
  assert.equal(calc("round(100 * (comb(3, 2) * 0.99723 ^ 2 * (1 - 0.99723) + comb(3, 3) * 0.99723 ^ 3), 4)"), "99.9977");
  assert.throws(() => calc("comb(3, 1.5)"), /comb: 1.5 is not a whole number from 0/);
  assert.throws(() => calc("factorial(200)"), /too large/);
});

const attribute = (name: string, type: string, rest: object = {}) => ({ id: name, name, type, value: "", ...rest });

test("the units of the date functions", () => {
  const calculator = new RelatedCalculator({
    elements: [{
      id: "wine", name: "Wine", type: "Wine", attributes: [
        attribute("tirage", "date", { value: "2026-05-12" }),
        attribute("disgorged", "date", { value: "2027-05-12" }),
        attribute("months on lees", "derived", { formula: "months([tirage], [disgorged])" }),
        attribute("years on lees", "derived", { unit: "a", formula: "months([tirage], [disgorged])" }),
        attribute("earliest", "derived", { formula: "addmonths([tirage], 12) + 1" }),
      ],
    }],
    relationships: [],
  });
  assert.deepEqual(formulaUnitsOf(calculator, "wine", "months on lees"), { unit: "months", problems: [] });
  assert.match(formulaUnitsOf(calculator, "wine", "years on lees").problems[0], /it gives months, but the attribute is in a/);
  assert.deepEqual(formulaUnitsOf(calculator, "wine", "earliest").problems, []);
  assert.equal(String(formatFormulaValue(calculator.value("wine", "earliest") as never)), "2027-05-13");
});

test("Validate says when a number and a calculated text are added (#390)", () => {
  const calculator = new RelatedCalculator({
    elements: [{
      id: "a", name: "A380", type: "Aircraft", attributes: [
        attribute("code number", "number", { value: "4" }),
        attribute("code letter", "derived", { formula: 'if([code number] = 4, "F", "E")' }),
        attribute("code", "derived", { formula: "[code number] + [code letter]" }),
      ],
    }],
    relationships: [],
  });
  assert.deepEqual(formulaLoopIssues(calculator, ["a"]).map((issue) => /"code".*"F" is a text and cannot be calculated with/.test(issue.message)), [true]);
});
