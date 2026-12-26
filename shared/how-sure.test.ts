import assert from "node:assert/strict";
import test from "node:test";
import type { ModelRule } from "./contracts";
import { casesOf, HowSure, isCount, middleOf, triangleAt, widthAsWritten, type HowSureInput } from "./how-sure";
import type { GraphElement, RelatedGraph } from "./related-formula";

const number = (id: string, name: string, value: string, unit = "kg") => ({ id, name, type: "number", value, unit });
const element = (id: string, type: string, attributes: GraphElement["attributes"]): GraphElement => ({ id, name: id, type, attributes });

const TOO_HEAVY = {
  id: "r1",
  name: "Too heavy",
  enabled: true,
  targetType: "Bike",
  expression: "[total mass] > [permissible mass]",
  outcome: { kind: "issue", severity: "error" },
} as ModelRule;

/** A bike of a frame (written roughly), a battery (written finely) and a limit on the total. */
const bike = (limit = "26"): RelatedGraph => ({
  elements: [
    element("Bike", "Bike", [
      { id: "t", name: "total mass", type: "related", formula: 'sum([mass] of "consists of")', unit: "kg" },
      number("l", "permissible mass", limit),
    ]),
    element("Frame", "Frame", [number("m", "mass", "20")]),
    element("Battery", "Battery", [number("m", "mass", "3.6")]),
  ],
  relationships: ["Frame", "Battery"].map((target) => ({ id: `b-${target}`, source: "Bike", target, name: "consists of", kind: "composition" })),
});

const sure = (graph: RelatedGraph, rules: ModelRule[] = [], input?: Partial<HowSureInput>) =>
  new HowSure(graph, [{ rules, elementIds: graph.elements.map((item) => item.id) }], { said: {}, rest: "written", ...input });

const near = (actual: number, expected: number, by = 1e-9) => assert.ok(Math.abs(actual - expected) <= by, `${actual} is not ${expected}`);
const width = (cases: number[]) => middleOf(cases).high - middleOf(cases).low;

test("a number's width is read off how it is written", () => {
  const widths: Array<[string, number]> = [
    ["87.4", 0.05],
    ["2.0", 0.05],
    ["90", 5],
    ["15", 1.5],
    ["75", 2.5],
    ["1067", 0.5],
    ["144000", 500],
    ["300", 30],
    ["0", 0],
    ["1.5e3", 50],
  ];
  for (const [text, half] of widths) near(widthAsWritten(text).half, half);
});

test("a small whole number of things is counted, not guessed", () => {
  assert.equal(isCount(24, "cubicles"), true);
  assert.equal(isCount(4, "patients/nurse"), true);
  assert.equal(isCount(3, undefined), true);
  assert.equal(isCount(90, "min"), false);
  assert.equal(isCount(280, "patients/day"), false);
});

test("a drawn value stays between least and most", () => {
  assert.equal(triangleAt(0, 10, 12, 20), 10);
  assert.equal(triangleAt(1, 10, 12, 20), 20);
  near(triangleAt(0.2, 10, 12, 20), 12);
  assert.equal(triangleAt(0.7, 5, 5, 5), 5);
});

test("draws become 100 cases, lowest first", () => {
  const cases = casesOf(Array.from({ length: 400 }, (_, index) => 400 - index));
  assert.equal(cases.length, 100);
  near(cases[0], 2.5);
  near(cases[99], 398.5);
});

test("a sum moves as far as its guesses do, and the same way every time", () => {
  const find = () => sure(bike()).overview().outcomes.find((outcome) => outcome.title === "total mass")!;
  const outcome = find();
  near(outcome.asWritten!, 23.6);
  // 19 to 21 and 3.55 to 3.65: "20" is written to the nearest 10, but no guess is off by more than a tenth.
  assert.ok(outcome.cases![0] >= 21.5 && outcome.cases![99] <= 25.7);
  assert.deepEqual(find(), outcome);
});

test("a rule holds in so many of 100 cases, against its limit as a demand", () => {
  const graph = bike("24");
  const { outcomes, guesses } = sure(graph, [TOO_HEAVY]).overview();
  const heavy = outcomes.find((outcome) => outcome.kind === "rule")!;
  assert.equal(heavy.holdsAsWritten, false);
  assert.equal(heavy.operator, ">");
  assert.equal(heavy.limit, 24);
  assert.equal(heavy.subject, "total mass");
  assert.ok(heavy.chance! > 20 && heavy.chance! < 45, `${heavy.chance}`);
  const limit = guesses.find((guess) => guess.name === "permissible mass")!;
  assert.deepEqual([limit.low, limit.high, limit.from], [24, 24, "exact"]);
  // The caller's model is as it was.
  assert.equal(graph.elements[1].attributes[0].value, "20");
});

