import assert from "node:assert/strict";
import test from "node:test";
import { readFormula } from "./expression";
import { evaluateFormula, isFormulaOutOfRange } from "./formula";
import { FormulaUnits, resultUnitProblem } from "./formula-units";
import { formulaLoopIssues, formulaUnitIssues } from "./model-validation";
import { RelatedCalculator, type GraphAttribute, type GraphElement } from "./related-formula";
import { parseUnit } from "./unit-algebra";

/*
 * Run 16 (Zugspitze lifts): a chairlift entered as 250 m long for a 286 m
 * height. Out-of-range functions left its values empty without a word
 * (#261), and angles in the wrong unit gave wrong values without a word (#262).
 */

const number = (name: string, value: string, unit?: string): GraphAttribute => ({ id: name, name, type: "number", value, ...(unit ? { unit } : {}) });
const derived = (name: string, formula: string, unit?: string): GraphAttribute => ({ id: name, name, type: "derived", formula, value: "", ...(unit ? { unit } : {}) });
const lift = (id: string, length: string, height: string, more: GraphAttribute[] = []): GraphElement => ({
  id,
  name: id,
  type: "Lift",
  attributes: [
    number("length", length, "m"),
    number("height", height, "m"),
    derived("slope angle", "round(deg(asin([height] / [length])), 1)", "°"),
    derived("mean gradient", "round(tan(rad([slope angle])) * 100, 1)", "%"),
    derived("horizontal length", "round(sqrt([length] ^ 2 - [height] ^ 2))", "m"),
    ...more,
  ],
});

const thrown = (formula: string, values: Record<string, number> = {}) => {
  try {
    evaluateFormula(readFormula(formula), { value: ({ name }) => values[name] });
  } catch (error) {
    return error;
  }
  assert.fail(`${formula} gave a value`);
};

test("a function given a value out of its range says which value, as its own kind of error (#261)", () => {
  const asin = thrown("asin([height] / [length])", { height: 286, length: 250 });
  assert.ok(isFormulaOutOfRange(asin));
  assert.equal((asin as Error).message, "asin of 1.144: the value must be from -1 to 1.");
  assert.equal((thrown("sqrt(0 - [length])", { length: 250 }) as Error).message, "sqrt of -250: the value must not be negative.");
  assert.equal((thrown("ln([length] - [length])", { length: 250 }) as Error).message, "ln of 0: the value must be greater than 0.");
  assert.ok(isFormulaOutOfRange(thrown("acos(2)")));
  assert.ok(isFormulaOutOfRange(thrown("log(-1)")));
  assert.ok(isFormulaOutOfRange(thrown("(-8) ^ 0.5")));
  // A mistake in the formula is still not one.
  assert.ok(!isFormulaOutOfRange(thrown("asin()")));
});

test("Validate names the value out of range and what it read, once, not every value that reads it (#261)", () => {
  const graph = { elements: [lift("Gletscherbahn", "4000", "1000"), lift("Weisses Tal", "250", "286")], relationships: [] };
  const calculator = new RelatedCalculator(graph);
  assert.equal(calculator.calculatedValues("Gletscherbahn").get("slope angle"), "14.5");
  assert.equal(calculator.calculatedValues("Weisses Tal").get("slope angle"), "");
  const issues = formulaLoopIssues(calculator, ["Gletscherbahn", "Weisses Tal"]);
  assert.deepEqual(
    issues.map((issue) => [issue.id, issue.message]),
    [
      [
        "Weisses Tal",
        '"slope angle" cannot be calculated: asin of 1.144: the value must be from -1 to 1. It reads height = 286 m, length = 250 m. Is an input wrong?',
      ],
      [
        "Weisses Tal",
        '"horizontal length" cannot be calculated: sqrt of -19296: the value must not be negative. It reads length = 250 m, height = 286 m. Is an input wrong?',
      ],
    ],
    "mean gradient reads slope angle: empty for the same reason, not reported again",
  );
});

