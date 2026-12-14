import assert from "node:assert/strict";
import test from "node:test";
import { isFormulaPending, parseFormula, printFormula } from "./formula";
import {
  displayRelatedFormula,
  relatedFormulaContext,
  RelatedCalculator,
  storeRelatedFormula,
  type GraphAttribute,
  type GraphRelationship,
  type RelatedGraph,
} from "./related-formula";

const number = (name: string, value: string | number): GraphAttribute => ({ id: name, name, type: "number", value: String(value) });
const related = (name: string, formula: string): GraphAttribute => ({ id: name, name, type: "related", formula, value: "" });
const step = (id: string, duration: number | null, extra: GraphAttribute[] = []) => ({
  id,
  name: id,
  type: "Care step",
  attributes: [...(duration === null ? [] : [number("duration", duration)]), ...extra],
});
const then = (source: string, target: string, share?: number, name = "followed by"): GraphRelationship => ({
  id: `${source}>${target}`,
  source,
  target,
  name,
  ...(share === undefined ? {} : { attributes: [number("share", share)] }),
});

/**
 * The patient pathway of an emergency department (issue #209): two ways in,
 * which come together at the assessment, and three ways out.
 */
const pathway = (): RelatedGraph => ({
  elements: [
    step("Handover", 30),
    step("Booking", 10),
    step("Triage", 15),
    step("Assessment", 90),
    step("Redirect", 10),
    step("Diagnostics", 75),
    step("Review", 60),
    step("Bed wait", 360),
    step("To ward", 15),
    step("Discharge", 15),
  ],
  relationships: [
    then("Handover", "Assessment", 100),
    then("Booking", "Triage", 100),
    then("Triage", "Assessment", 85),
    then("Triage", "Redirect", 15),
    then("Assessment", "Diagnostics", 60),
    then("Assessment", "Discharge", 40),
    then("Diagnostics", "Review", 35),
    then("Diagnostics", "Discharge", 65),
    then("Review", "Bed wait", 80),
    then("Review", "Discharge", 20),
    then("Bed wait", "To ward", 100),
  ],
});

