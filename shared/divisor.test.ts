import assert from "node:assert/strict";
import test from "node:test";
import { divisorMethod, findDivisor, NoDivisorError } from "./divisor";
import { frameReferences, printExpression, readFormula, scopedReferences } from "./expression";
import { formulaUnitsOf } from "./formula-units";
import { isFormulaPending } from "./formula";
import { RelatedCalculator, type GraphAttribute, type RelatedGraph } from "./related-formula";

const items = (values: number[]) => values.map((value, index) => ({ name: `P${index + 1}`, value }));
const sainteLague = (values: number[], total: number) => {
  const divisor = findDivisor(items(values), total, "sainte-lague");
  return values.map((value) => Math.round(value / divisor));
};
const dhondt = (values: number[], total: number) => {
  const divisor = findDivisor(items(values), total, "dhondt");
  return values.map((value) => Math.floor(value / divisor));
};
const sum = (values: number[]) => values.reduce((all, value) => all + value, 0);

test("the textbook allocations of both methods", () => {
  assert.deepEqual(dhondt([100_000, 80_000, 30_000, 20_000], 8), [4, 3, 1, 0]);
  assert.deepEqual(sainteLague([100_000, 80_000, 30_000, 20_000], 8), [3, 3, 1, 1]);
  assert.deepEqual(sainteLague([53_000, 24_000, 23_000], 7), [3, 2, 2]);
});

test("the rounded quotients add up to the total, and match handing out one at a time", () => {
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (let run = 0; run < 400; run += 1) {
    const values = Array.from({ length: 1 + Math.floor(random() * 12) }, () => 1 + Math.floor(random() ** 4 * 1e6) + random());
    const total = Math.floor(random() * 700);
    for (const [allocate, step] of [[sainteLague, 0.5], [dhondt, 1]] as const) {
      const counts = values.map(() => 0);
      for (let seat = 0; seat < total; seat += 1) {
        const quotients = values.map((value, index) => value / (counts[index] + step));
        counts[quotients.indexOf(Math.max(...quotients))] += 1;
      }
      assert.deepEqual(allocate(values, total), counts, `${values} for ${total}`);
      assert.equal(sum(counts), total);
    }
  }
});

test("the divisor is a short number, also of small values", () => {
  assert.equal(findDivisor(items([100, 80]), 9, "sainte-lague"), 20);
  assert.equal(findDivisor(items([0.6, 0.3]), 3, "sainte-lague"), 0.3);
  // Nothing to share out leaves everyone with 0.
  assert.deepEqual(sainteLague([10, 5], 0), [0, 0]);
});

test("a tie, a total that is not whole and a value below 0 have no divisor", () => {
  const message = (values: number[], total: number) => {
    try {
      findDivisor(items(values), total, "sainte-lague");
    } catch (error) {
      assert.ok(error instanceof NoDivisorError);
      return error.message;
    }
    return "";
  };
  assert.match(message([100, 100, 30], 1), /add up to 1: P1, P2 tie for the last one/);
  assert.match(message([100, 50], 2.5), /whole number, and 2.5 is not one/);
  assert.match(message([100, -5], 3), /P2 has -5/);
});

const attribute = (name: string, type: string, value: string, unit?: string): GraphAttribute => ({ id: name, name, type, value, unit });
const formula = (name: string, type: string, text: string): GraphAttribute => ({ id: name, name, type, formula: text, value: "" });

/** An election with a threshold: party C does not take part. */
const election = (total = "8", votes = ["100000", "80000", "30000", "20000"]): RelatedGraph => ({
  elements: [
    {
      id: "E",
      name: "Election",
      type: "Election",
      attributes: [
        attribute("seats", "number", total),
        formula("divisor", "related", 'divisor([votes] of "contests" where [qualifies] = 1, [seats], "sainte-lague")'),
        formula("allocated", "related", 'sum([seats] of "contests")'),
      ],
    },
    ...votes.map((value, index) => ({
      id: `P${index}`,
      name: "ABCD"[index],
      type: "Party",
      attributes: [
        attribute("votes", "number", value, "kg"),
        attribute("qualifies", "number", index === 2 ? "0" : "1"),
        formula("divisor", "related", 'only([divisor] of incoming "contests")'),
        formula("seats", "derived", "round([votes] * [qualifies] / [divisor])"),
      ],
    })),
  ],
  relationships: votes.map((_, index) => ({ id: `r${index}`, source: "E", target: `P${index}`, name: "contests" })),
});

