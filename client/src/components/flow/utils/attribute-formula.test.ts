import assert from "node:assert/strict";
import test from "node:test";
import type { NodeAttribute } from "../types";
import {
  evaluateDerivedAttribute,
  formatDerivedValue,
  getDisplayFormula,
  getStoredFormulaFromDisplay,
  isFormulaOutOfRange,
  isFormulaPending,
  recalculateDerivedAttributes,
} from "./attribute-formula";

const number = (id: string, name: string, value: string): NodeAttribute => ({ id, name, value, unit: "", type: "number" });
const derived = (id: string, name: string, formula: string, value = ""): NodeAttribute => ({
  id,
  name,
  value,
  unit: "",
  type: "derived",
  formula,
});

/** The value a formula gives over the given inputs. */
const calc = (formula: string, inputs: NodeAttribute[] = []) =>
  evaluateDerivedAttribute(derived("result", "result", formula), [...inputs, derived("result", "result", formula)]).value;

const job = [number("mass", "mass", "120"), number("time", "print time", "6"), number("rate", "machine rate", "4")];

test("the four operations, parentheses and the usual precedence", () => {
  assert.equal(calc("1 + 2 * 3"), 7);
  assert.equal(calc("(1 + 2) * 3"), 9);
  assert.equal(calc("10 / 4 - 0.5"), 2);
  assert.equal(calc("[print time] * [machine rate]", job), 24);
  assert.equal(calc("[mass] / 1000 * 25", job), 3);
});

test("a minus sign in front of a value applies to that value only", () => {
  assert.equal(calc("-3"), -3);
  assert.equal(calc("2 * -3"), -6, "used to give -3");
  assert.equal(calc("[mass] / -2", job), -60, "used to fail as a division by zero");
  assert.equal(calc("10 - -2"), 12);
  assert.equal(calc("-(1 + 2) * 2"), -6);
  assert.equal(calc("--2"), 2);
  assert.equal(calc("2 - 3"), -1, "a minus between two values is still a subtraction");
});

test("references are found by name, whatever the case, and stored by id", () => {
  assert.equal(calc("[Print Time] * 2", job), 12);
  const attributes = [...job, derived("cost", "machine cost", "")];
  const stored = getStoredFormulaFromDisplay("[print time] * [machine rate]", attributes, "cost");
  assert.equal(stored, "[attr:time] * [attr:rate]");
  // Renaming an input does not break the formula, and the shown text follows the new name.
  const renamed = attributes.map((a) => (a.id === "time" ? { ...a, name: "duration" } : a));
  assert.equal(getDisplayFormula(stored, renamed, "cost"), "[duration] * [machine rate]");
  assert.equal(evaluateDerivedAttribute({ ...renamed[3], formula: stored }, renamed).value, 24);
});

test("a formula can build on another formula", () => {
  const attributes = [
    ...job,
    derived("machine", "machine cost", "[print time] * [machine rate]"),
    derived("material", "material cost", "[mass] / 1000 * 25"),
    derived("total", "total cost", "[machine cost] + [material cost]"),
  ];
  assert.equal(evaluateDerivedAttribute(attributes[5], attributes).value, 27);
});

test("an input without a value means not calculable yet, not zero and not a mistake", () => {
  const empty = [number("mass", "mass", ""), number("price", "price", "10")];
  assert.throws(
    () => calc("[mass] * [price]", empty),
    (error) => isFormulaPending(error) && /"mass" of this element has no value yet/.test((error as Error).message),
  );
  // The same for a division by zero, which an empty or zero input produces.
  assert.throws(() => calc("[price] / 0", empty), isFormulaPending);
  assert.throws(() => calc("[price] / [mass]", [number("mass", "mass", "0"), empty[1]]), isFormulaPending);
});

