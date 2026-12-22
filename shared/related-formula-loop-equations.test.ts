import assert from "node:assert/strict";
import test from "node:test";
import { solveLinear, spectralRadius } from "./loop-solver";
import { RelatedCalculator, type GraphAttribute, type GraphElement, type RelatedGraph } from "./related-formula";

const number = (name: string, value: string): GraphAttribute => ({ id: name, name, type: "number", value });
const related = (name: string, formula: string): GraphAttribute => ({ id: name, name, type: "related", formula, value: "" });
const derived = (name: string, formula: string): GraphAttribute => ({ id: name, name, type: "derived", formula, value: "" });
const element = (id: string, attributes: GraphAttribute[] = []): GraphElement => ({ id, name: id, type: "Unit", attributes });
const link = (source: string, target: string, name = "from") => ({ source, target, name });
const close = (actual: number, expected: number, digits = 1e-8) =>
  assert.ok(Math.abs(actual - expected) <= digits * Math.max(1, Math.abs(expected)), `${actual} ≠ ${expected}`);
const messageOf = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return (error as Error).message;
  }
  return "";
};

test("solveLinear solves, and says when a matrix cannot be inverted", () => {
  assert.deepEqual(solveLinear([[2, 0], [0, 4]], [2, 2]), [1, 0.5]);
  const [x, y] = solveLinear([[0, 1], [1, 1]], [3, 5])!;
  close(x, 2);
  close(y, 3);
  assert.equal(solveLinear([[1, 2], [2, 4]], [1, 2]), null);
  // A pivot below the floor is noise.
  assert.equal(solveLinear([[1e-10]], [1], 1e-8), null);
});

test("spectralRadius is what comes back per round in the long run", () => {
  close(spectralRadius([[0.5]]), 0.5);
  // Rows that add up to more than 1, and still less than everything comes back.
  close(spectralRadius([[0.6, 0.6], [0.6, -0.6]]), 0.6 * Math.SQRT2, 1e-6);
  close(spectralRadius([[1, 0], [0, 0.2]]), 1, 1e-9);
  assert.equal(spectralRadius([[0, 1], [0, 0]]), 0);
  assert.ok(spectralRadius([[0.9999999]]) < 1 - 1e-8);
});

test("a loop whose values depend on each other gets its value (#441)", () => {
  // x = 10 + 0.6 x + 0.6 y and y = 5 + 0.6 x - 0.6 y, round a ring of two elements.
  // Moved off by 1, x is 1.2 off after one round and still comes back.
  const graph: RelatedGraph = {
    elements: [
      element("A", [
        related("x", '10 + sum(0.6 * [x] + 0.6 * [y] of "from")'),
        related("y", '5 + sum(0.6 * [x] - 0.6 * [y] of "from")'),
        derived("both", "[x] + [y]"),
      ]),
      element("B", [related("x", 'sum([x] of "from")'), related("y", 'sum([y] of "from")')]),
    ],
    relationships: [link("A", "B"), link("B", "A")],
  };
  const x = 11.875 / 0.175;
  const y = 3.125 + 0.375 * x;
  const calculator = new RelatedCalculator(graph);
  close(calculator.value("A", "x") as number, x);
  close(calculator.value("A", "y") as number, y);
  close(calculator.value("B", "y") as number, y);
  close(calculator.value("A", "both") as number, x + y);
  assert.deepEqual(calculator.formulaLoopProblems(["A", "B"]), []);
  // Asked for in another order, the same values.
  const other = new RelatedCalculator(graph);
  close(other.value("B", "y") as number, y);
  close(other.value("A", "x") as number, x);
});

test("a bent loop whose values depend on each other gets its value (#441)", () => {
  // A recycle of a reactant and an inert: the conversion falls as the inert builds up.
  const graph = (purge: number): RelatedGraph => ({
    elements: [
      element("Mix", [
        number("feed a", "100"),
        number("feed i", "1"),
        related("a", '[feed a] + sum([a out] of "from")'),
        related("i", '[feed i] + sum([i out] of "from")'),
        derived("inert share", "[i] / ([a] + [i])"),
        derived("conversion", "0.3 - 0.5 * [inert share]"),
        derived("made", "[conversion] * [a]"),
      ]),
      element("Split", [
        number("back", String(1 - purge)),
        related("a out", '[back] * sum([a] - [made] of "from")'),
        related("i out", '[back] * sum([i] of "from")'),
      ]),
    ],
    relationships: [link("Mix", "Split"), link("Split", "Mix")],
  });
  for (const purge of [0.05, 0.01, 0.002]) {
    // The same by plain repetition, far past where it stops changing.
    let a = 0;
    let i = 0;
    for (let round = 0; round < 200000; round += 1) {
      const conversion = 0.3 - (0.5 * i) / (a + i || 1);
      [a, i] = [100 + (1 - purge) * (a - conversion * a), 1 + (1 - purge) * i];
    }
    const calculator = new RelatedCalculator(graph(purge));
    close(calculator.value("Mix", "i") as number, i, 1e-7);
    close(calculator.value("Mix", "a") as number, a, 1e-7);
    close(calculator.value("Mix", "i") as number, 1 / purge, 1e-7);
    assert.deepEqual(calculator.formulaLoopProblems(["Mix", "Split"]), []);
  }
});

test("a loop with no value says which kind it is, and is tried once (#439)", () => {
  const flow = related("flow", '[feed] + sum([share] * [flow] of "from")');
  const graph = (back: string, feed = "10"): RelatedGraph => ({
    elements: [
      element("Mix", [number("feed", feed), flow, derived("double", "[flow] * 2")]),
      element("React", [number("feed", "0"), flow]),
      element("Split", [number("feed", "0"), flow]),
    ],
    relationships: [
      { source: "React", target: "Mix", name: "from", attributes: [number("share", "1")] },
      { source: "Split", target: "React", name: "from", attributes: [number("share", "1")] },
      { source: "Mix", target: "Split", name: "from", attributes: [number("share", back)] },
    ],
  });
  assert.match(
    messageOf(() => new RelatedCalculator(graph("1")).value("Mix", "flow")),
    /does not settle on a value: each round adds 10 and nothing takes it out of the loop; break it/,
  );
  assert.match(
    messageOf(() => new RelatedCalculator(graph("1.01")).value("Mix", "flow")),
    /does not settle on a value: each round 101 % of what went round comes back, so it grows for ever; break it/,
  );
  assert.match(
    messageOf(() => new RelatedCalculator(graph("1", "0")).value("Mix", "flow")),
    /does not settle on a value: its values only pass each other on, and nothing sets them; break it/,
  );
  // Every value of the loop, and what depends on it, has the same reason.
  const closed = new RelatedCalculator(graph("1"));
  const problems = closed.formulaLoopProblems(["Mix", "React", "Split"]);
  assert.deepEqual(problems.map((problem) => [problem.elementId, problem.attributeId, problem.inLoop]), [
    ["Mix", "flow", true],
    ["Mix", "double", false],
    ["React", "flow", true],
    ["Split", "flow", true],
  ]);
  for (const problem of problems) assert.match(problem.message, /each round adds 10/);
});

test("a loop with a step in it still settles by repeating it", () => {
  // round() makes the loop a staircase: no straight lines to jump along.
  const graph: RelatedGraph = {
    elements: [
      element("A", [related("x", '7 + sum(round(0.5 * [x]) of "from")')]),
      element("B", [related("x", 'sum([x] of "from")')]),
    ],
    relationships: [link("A", "B"), link("B", "A")],
  };
  // x = 7 + round(x / 2): 14.
  assert.equal(new RelatedCalculator(graph).value("A", "x"), 14);
});
