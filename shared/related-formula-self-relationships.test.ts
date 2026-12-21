import assert from "node:assert/strict";
import test from "node:test";
import { formulaLoopIssues } from "./model-validation";
import { RelatedCalculator, type GraphAttribute, type GraphElement, type GraphRelationship, type RelatedGraph } from "./related-formula";

// #270: a relationship from an element to itself counts in Related Formulas.

const number = (name: string, value: string): GraphAttribute => ({ id: name, name, type: "number", value });
const related = (name: string, formula: string): GraphAttribute => ({ id: name, name, type: "related", formula, value: "" });
const division = (id: string): GraphElement => ({ id, name: id, type: "Division", attributes: [] });
const coupler = (source: string, target: string, shift: string): GraphRelationship => ({
  source,
  target,
  name: "couples to",
  attributes: [number("octave shift", shift)],
});

/** An organ's couplers: I Choir to II Great and to the Pedal, Sub I and Super I, and Super P. */
const organ = (): RelatedGraph => ({
  elements: [division("I Choir"), division("II Great"), division("Pedal")],
  relationships: [
    coupler("I Choir", "II Great", "0"),
    coupler("I Choir", "Pedal", "0"),
    coupler("I Choir", "I Choir", "-1"),
    coupler("I Choir", "I Choir", "1"),
    coupler("Pedal", "Pedal", "1"),
  ],
});

const calc = (graph: RelatedGraph, id: string, formula: string) => {
  graph.elements.find((candidate) => candidate.id === id)!.attributes.push(related("result", formula));
  return new RelatedCalculator(graph).value(id, "result");
};

test("a relationship from an element to itself is counted, each with its own values", () => {
  assert.equal(calc(organ(), "I Choir", 'count(of outgoing "couples to")'), 4);
  assert.equal(calc(organ(), "I Choir", 'count(of outgoing "couples to" where [octave shift] = -1)'), 1);
  assert.equal(calc(organ(), "I Choir", 'count(of outgoing "couples to" where [octave shift] = 1)'), 1);
  assert.equal(calc(organ(), "I Choir", 'sum([octave shift] of outgoing "couples to")'), 0);
  assert.equal(calc(organ(), "Pedal", 'list([name] of incoming "couples to")'), "I Choir, Pedal");
});

test("a self relationship is one relationship, whichever way it is read", () => {
  // Outgoing and incoming at once: Super P reaches the Pedal once, not twice;
  // with I Choir's coupler to the Pedal that makes 2.
  assert.equal(calc(organ(), "Pedal", "count(of all)"), 2);
});

test("the same relationship drawn in two diagrams still counts once; different values make two", () => {
  const graph = organ();
  // Drawn again in a second diagram, before linked copies (#130): counts once.
  graph.relationships.push({ ...coupler("I Choir", "I Choir", "-1"), viewId: 2 } as GraphRelationship);
  assert.equal(calc(graph, "I Choir", 'count(of outgoing "couples to")'), 4);
  const plain = (): RelatedGraph => ({
    elements: [division("A"), division("B")],
    relationships: [
      { source: "A", target: "B", name: "feeds" },
      { source: "A", target: "B", name: "feeds" },
    ],
  });
  assert.equal(calc(plain(), "A", 'count(of "feeds")'), 1, "without values of their own, B counts once");
});

test("a roll-up that reads itself through a self relationship is a loop, and Validate says so", () => {
  const graph: RelatedGraph = {
    elements: [
      { id: "Spare", name: "Spare", type: "Part", attributes: [number("mass", "2"), related("total", '[mass] + sum([total] of outgoing "consists of")')] },
    ],
    relationships: [{ source: "Spare", target: "Spare", name: "consists of" }],
  };
  const calculator = new RelatedCalculator(graph);
  const issues = formulaLoopIssues(calculator, ["Spare"]);
  assert.equal(issues.length, 1);
  assert.match(issues[0].message, /"total" of Spare depends on itself/);
});