test("mistakes in a formula are errors, and say what is wrong", () => {
  const message = (formula: string, inputs: NodeAttribute[] = job) => {
    try {
      calc(formula, inputs);
      return "no error";
    } catch (error) {
      assert.ok(!isFormulaPending(error), `${formula} is a mistake, not a missing value`);
      return (error as Error).message;
    }
  };
  assert.match(message("[weight] * 2"), /Unknown attribute "weight"/);
  assert.match(message("[mass] * "), /incomplete/);
  assert.match(message("(1 + 2"), /parentheses/);
  assert.match(message("[mass] % 2"), /Unexpected token/);
  assert.match(message("power([mass], 2)"), /Unknown function "power"/);
  assert.match(message("mass * 2"), /"mass": attributes go in square brackets \(\[mass\]\), texts in quotes/);
  assert.match(message("max"), /parentheses/);
  assert.match(message("round([mass], 1, 2)"), /round takes/);
  assert.match(message("min()"), /min takes/);
  assert.match(message("1, 2"), /comma/);
  assert.match(message("round([mass], 0.5)"), /decimals/);
  assert.match(message("sqrt(-4)"), /negative/);
  assert.match(message(""), /required/);
  assert.match(message("[rush] + 1", [{ id: "rush", name: "rush", value: "true", unit: "", type: "boolean" }]), /"rush" of this element holds "true", which is not a number/);
  assert.match(message("[capacity] * 3.7", [number("capacity", "capacity", "78 Ah")]), /"capacity" of this element holds "78 Ah", which is not a number/);
  // A formula cannot refer to itself, directly or in a circle that does not settle.
  const circle = [derived("a", "a", "[b] + 1"), derived("b", "b", "[a] + 1")];
  assert.throws(() => evaluateDerivedAttribute(circle[0], circle), /Circular/);
});

test("the editor calculates as Validate and exports do: a loop that settles has a value (#269)", () => {
  const loop = [number("in", "in", "10"), derived("x", "x", "[in] + [y]"), derived("y", "y", "[x] * 0.5")];
  assert.equal(evaluateDerivedAttribute(loop[1], loop).value, 20);
  assert.deepEqual(
    recalculateDerivedAttributes(loop).map((attribute) => attribute.value),
    ["10", "20", "10"],
  );
  // A value read twice per step is calculated once: a long chain stays quick.
  const chain = [number("a0", "a0", "1"), ...Array.from({ length: 40 }, (_, index) => derived(`a${index + 1}`, `a${index + 1}`, `[a${index}] + [a${index}]`))];
  assert.equal(evaluateDerivedAttribute(chain[40], chain).value, 2 ** 40);
});

test("results are shown without rounding noise", () => {
  assert.equal(formatDerivedValue(0.1 + 0.2), "0.3");
  assert.equal(formatDerivedValue(24), "24");
  assert.equal(formatDerivedValue(Number.NaN), "");
});

test("recalculating brings every calculated value up to date", () => {
  const attributes = [
    ...job,
    derived("machine", "machine cost", "[attr:time] * [attr:rate]", "999"),
    derived("total", "total cost", "[attr:machine] + 1", ""),
  ];
  const fresh = recalculateDerivedAttributes(attributes);
  assert.deepEqual(fresh.map((a) => a.value), ["120", "6", "4", "24", "25"]);
  // Inputs are untouched, and nothing is copied when nothing changed.
  assert.equal(fresh[0], attributes[0]);
  assert.equal(recalculateDerivedAttributes(fresh), fresh);
});

test("a value that cannot be calculated is left empty rather than stale", () => {
  const attributes = [number("time", "print time", ""), derived("cost", "cost", "[attr:time] * 4", "24")];
  assert.equal(recalculateDerivedAttributes(attributes)[1].value, "");
  const broken = [number("time", "print time", "6"), derived("cost", "cost", "[attr:gone] * 4", "24")];
  assert.equal(recalculateDerivedAttributes(broken)[1].value, "");
});

test("functions: min, max, sum, avg, round, floor, ceil, abs, sqrt", () => {
  assert.equal(calc("min([mass], [print time], 10)", job), 6);
  assert.equal(calc("max([mass], [print time]) / 2", job), 60);
  assert.equal(calc("sum([mass], [print time], [machine rate])", job), 130);
  assert.equal(calc("avg([print time], [machine rate])", job), 5);
  assert.equal(calc("AVERAGE(2, 4, 9)"), 5, "names in any case; average for avg");
  assert.equal(calc("round(2.5)"), 3);
  assert.equal(calc("round(-2.5)"), -3, "half away from zero, as by hand");
  assert.equal(calc("round(1.005, 2)"), 1.01);
  assert.equal(calc("round([mass] / 7, 1)", job), 17.1);
  assert.equal(calc("floor(2.9) + ceil(2.1)"), 5);
  assert.equal(calc("abs(3 - [mass])", job), 117);
  assert.equal(calc("sqrt(16)"), 4);
  // Functions nest and mix with operators; a minus in front of one applies to its result.
  assert.equal(calc("-max(1, min(5, 3)) * 2"), -6);
});

