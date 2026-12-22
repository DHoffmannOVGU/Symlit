import assert from "node:assert/strict";
import test from "node:test";
import { FormulaGapError, isFormulaPending } from "./formula";
import { RelatedCalculator, type GraphAttribute, type GraphElement, type RelatedGraph } from "./related-formula";

// #279: ifempty falls back where there is nothing to take, not where a related
// element's value cannot be calculated, so a running balance does not restart after a gap.

const number = (name: string, value: string): GraphAttribute => ({ id: name, name, type: "number", value });
const related = (name: string, formula: string): GraphAttribute => ({ id: name, name, type: "related", formula, value: "" });
const derived = (name: string, formula: string): GraphAttribute => ({ id: name, name, type: "derived", formula, value: "" });

const hour = (id: string, pumped: string, turbined: string): GraphElement => ({
  id,
  name: id,
  type: "Operating hour",
  attributes: [
    number("start volume", "100"),
    number("pumped", pumped),
    number("turbined", turbined),
    related("previous volume", 'only([volume after] of incoming "followed by")'),
    derived("volume before", "ifempty([previous volume], [start volume])"),
    derived("volume after", "[volume before] + [pumped] - [turbined]"),
  ],
});

const day = (pumpedAt2: string): RelatedGraph => {
  const hours = [hour("01:00", "10", "0"), hour("02:00", pumpedAt2, "0"), hour("03:00", "0", "5"), hour("04:00", "0", "5")];
  return {
    elements: hours,
    relationships: hours.slice(1).map((next, index) => ({ source: hours[index].id, target: next.id, name: "followed by" })),
  };
};

test("a running balance starts at the default and is carried from step to step", () => {
  const calculator = new RelatedCalculator(day("20"));
  assert.equal(calculator.value("01:00", "volume before"), 100, "the first hour has no hour before it");
  assert.deepEqual(
    ["01:00", "02:00", "03:00", "04:00"].map((id) => calculator.value(id, "volume after")),
    [110, 130, 125, 120],
  );
});

test("after a gap the balance stays empty and says why, instead of restarting at the default", () => {
  const calculator = new RelatedCalculator(day(""));
  assert.equal(calculator.value("01:00", "volume after"), 110);
  for (const id of ["02:00", "03:00", "04:00"]) {
    assert.throws(() => calculator.value(id, "volume after"), isFormulaPending, id);
  }
  for (const id of ["03:00", "04:00"]) {
    assert.throws(
      () => calculator.value(id, "volume before"),
      (error) => error instanceof FormulaGapError && /"pumped" of 02:00 has no value yet/.test((error as Error).message),
      id,
    );
  }
  const explained = calculator.explain("04:00", "volume before");
  assert.equal(explained.value, null);
  assert.equal(explained.problem?.pending, true, "a gap is pending, not a mistake: it does not stop saving");
  assert.match(explained.problem!.message, /"volume after" of 02:00 cannot be calculated/);
});

test("min and max over a related value that cannot be calculated do not fall back either", () => {
  const graph = day("");
  graph.elements[2].attributes.push(related("latest", 'ifempty(max([volume after] of incoming "followed by"), -1)'));
  graph.elements[0].attributes.push(related("latest", 'ifempty(max([volume after] of incoming "followed by"), -1)'));
  const calculator = new RelatedCalculator(graph);
  assert.equal(calculator.value("01:00", "latest"), -1, "no related element: the default");
  assert.throws(() => calculator.value("03:00", "latest"), (error) => error instanceof FormulaGapError);
});

test("an input left empty on a related element is a gap too, named with its element", () => {
  // The element is there but has no value: not "nothing to take" (#279, decided 2026-12-18).
  const graph: RelatedGraph = {
    elements: [
      { id: "A", name: "A", type: "Step", attributes: [number("end", "")] },
      { id: "B", name: "B", type: "Step", attributes: [related("start", 'ifempty(max([end] of incoming "followed by"), 0)')] },
    ],
    relationships: [{ source: "A", target: "B", name: "followed by" }],
  };
  assert.throws(
    () => new RelatedCalculator(graph).value("B", "start"),
    (error: unknown) => error instanceof FormulaGapError && error.message === '"end" of A has no value yet.',
  );
  // Written on the value itself, the default is for the element without one.
  graph.elements[1].attributes[0].formula = 'max(ifempty([end], 7) of incoming "followed by")';
  assert.equal(new RelatedCalculator(graph).value("B", "start"), 7);
});
