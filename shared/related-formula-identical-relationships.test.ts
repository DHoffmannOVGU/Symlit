import assert from "node:assert/strict";
import test from "node:test";
import { RelatedCalculator, type GraphAttribute, type GraphElement, type ProjectGraphRelationship, type RelatedGraph } from "./related-formula";

// #426: identical relationships (same ends, name and values) in one diagram
// are records of their own, and each counts. Drawings of one relationship in
// several diagrams still count once.

const number = (name: string, value: string): GraphAttribute => ({ id: name, name, type: "number", value });
const related = (name: string, formula: string): GraphAttribute => ({ id: name, name, type: "related", formula, value: "" });
const element = (id: string, type: string): GraphElement => ({ id, name: id, type, attributes: [] });
const check = (id: string, reading: string, viewId = 1, copyOf?: string): ProjectGraphRelationship => ({
  id,
  key: copyOf ?? id,
  source: "Batch 12",
  target: "Hot holding",
  name: "checked at",
  attributes: [number("reading", reading)],
  viewId,
});

const kitchen = (relationships: ProjectGraphRelationship[]): RelatedGraph => ({
  elements: [element("Batch 12", "Batch"), element("Hot holding", "Hot holding step")],
  relationships,
});

const calc = (graph: RelatedGraph, formula: string) => {
  graph.elements.find((candidate) => candidate.id === "Batch 12")!.attributes.push(related("result", formula));
  return new RelatedCalculator(graph).value("Batch 12", "result");
};

test("two identical checks in one diagram are two checks", () => {
  const graph = kitchen([check("e1", "61"), check("e2", "61")]);
  assert.equal(calc(graph, 'count(of "checked at" where type = "Hot holding step")'), 2);
  assert.equal(calc(kitchen([check("e1", "61"), check("e2", "61")]), 'sum([reading] of "checked at")'), 122);
});

test("identical relationships without ids or diagrams count each", () => {
  const plain = (): ProjectGraphRelationship => ({ source: "Batch 12", target: "Hot holding", name: "checked at", attributes: [number("reading", "61")] });
  assert.equal(calc(kitchen([plain(), plain(), plain()]), 'count(of "checked at")'), 3);
});

test("a linked copy in another diagram counts once with its original", () => {
  const graph = kitchen([check("e1", "61", 1), check("e2", "61", 1), check("e1-copy", "61", 2, "e1")]);
  assert.equal(calc(graph, 'count(of "checked at")'), 2);
});

test("the same relationship drawn again in another diagram (before linked copies) counts once", () => {
  // Diagram 1 holds both checks; diagram 2 shows one of them again, drawn anew.
  const graph = kitchen([check("e1", "61", 1), check("e2", "61", 1), check("e3", "61", 2)]);
  assert.equal(calc(graph, 'count(of "checked at")'), 2);
  // Each diagram holds one: taken as the same relationship.
  assert.equal(calc(kitchen([check("e1", "61", 1), check("e3", "61", 2)]), 'count(of "checked at")'), 1);
  // A diagram with more of them than the others sets how many count.
  assert.equal(calc(kitchen([check("e3", "61", 2), check("e1", "61", 1), check("e2", "61", 1)]), 'count(of "checked at")'), 2);
});

test("different values in one diagram are two, as before", () => {
  assert.equal(calc(kitchen([check("e1", "61"), check("e2", "63")]), 'sum([reading] of "checked at")'), 124);
});