test("powers, exponentials and logarithms (#164)", () => {
  const message = (formula: string) => {
    try {
      calc(formula);
      return "no error";
    } catch (error) {
      assert.ok(!isFormulaPending(error), `${formula} is a mistake, not a missing value`);
      return (error as Error).message;
    }
  };
  assert.equal(calc("2 ^ 3"), 8);
  assert.equal(calc("2 ^ 3 ^ 2"), 512, "read from the right");
  assert.equal(calc("-2 ^ 2"), -4, "the minus sign applies to the power");
  assert.equal(calc("(-2) ^ 2"), 4);
  assert.equal(calc("2 ^ -1"), 0.5);
  assert.equal(calc("2 * 3 ^ 2"), 18, "before * and /");
  assert.equal(calc("[print time] ^ 2", job), 36);
  assert.equal(calc("pow(2, 10)"), 1024);
  assert.equal(calc("exp(0)"), 1);
  assert.equal(calc("ln(exp(2))"), 2);
  assert.equal(calc("log(1000)"), 3, "base 10");
  assert.equal(calc("log(8, 2)"), 3);
  // Tinseth's hop utilization and Morey's colour from the brewery run.
  assert.ok(Math.abs(calc("1.65 * 0.000125 ^ (1.048 - 1) * (1 - exp(-0.04 * 60)) / 4.15") - 0.2348) < 0.0001);
  assert.ok(Math.abs(calc("1.4922 * 10 ^ 0.6859") - 7.24) < 0.01);
  assert.match(message("(-8) ^ 0.5"), /negative/);
  assert.match(message("ln(0)"), /greater than 0/);
  assert.match(message("log(10, 1)"), /base/);
  assert.match(message("pow(2)"), /pow takes/);
  assert.match(message("exp(1000)"), /too large/);
  assert.match(message("2 ^"), /incomplete/);
  assert.throws(() => calc("0 ^ -1"), isFormulaPending, "like a division by zero");
});

test("a function with an input that has no value yet is not calculated yet", () => {
  const empty = [number("a", "a", "3"), number("b", "b", "")];
  assert.throws(() => calc("max([a], [b])", empty), isFormulaPending);
  // A mistake elsewhere is still reported, not hidden behind the empty input.
  assert.throws(
    () => calc("max([b], [weight])", empty),
    (error) => !isFormulaPending(error) && /Unknown attribute "weight"/.test((error as Error).message),
  );
});

test("references inside functions are stored by id and shown by name", () => {
  const stored = getStoredFormulaFromDisplay("max([mass], [print time])", job, "result");
  assert.equal(stored, "max([attr:mass], [attr:time])");
  assert.equal(getDisplayFormula(stored, job, "result"), "max([mass], [print time])");
  assert.deepEqual(
    evaluateDerivedAttribute(derived("result", "result", stored), [...job, derived("result", "result", stored)]).references,
    ["mass", "print time"],
  );
});

test("two dates give a duration in days (#50)", () => {
  const date = (id: string, value: string): NodeAttribute => ({ id, name: id, value, unit: "", type: "date" });
  assert.equal(calc("[end] - [start]", [date("start", "2024-02-01"), date("end", "2024-03-01")]), 29);
  assert.equal(calc("([end] - [start]) / 7", [date("start", "2024-01-01"), date("end", "2024-01-15")]), 2);
});

test("if(…) and count([…]) in the element editor, as in the model (#148)", () => {
  const shape: NodeAttribute = { id: "shape", name: "shape", value: "ring", unit: "", type: "list", options: ["ring", "out and back"] };
  const zones: NodeAttribute = { id: "zones", name: "zones", value: '["1","2"]', unit: "", type: "multiselect", options: ["1", "2", "3"] };
  const twice = derived("twice", "twice", "[mass] * 2");
  assert.equal(calc('if([shape] = "ring", 1, 2)', [shape]), 1);
  assert.equal(calc('if([shape] = "out and back", 1, 2)', [shape]), 2);
  // A calculated attribute in the condition is calculated.
  assert.equal(calc("if([twice] > 200, [twice], 0)", [...job, twice]), 240);
  assert.equal(calc("count([zones]) * 10", [zones]), 20);
  assert.throws(() => calc("count([mass])", job), /counts the options chosen in a multiselect attribute/);
});