test("the calculator says a value is out of range, for the panel (#261)", () => {
  const calculator = new RelatedCalculator({ elements: [lift("Weisses Tal", "250", "286")], relationships: [] });
  const { problem } = calculator.explain("Weisses Tal", "slope angle");
  assert.deepEqual(problem, { message: "asin of 1.144: the value must be from -1 to 1.", pending: false, inputs: false, outOfRange: true });
});

const unitProblems = (attributes: GraphAttribute[], target: string) => {
  const owner: GraphElement = { id: "E", name: "E", type: "Lift", attributes };
  const units = new FormulaUnits(new RelatedCalculator({ elements: [owner], relationships: [] }));
  const attribute = attributes.find((candidate) => candidate.name === target)!;
  const { result, problems } = units.calculated(owner, attribute);
  const problem = resultUnitProblem(result, parseUnit(attribute.unit));
  return problem ? [...problems, problem] : problems;
};

test("angles are checked as units: radians in degrees, sin of degrees (#262)", () => {
  const attributes = [
    number("length", "1000", "m"),
    number("height", "304", "m"),
    number("slope angle", "17.7", "°"),
    number("bank", "0.3", "rad"),
    derived("angle, radians in degrees", "round(asin([height] / [length]), 3)", "°"),
    derived("angle in degrees", "round(deg(asin([height] / [length])), 1)", "°"),
    derived("angle converted by hand", "asin([height] / [length]) * 180 / pi", "°"),
    derived("angle in radians", "atan([height] / [length])", "rad"),
    derived("angle, degrees in radians", "deg(atan([height] / [length]))", "rad"),
    derived("sine of degrees", "round(sin([slope angle]), 3)"),
    derived("sine converted", "round(sin(rad([slope angle])), 3)"),
    derived("sine converted by hand", "sin([slope angle] * pi / 180)"),
    derived("sine of radians", "cos([bank])"),
    derived("deg of degrees", "deg([slope angle])", "°"),
    derived("rad of radians", "rad([bank])", "rad"),
  ];
  assert.deepEqual(unitProblems(attributes, "angle, radians in degrees"), [
    "it gives an angle in rad, but the attribute is in °: write deg(…) to convert",
  ]);
  assert.deepEqual(unitProblems(attributes, "angle in degrees"), []);
  assert.deepEqual(unitProblems(attributes, "angle converted by hand"), []);
  assert.deepEqual(unitProblems(attributes, "angle in radians"), []);
  assert.deepEqual(unitProblems(attributes, "angle, degrees in radians"), [
    "it gives an angle in °, but the attribute is in rad: write rad(…) to convert",
  ]);
  assert.deepEqual(unitProblems(attributes, "sine of degrees"), ["it takes sin of an angle in °, but sin reads radians: write sin(rad(…))"]);
  assert.deepEqual(unitProblems(attributes, "sine converted"), []);
  assert.deepEqual(unitProblems(attributes, "sine converted by hand"), []);
  assert.deepEqual(unitProblems(attributes, "sine of radians"), []);
  assert.deepEqual(unitProblems(attributes, "deg of degrees"), ["it takes deg of an angle already in °: deg turns radians into degrees"]);
  assert.deepEqual(unitProblems(attributes, "rad of radians"), ["it takes rad of an angle already in rad: rad turns degrees into radians"]);
});

test("an angle worked out by a formula without a unit of its own is checked where it is read (#262)", () => {
  const element: GraphElement = {
    id: "Lift",
    name: "Lift",
    type: "Lift",
    attributes: [
      number("length", "1000", "m"),
      number("height", "304", "m"),
      derived("slope", "deg(asin([height] / [length]))"),
      derived("gradient", "tan([slope]) * 100", "%"),
    ],
  };
  const calculator = new RelatedCalculator({ elements: [element], relationships: [] });
  assert.deepEqual(
    formulaUnitIssues(calculator, ["Lift"]).map((issue) => issue.message),
    ['Units: "gradient" of Lift may be off: it takes tan of an angle in °, but tan reads radians: write tan(rad(…)). Formula: tan([slope]) * 100'],
  );
});