test("the first question is the one that narrows the result most, with the value that turns the rule", () => {
  const answer = sure(bike("24"), [TOO_HEAVY]).answer("rule:r1:Bike")!;
  assert.equal(answer.asks[0].turns?.at, 20.4);
  assert.equal(answer.asks[0].turns?.holds, "above");
  assert.ok(answer.asks[0].narrows > 0.9);
  assert.equal(answer.asks.length + answer.hardlyMatter, 2);
  assert.equal(sure(bike()).answer("rule:gone:Bike"), null);
});

test("what somebody said comes before the model's range, and that before how it is written", () => {
  const graph = bike();
  graph.elements[1].attributes[0].range = { min: "15", max: "30" };
  const guessOf = (name: string, input?: Partial<HowSureInput>) => sure(graph, [], input).overview().guesses.find((guess) => guess.of === name)!;
  const frame = guessOf("Frame");
  assert.deepEqual([frame.low, frame.high, frame.from], [15, 30, "range"]);
  const said = guessOf("Frame", { said: { [frame.key]: { by: 0.5 } } });
  assert.deepEqual([said.low, said.high, said.from], [10, 30, "said"]);
  const battery = guessOf("Battery", { rest: 0.25 });
  assert.deepEqual([battery.low, battery.high, battery.from], [2.7, 4.5, "rest"]);
});

test("one number on every element of a type is one guess, unless each is off by itself", () => {
  const turbines = Array.from({ length: 50 }, (_, index) => `T${index}`);
  const farm: RelatedGraph = {
    elements: [
      element("Farm", "Farm", [{ id: "p", name: "power", type: "related", formula: 'sum([rated power] of "has")', unit: "MW" }]),
      ...turbines.map((id) => element(id, "Turbine", [number("r", "rated power", "8", "MW")])),
    ],
    relationships: turbines.map((target) => ({ id: `h-${target}`, source: "Farm", target, name: "has" })),
  };
  const together = sure(farm).overview();
  assert.equal(together.guesses.length, 1);
  assert.deepEqual([together.guesses[0].kind, together.guesses[0].places], ["alike", 50]);
  const apart = sure(farm, [], { said: { [together.guesses[0].key]: { apart: true } } }).overview();
  assert.ok(width(apart.outcomes[0].cases!) < width(together.outcomes[0].cases!) / 4);
});

test("percentages that split a whole add up to 100 in every case", () => {
  const share = (value: string) => [number("s", "share", value, "%")];
  const graph: RelatedGraph = {
    elements: [
      element("Triage", "Step", [
        { id: "sum", name: "all shares", type: "related", formula: 'sum([share] of outgoing "then")', unit: "%" },
        { id: "time", name: "time", type: "related", formula: 'sum([share] * [duration] of outgoing "then") / 100', unit: "min" },
      ]),
      element("Ward", "Step", [number("d", "duration", "100.0", "min")]),
      element("Home", "Step", [number("d", "duration", "10.0", "min")]),
    ],
    relationships: [
      { id: "a", source: "Triage", target: "Ward", name: "then", attributes: share("40") },
      { id: "b", source: "Triage", target: "Home", name: "then", attributes: share("60") },
    ],
  };
  const { guesses, outcomes } = sure(graph, [], { rest: 0.25 }).overview();
  assert.deepEqual(guesses.find((guess) => guess.kind === "split")?.parts, [
    { name: "Ward", value: 40 },
    { name: "Home", value: 60 },
  ]);
  const sum = outcomes.find((outcome) => outcome.title === "all shares");
  assert.ok(!sum || width(sum.cases!) < 1e-6);
  assert.ok(width(outcomes.find((outcome) => outcome.title === "time")!.cases!) > 5);
});

test("percentages that come together at one element are a split as well", () => {
  const graph: RelatedGraph = {
    elements: [
      element("Farm", "Farm", [{ id: "sum", name: "owned", type: "related", formula: 'sum([share] of incoming "owns")', unit: "%" }]),
      ...["A", "B", "C"].map((id) => element(id, "Owner", [])),
    ],
    relationships: [["A", "50"], ["B", "30"], ["C", "20"]].map(([source, value]) => ({
      id: source,
      source,
      target: "Farm",
      name: "owns",
      attributes: [number("s", "share", value, "%")],
    })),
  };
  const { guesses, outcomes } = sure(graph).overview();
  assert.deepEqual(guesses.map((guess) => [guess.kind, guess.of]), [["split", "“owns” to Farm"]]);
  assert.ok(outcomes.every((outcome) => width(outcome.cases!) < 1e-6));
});