test("a model finds its divisor, and the seats follow the votes", () => {
  const seats = (graph: RelatedGraph) => {
    const calculator = new RelatedCalculator(graph);
    return [calculator.value("E", "allocated"), ...graph.elements.slice(1).map((party) => calculator.value(party.id, "seats"))];
  };
  assert.deepEqual(seats(election()), [8, 4, 3, 0, 1]);
  assert.deepEqual(seats(election("8", ["100000", "80000", "30000", "60000"])), [8, 3, 3, 0, 2]);
  assert.deepEqual(seats(election("631")).slice(0, 1), [631]);
});

test("Validate names a tie; votes that are all 0 or empty are not calculated yet", () => {
  const problems = (graph: RelatedGraph) =>
    new RelatedCalculator(graph).formulaLoopProblems(["E"]).filter((problem) => problem.attributeName === "divisor").map((problem) => problem.message);
  assert.match(problems(election("1", ["5", "5", "9", "1"]))[0], /"divisor" cannot be calculated: No divisor .* A, B tie/);
  // Votes of 0 only wait; an empty input is named as what the divisor waits for (#214).
  const waiting: Array<[string[], string[]]> = [
    [["0", "0", "0", "0"], []],
    [["5", "", "1", "1"], ['"divisor" is not calculated yet: "votes" of B has no value.']],
  ];
  for (const [votes, expected] of waiting) {
    assert.deepEqual(problems(election("8", votes)), expected);
    assert.throws(() => new RelatedCalculator(election("8", votes)).value("E", "divisor"), isFormulaPending);
  }
});

test("the divisor is in the values' unit, and its total is read on the formula's own element", () => {
  assert.deepEqual(formulaUnitsOf(new RelatedCalculator(election()), "E", "divisor"), { unit: "kg", problems: [] });
  const node = readFormula('divisor([votes] of "contests", [seats], "D\'Hondt")', { related: true });
  assert.equal(printExpression(node), 'divisor([votes] of "contests", [seats], "dhondt")');
  assert.deepEqual(scopedReferences(node).map(({ name, within }) => [name, within !== null]), [["votes", true], ["seats", false]]);
  assert.deepEqual(frameReferences(node), []);
  assert.equal(divisorMethod("hare"), null);
});

test("what is missing is said with how it is written", () => {
  for (const text of [
    'divisor([votes] of "contests")',
    'divisor([votes] of "contests", 630)',
    'divisor([votes] of "contests", 630, "hare")',
    'divisor([votes] of "contests", 630, "dhondt", 1)',
    "divisor([votes], 630)",
    "divisor",
  ]) {
    assert.throws(() => readFormula(text, { related: true }), /divisor reads divisor\(\[votes\] of "relationship", 630, "sainte-lague"\)/, text);
  }
  assert.throws(() => readFormula('divisor([votes] of "contests", 630, "dhondt")'), /Related Formula/);
});

test("very large totals and values get an answer", () => {
  assert.throws(() => findDivisor(items([3, 5, 8.37]), 1e17 + 64, "sainte-lague"), NoDivisorError);
  assert.throws(() => findDivisor(items([3, 5]), Infinity, "dhondt"), NoDivisorError);
  assert.equal(sum(sainteLague([1e308, 1.1e308], 21)), 21);
  assert.deepEqual(dhondt([1e308, 1.1e308], 21), [10, 11]);
  const large = findDivisor(items([3, 5, 8.37]), 1e9, "sainte-lague");
  assert.ok(Math.abs(16.37 / large - 1e9) < 2);
});
