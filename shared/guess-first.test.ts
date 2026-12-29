import assert from "node:assert/strict";
import test from "node:test";
import type { ModelRule } from "./contracts";
import { GuessFirst, readGuess, timesOff } from "./guess-first";
import type { GraphElement, GraphRelationship, RelatedGraph } from "./related-formula";

const number = (id: string, name: string, value: string, unit = "kg") => ({ id, name, type: "number", value, unit });
const element = (id: string, type: string, attributes: GraphElement["attributes"]): GraphElement => ({ id, name: id, type, attributes });
const near = (actual: number | undefined, expected: number, by = 1e-3) => assert.ok(Math.abs((actual ?? NaN) - expected) <= by, `${actual} is not ${expected}`);

const TOO_HEAVY = {
  id: "r1",
  name: "Too heavy",
  enabled: true,
  targetType: "Bike",
  expression: "[total mass] > 26",
  outcome: { kind: "issue", severity: "error" },
} as ModelRule;

/** A bike of a frame of 20 kg and a battery of 4 kg. */
const bike: RelatedGraph = {
  elements: [
    element("Bike", "Bike", [{ id: "t", name: "total mass", type: "related", formula: 'sum([mass] of "consists of")', unit: "kg" }]),
    element("Frame", "Frame", [number("m", "mass", "20")]),
    element("Battery", "Battery", [number("m", "mass", "4")]),
    element("Shed", "Shed", [number("m", "mass", "900")]),
  ],
  relationships: ["Frame", "Battery"].map((target) => ({ id: `b-${target}`, source: "Bike", target, name: "consists of", kind: "composition" })),
};
const guessFirst = (graph: RelatedGraph, rules: ModelRule[] = []) => new GuessFirst(graph, [{ rules, elementIds: graph.elements.map(({ id }) => id) }]);

test("a question says what a number rests on and does not give it away", () => {
  const questions = guessFirst(bike, [TOO_HEAVY]).questions();
  assert.equal(questions.length, 1);
  const [{ id, inputs, rules, clues }] = questions;
  assert.equal(id, "Bike:t");
  assert.equal(inputs, 2);
  assert.deepEqual(rules, ["Too heavy"]);
  assert.deepEqual(clues.map(({ of }) => of), ["Frame", "Battery"]);
  assert.ok(!JSON.stringify(questions).includes("24"));
});

test("each number behind a result is asked what it would have to be, the nearest first", () => {
  const argument = guessFirst(bike, [TOO_HEAVY]).argue("Bike", "t", 30)!;
  assert.equal(argument.value, 24);
  assert.deepEqual(argument.ways.map(({ of }) => of), ["Frame", "Battery"]);
  near(argument.ways[0].needs, 26);
  near(argument.ways[1].needs, 10);
  assert.deepEqual(argument.ways[0].starts, [{ rule: "Too heavy", elements: ["Bike"] }]);
  near(argument.together!, 0.25);
});

test("a number that cannot make the guess right alone is counted as such", () => {
  const argument = guessFirst(bike).argue("Bike", "t", 12)!;
  assert.deepEqual(argument.ways.map(({ of }) => of), ["Frame"]);
  assert.equal(argument.cannot, 1);
  // The model's own values are untouched.
  assert.equal(guessFirst(bike).argue("Bike", "t", 24)!.value, 24);
});

test("when a share grows, the others give way", () => {
  const flow = (target: string, share: string): GraphRelationship => ({ id: target, source: "Triage", target, name: "followed by", attributes: [{ id: "s", name: "share", type: "number", value: share, unit: "%" }] });
  const graph: RelatedGraph = {
    elements: [
      element("Triage", "Step", [{ id: "e", name: "mean", type: "related", formula: 'sum(link [share] / 100 * [duration] of "followed by")', unit: "min" }]),
      element("Short", "Step", [number("d", "duration", "10", "min")]),
      element("Long", "Step", [number("d", "duration", "110", "min")]),
    ],
    relationships: [flow("Short", "80"), flow("Long", "20")],
  };
  // 0.8 × 10 + 0.2 × 110 = 30; half and half gives 60.
  const shares = guessFirst(graph).argue("Triage", "e", 60)!.ways.filter(({ share }) => share);
  assert.equal(shares.length, 1);
  near(shares[0].needs, 50);
});

test("the same attribute on several elements of a type can be off as a whole", () => {
  const graph: RelatedGraph = {
    elements: [
      element("Line", "Line", [{ id: "l", name: "route length", type: "related", formula: 'sum([length] of "runs over")', unit: "m" }]),
      ...[700, 800, 900, 1600].map((length, index) => element(`Segment ${index}`, "Segment", [number("n", "length", String(length), "m")])),
    ],
    relationships: [0, 1, 2, 3].map((index) => ({ id: `r${index}`, source: "Line", target: `Segment ${index}`, name: "runs over" })),
  };
  const [first] = guessFirst(graph).argue("Line", "l", 5000)!.ways;
  assert.equal(first.each, true);
  assert.equal(first.elementIds.length, 4);
  near(first.needs, 1.25);
});

test("a counted thing stays whole and says what it gives", () => {
  const graph: RelatedGraph = {
    elements: [element("Plant", "Plant", [number("q", "tanks", "4", "tanks"), number("v", "volume", "1000", "m³"), { id: "t", name: "total", type: "derived", formula: "[tanks] * [volume]", unit: "m³" }])],
    relationships: [],
  };
  const tanks = guessFirst(graph).argue("Plant", "t", 5900)!.ways.find(({ name }) => name === "tanks");
  assert.equal(tanks?.needs, 6);
  assert.equal(tanks?.gives, 6000);
});

test("a typed guess is read with either comma", () => {
  assert.equal(readGuess("1,200"), 1200);
  assert.equal(readGuess("1 200"), 1200);
  assert.equal(readGuess("0,8"), 0.8);
  assert.equal(readGuess("12.5"), 12.5);
  for (const text of ["", "about 5", "0", "-3"]) assert.equal(readGuess(text), null);
  assert.equal(timesOff(50, 100), timesOff(200, 100));
});