const WITHIN = 'share(sum([duration]) <= 240 along "followed by" by [share])';
const calculatorWith = (graph: RelatedGraph, id: string, formula: string) => {
  graph.elements.find((candidate) => candidate.id === id)!.attributes.push(related("result", formula));
  return new RelatedCalculator(graph);
};
const calc = (graph: RelatedGraph, id: string, formula: string) => calculatorWith(graph, id, formula).value(id, "result") as number;
const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} is not ${expected}`);

test("the share of routes within a limit, weighted by the branches' shares", () => {
  // Walk-in: 15 % redirected (35 min), 34 % discharged after assessment (130), 33.15 % after diagnostics (205).
  close(calc(pathway(), "Booking", WITHIN), 15 + 34 + 33.15);
  // By ambulance: 40 % (135 min) and 39 % (210 min); review and the bed wait are over.
  close(calc(pathway(), "Handover", WITHIN), 79);
  close(calc(pathway(), "Booking", 'share(sum([duration]) > 240 along "followed by" by [share])'), 100 - 82.15);
  close(calc(pathway(), "Handover", 'share(sum([duration]) <= 720 along "followed by" by [share])'), 100);
  close(calc(pathway(), "To ward", WITHIN), 100);
});

test("shares count relative to the other branches of an element, so percent and fractions give the same", () => {
  const graph = pathway();
  for (const relationship of graph.relationships) {
    relationship.attributes = [number("share", Number(relationship.attributes![0].value) / 100)];
  }
  close(calc(graph, "Booking", WITHIN), 82.15);
});

test("without by, every route counts the same", () => {
  // Handover: 4 routes (135, 210, 270, 630 min), 2 within.
  close(calc(pathway(), "Handover", 'share(sum([duration]) <= 240 along "followed by")'), 50);
  close(calc(pathway(), "Handover", 'share(sum([duration]) = 135 along "followed by")'), 25);
  close(calc(pathway(), "Handover", 'share(sum([duration]) != 135 along "followed by")'), 75);
});

test("the limit can be the element's own attribute, and the value any calculation", () => {
  const graph = pathway();
  graph.elements.find((candidate) => candidate.id === "Handover")!.attributes.push(number("limit", 135));
  close(calc(graph, "Handover", 'share(sum([duration]) <= own [limit] along "followed by" by [share])'), 40);
  close(calc(pathway(), "Handover", 'share(sum([duration] / 60) <= 4 along "followed by" by [share])'), 79);
});

test("routes can be followed against the relationship's direction", () => {
  // Into Discharge: from Assessment, Diagnostics and Review, each from Handover or Booking → Triage.
  const value = calc(pathway(), "Discharge", 'share(sum([duration]) <= 135 along incoming "followed by")');
  close(value, (2 / 6) * 100);
});

test("the explanation lists the routes, those that count most first", () => {
  const explained = calculatorWith(pathway(), "Handover", WITHIN).explain("Handover", "result");
  const routes = explained.explanations[0].routes!;
  assert.equal(routes.count, 4);
  assert.equal(routes.meeting, 2);
  assert.equal(routes.cutOff, 0);
  assert.deepEqual(routes.listed[0], { steps: ["Handover", "Assessment", "Discharge"], total: 135, share: 0.4, meets: true });
  assert.deepEqual(routes.listed.map((route) => route.total), [135, 210, 630, 270]);
  assert.deepEqual(routes.listed.map((route) => route.meets), [true, true, false, false]);
});

test("a loop that a share of the routes takes is followed until it no longer counts", () => {
  // 5 % come back from Discharge to Triage.
  const graph = pathway();
  graph.relationships.push(then("Discharge", "Triage", 5));
  graph.elements.push(step("Home", 0));
  graph.relationships.push(then("Discharge", "Home", 95));
  const calculator = calculatorWith(graph, "Booking", WITHIN);
  const value = calculator.value("Booking", "result") as number;
  // Fewer are within 4 hours than without the loop, since some go round again.
  assert.ok(value < 82.15 && value > 78, String(value));
  const routes = calculator.explain("Booking", "result").explanations[0].routes!;
  assert.ok(routes.cutOff > 0 && routes.cutOff < 1e-5, String(routes.cutOff));
  // Without a share, the routes round a loop have no end.
  assert.throws(() => calc(graph, "Handover", 'share(sum([duration]) <= 240 along "followed by")'), /go round a loop \(Assessment → Diagnostics → Review → Discharge → Triage → Assessment\)/);
});

test("a loop that nothing leaves has no value, and says so", () => {
  const graph: RelatedGraph = {
    elements: [step("A", 1), step("B", 1)],
    relationships: [then("A", "B", 100), then("B", "A", 100)],
  };
  assert.throws(() => calc(graph, "A", WITHIN), /goes round a loop that nothing leaves/);
});

test("the share can be the reached element's attribute; a step without the value adds nothing", () => {
  const graph: RelatedGraph = {
    elements: [
      { id: "ED", name: "ED", type: "Department", attributes: [] },
      step("Fast", 100, [number("share", 75)]),
      step("Slow", 300, [number("share", 25)]),
    ],
    relationships: [then("ED", "Fast", undefined, "receives"), then("ED", "Slow", undefined, "receives")],
  };
  const calculator = calculatorWith(graph, "ED", 'share(sum([duration]) <= 240 along "receives" by [share])');
  close(calculator.value("ED", "result") as number, 75);
  assert.equal(calculator.explain("ED", "result").explanations[0].without, 1);
});

test("what is missing is said: a branch without a share, a step without a value yet", () => {
  const missing = pathway();
  missing.relationships.find((relationship) => relationship.id === "Review>Discharge")!.attributes = undefined;
  assert.throws(() => calc(missing, "Handover", WITHIN), /from Review to Discharge has no \[share\]/);
  const empty = pathway();
  empty.elements.find((candidate) => candidate.id === "Review")!.attributes[0].value = "";
  assert.throws(() => calc(empty, "Handover", WITHIN), (error) => isFormulaPending(error));
});

test("share is read, printed and its mistakes explained", () => {
  for (const formula of [
    WITHIN,
    'share(sum([duration]) > own [limit] along incoming "followed by")',
    'round(share(sum([cost] * 2) != 0 along "supplies" by [volume]), 1) / 100',
  ]) {
    assert.equal(printFormula(parseFormula(formula, { aggregates: true })), formula);
  }
  const fails = (formula: string, message: RegExp) => assert.throws(() => parseFormula(formula, { aggregates: true }), message);
  fails('share([duration] <= 240 along "followed by")', /share reads share\(sum\(/);
  fails('share(sum([duration]) along "followed by")', /compares a route's total/);
  fails('share(sum([duration]) <= "long" along "followed by")', /with a number or own/);
  fails('share(sum([duration]) <= 240 of "followed by")', /share reads/);
  fails('share(sum([duration]) <= 240 along all)', /follows one relationship/);
  fails('share(sum([duration]) <= 240 along "followed by" by share)', /After by comes the attribute/);
  fails('share(sum(sum([x] of "a")) <= 240 along "followed by")', /come from the elements on the route/);
  assert.throws(() => parseFormula(WITHIN), /Related Formula/);
});

test("its references are stored by id and shown by name again", () => {
  const graph = pathway();
  for (const element of graph.elements) element.attributes[0].id = "a-duration";
  for (const relationship of graph.relationships) relationship.attributes![0].id = "a-share";
  const handover = graph.elements.find((candidate) => candidate.id === "Handover")!;
  handover.attributes.push({ id: "a-limit", name: "limit", type: "number", value: "240" });
  const context = relatedFormulaContext(graph, "Handover", handover.attributes);
  const written = 'share(sum([duration]) <= own [limit] along "followed by" by [share])';
  const stored = storeRelatedFormula(written, context);
  assert.equal(stored, 'share(sum([attr:a-duration]) <= own [attr:a-limit] along "followed by" by [attr:a-share])');
  assert.equal(displayRelatedFormula(stored, context), written);
  handover.attributes.push({ id: "result", name: "result", type: "related", formula: stored, value: "" });
  close(new RelatedCalculator(graph).value("Handover", "result") as number, 79);
});
