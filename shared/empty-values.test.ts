import assert from "node:assert/strict";
import test from "node:test";
import { FormulaGapError, isFormulaPending } from "./formula";
import { RelatedCalculator, type GraphElement, type RelatedGraph } from "./related-formula";

/*
 * What counts as "no value": an aggregate over related elements that exist
 * never falls back (#279), and `is set` answers no to a value there is
 * nothing for, but not to a gap further up a chain (#372).
 */

const number = (id: string, value = "") => ({ id, name: id, type: "number", value });
const related = (id: string, formula: string) => ({ id, name: id, type: "related", value: "", formula });
const element = (id: string, attributes: GraphElement["attributes"]): GraphElement => ({ id, name: id, type: "Thing", attributes });

function student(marks: Array<[course: string, ec: string, mark: string]>, formula: string) {
  const graph: RelatedGraph = {
    elements: [element("student", [related("total", formula)]), ...marks.map(([id, ec]) => element(id, [number("EC", ec)]))],
    relationships: marks.map(([id, , mark]) => ({ source: "student", target: id, name: "passed", attributes: [number("mark", mark)] })),
  };
  return () => new RelatedCalculator(graph).value("student", "total");
}

test("a where that cannot be decided for one element does not fall back, and names it", () => {
  const passed = 'ifempty(sum([EC] of "passed" where [mark] >= 6), 0)';
  assert.equal(student([["Calculus", "5", "8"], ["Statics", "5", "5"]], passed)(), 5);
  assert.equal(student([], passed)(), 0);
  assert.throws(student([["Calculus", "5", "8"], ["Mentoring", "0", ""]], passed), (error: unknown) => {
    assert.ok(error instanceof FormulaGapError);
    assert.match(error.message, /Mentoring.*"mark"/);
    return true;
  });
  assert.throws(student([["Calculus", "5", "8"], ["Mentoring", "", "7"]], passed), /"EC" of Mentoring has no value yet/);
  // Leaving such elements out is said in the where.
  assert.equal(student([["Calculus", "5", "8"], ["Mentoring", "0", ""]], 'sum([EC] of "passed" where [mark] is set and [mark] >= 6)')(), 5);
});

test("nothing to take still falls back: no element left by the where, or none with the attribute", () => {
  assert.equal(student([["Calculus", "5", "4"]], 'ifempty(max([EC] of "passed" where [mark] >= 6), -1)')(), -1);
  assert.equal(student([["Calculus", "5", "4"]], 'ifempty(max([credits] of "passed"), -1)')(), -1);
});

test("list and only leave out elements without a value, but do not fall back when none has one", () => {
  assert.equal(student([["Calculus", "5", "8"], ["Statics", "", "7"]], 'ifempty(only([EC] of "passed"), 0)')(), 5);
  assert.throws(student([["Statics", "", "7"]], 'ifempty(only([EC] of "passed"), 0)'), FormulaGapError);
});

/** Sprockets in a chain, each with the step to the next; the cassette takes the largest. */
function cassette(teeth: string[], largest: string) {
  const sprockets = teeth.map((value, index) =>
    element(`s${index}`, [number("teeth", value), related("step", '(only([teeth] of "followed by") - [teeth]) / [teeth] * 100')]),
  );
  const graph: RelatedGraph = {
    elements: [element("cassette", [related("largest", largest)]), ...sprockets],
    relationships: [
      ...sprockets.map((sprocket) => ({ source: "cassette", target: sprocket.id, name: "has sprocket" })),
      ...sprockets.slice(1).map((sprocket, index) => ({ source: sprockets[index].id, target: sprocket.id, name: "followed by" })),
    ],
  };
  return () => new RelatedCalculator(graph).value("cassette", "largest");
}

test("is set skips the end of a chain, not a value with a gap behind it", () => {
  const largest = 'max([step] of "has sprocket" where [step] is set)';
  assert.equal(cassette(["10", "12", "15"], largest)(), 25);
  assert.equal(cassette(["10", "12", "15"], 'count(of "has sprocket" where [step] is not set)')(), 1);
  assert.equal(cassette(["10", "12", "15"], 'max([step] of "has sprocket" where [step] * 2 is set)')(), 25);
  // The sprocket after s0 has no teeth entered: s0's step has a gap, which is said.
  assert.throws(cassette(["10", "", "15"], largest), /"teeth" of s1 has no value yet/);
});

test("in if(), a value that is not there is not set, and a gap is still said", () => {
  const graph = (value: string): RelatedGraph => ({
    elements: [
      element("a", [number("end", value)]),
      element("b", [related("before", 'max([end] of incoming "then")'), related("start", "if([before] is set, [before], 100)")]),
    ],
    relationships: [{ source: "a", target: "b", name: "then" }],
  });
  assert.equal(new RelatedCalculator(graph("7")).value("b", "start"), 7);
  assert.equal(new RelatedCalculator({ ...graph("7"), relationships: [] }).value("b", "start"), 100);
  assert.throws(() => new RelatedCalculator(graph("")).value("b", "start"), (error: unknown) => isFormulaPending(error));
});