test("a formula can give a text or a date, stored as it is shown (#165, #168)", () => {
  const date = (id: string, name: string, value: string): NodeAttribute => ({ id, name, value, unit: "", type: "date" });
  const attributes = [
    number("hardness", "hardness", "11.2"),
    derived("range", "range", 'if([attr:hardness] < 8.4, "soft", if([attr:hardness] <= 14, "medium", "hard"))'),
    date("brewed", "brew date", "2027-01-01"),
    number("lead", "lead time", "60"),
    derived("ready", "ready date", "[attr:brewed] + [attr:lead] / 24"),
    derived("days", "days", "[attr:ready] - [attr:brewed]"),
    derived("label", "label", 'ifempty([attr:hardness], "unknown")'),
  ];
  const fresh = recalculateDerivedAttributes(attributes);
  const value = (id: string) => fresh.find((attribute) => attribute.id === id)!.value;
  assert.equal(value("range"), "medium");
  assert.equal(value("ready"), "2027-01-03T12:00");
  assert.equal(value("days"), "2.5");
  assert.equal(calc('if([mass] > 200, "a", "b")', job), "b");
  assert.equal(formatDerivedValue(calc("[brew date] + 1", attributes) as never), "2027-01-02");
  // A text is a result only; calculating with one is a mistake.
  assert.throws(() => calc('"soft" * 2'), /cannot be calculated with/);
  assert.throws(() => calc('max(1, "two")'), /cannot be calculated with/);
});

test("a Derived Formula looks a value up in the element's Lookup table attribute (#222)", () => {
  const curve: NodeAttribute = { id: "curve", name: "heating curve", value: "outdoor ; supply\n-12 ; 125\n15 ; 80", unit: "", type: "table" };
  const outdoor = number("outdoor", "outdoor temperature", "1.5");
  // The formula as the editor stores it, with references by id.
  const stored = getStoredFormulaFromDisplay("interpolate([heating curve], [outdoor temperature])", [curve, outdoor], "result");
  assert.equal(calc(stored, [curve, outdoor]), 102.5);
  const empty: NodeAttribute = { ...curve, value: "" };
  assert.throws(() => calc(stored, [empty, outdoor]), (error: unknown) => isFormulaPending(error));
});

test("if() on a Related Formula reads its calculated value, and waits while it has none (#247)", () => {
  const capacity = (value: string): NodeAttribute => ({
    id: "capacity",
    name: "capacity",
    value,
    unit: "bags/h",
    type: "related",
    formula: 'sum([capacity] of "performed by")',
  });
  const formula = "if([capacity] > 0, round([load] / [capacity] * 100, 1), 0)";
  const step = (value: string) => [number("load", "load", "2600"), capacity(value)];
  // As the panel calculates it: with the Related Formula's value over the model.
  assert.equal(calc(formula, step("3000")), 86.7);
  // Not calculated over the model (yet): not the else branch's 0.
  assert.throws(() => calc(formula, step("")), (error) => isFormulaPending(error));
  assert.throws(() => calc("[load] / [capacity]", step("")), (error) => isFormulaPending(error));
});

test("a value out of a function's range says so in the panel, also where another formula reads it (#261)", () => {
  const lift = [
    number("length", "length", "250"),
    number("height", "height", "286"),
    derived("slope", "slope angle", "deg(asin([height] / [length]))"),
  ];
  const error = (attribute: NodeAttribute) => {
    try {
      evaluateDerivedAttribute(attribute, [...lift, attribute]);
    } catch (caught) {
      return caught;
    }
    assert.fail("it gave a value");
  };
  const own = error(lift[2]);
  assert.ok(isFormulaOutOfRange(own));
  assert.equal((own as Error).message, "asin of 1.144: the value must be from -1 to 1.");
  const reading = error(derived("gradient", "gradient", "tan(rad([slope angle])) * 100"));
  assert.ok(isFormulaOutOfRange(reading));
  assert.equal((reading as Error).message, '"slope angle" cannot be calculated: asin of 1.144: the value must be from -1 to 1.');
});

test("lowest() and highest() read the range of a Number in the element panel", () => {
  const consumption: NodeAttribute = { ...number("c", "consumption", "12"), range: { min: "8", max: "20" } };
  assert.equal(calc("round(900 / highest([consumption]))", [consumption]), 45);
  assert.equal(calc("900 / lowest([consumption])", [consumption]), 112.5);
  // Without a range, a value is its own lowest and highest; without a value there is none (#389).
  assert.equal(calc("lowest([consumption])", [number("c", "consumption", "12")]), 12);
  assert.throws(() => calc("lowest([consumption])", [number("c", "consumption", "")]), (error: unknown) => isFormulaPending(error));
});
