import assert from "node:assert/strict";
import test from "node:test";
import { isNotReached } from "./formula";
import { modelRuleIssues } from "./model-rules";
import { decisionIssues } from "./model-validation";
import type { ModelRule } from "./schema";
import { graphElementOf, graphRelationshipOf, parseOutcome, RelatedCalculator, type GraphAttribute, type GraphRelationship, type RelatedGraph } from "./related-formula";

const number = (name: string, value: string | number): GraphAttribute => ({ id: name, name, type: "number", value: String(value) });
const related = (name: string, formula: string): GraphAttribute => ({ id: name, name, type: "related", formula, value: "" });
const derived = (name: string, formula: string): GraphAttribute => ({ id: name, name, type: "derived", formula, value: "" });

/** A mission step: what is left of the budget after it. */
const step = (id: string, deltaV: number, decision = false) => ({
  id,
  name: id,
  type: "Mission step",
  ...(decision ? { decision: true } : {}),
  attributes: [
    number("delta-v", deltaV),
    related("budget in", 'sum([remaining] of incoming "followed by") + sum([budget] of incoming "performs")'),
    derived("remaining", "[budget in] - [delta-v]"),
    derived("is reached", "reached()"),
  ],
});
const then = (source: string, target: string, outcome?: string, name = "followed by"): GraphRelationship => ({
  id: `${source}>${target}`,
  source,
  target,
  name,
  ...(outcome ? { outcome } : {}),
});

/**
 * The lunar mission of OpenSysML's runtime showcase (mission-sequence.sysml,
 * issue #219): burns spend a delta-v budget; after lunar orbit insertion a
 * decision lands only when 3,970 m/s are left.
 */
const mission = (budget: number): RelatedGraph => ({
  elements: [
    {
      id: "flight",
      name: "flight",
      type: "Flight",
      attributes: [
        number("budget", budget),
        related("left at splashdown", 'only([remaining] of "ends with")'),
        related("landed", 'max([is reached] of "lands with")'),
      ],
    },
    step("TLI", 3150),
    step("LOI", 900),
    step("landing go", 0, true),
    step("await go", 0),
    step("descent", 2100),
    step("surface", 0),
    step("ascent", 1870),
    step("TEI", 1000),
    step("splashdown", 0),
  ],
  relationships: [
    then("flight", "TLI", undefined, "performs"),
    then("flight", "surface", undefined, "lands with"),
    then("flight", "splashdown", undefined, "ends with"),
    then("TLI", "LOI"),
    then("LOI", "landing go"),
    then("landing go", "await go", "[remaining] >= 3970"),
    then("landing go", "TEI", "otherwise"),
    then("await go", "descent"),
    then("descent", "surface"),
    then("surface", "ascent"),
    then("ascent", "TEI"),
    then("TEI", "splashdown"),
  ],
});

test("a budget carried through a decision: Apollo 11 lands, Apollo 8 does not", () => {
  const apollo11 = new RelatedCalculator(mission(9500));
  assert.equal(apollo11.value("flight", "left at splashdown"), 480);
  assert.equal(apollo11.value("flight", "landed"), 1);
  assert.equal(apollo11.value("TEI", "budget in"), 1480);
  assert.equal(apollo11.isReached("descent"), true);

  const apollo8 = new RelatedCalculator(mission(5500));
  assert.equal(apollo8.value("flight", "left at splashdown"), 450);
  assert.equal(apollo8.value("flight", "landed"), 0);
  // The ascent is not reached, so trans-Earth injection takes what the decision had left.
  assert.equal(apollo8.value("TEI", "budget in"), 1450);
  for (const id of ["await go", "descent", "surface", "ascent"]) assert.equal(apollo8.isReached(id), false, id);
  for (const id of ["TLI", "LOI", "landing go", "TEI", "splashdown"]) assert.equal(apollo8.isReached(id), true, id);
});

test("a value along the sequence of an element that is not reached is not calculated, and says why", () => {
  const calculator = new RelatedCalculator(mission(5500));
  assert.throws(() => calculator.value("descent", "remaining"), (error) => isNotReached(error));
  const first = calculator.explain("await go", "budget in");
  assert.equal(first.problem?.notReached, true);
  assert.match(first.problem!.message, /await go is not reached: landing go took another outcome than "\[remaining\] >= 3970"/);
  assert.match(calculator.explain("descent", "budget in").problem!.message, /descent is not reached: await go before it is not reached/);
  // Its other values are calculated as ever.
  assert.equal(calculator.value("descent", "is reached"), 0);
  // The decision's sum says what it left out.
  assert.equal(calculator.explain("TEI", "budget in").explanations[0].notTaken, 1);
});

test("rules do not report values of elements that are not reached as unchecked", () => {
  const graph = mission(5500);
  const rule: ModelRule = {
    id: "r",
    name: "Budget overrun",
    enabled: true,
    targetType: "Mission step",
    expression: "[remaining] < 0",
    outcome: { kind: "issue", severity: "error" },
  } as ModelRule;
  const nodes = graph.elements.map((element) => ({ id: element.id, type: "part", data: { label: element.name, type: element.type, attributes: element.attributes } }));
  assert.deepEqual(modelRuleIssues([rule], nodes, [], graph), []);
});

test("without decisions nothing changes: an outcome on an element that is no decision is not read", () => {
  const graph = mission(5500);
  graph.elements.find((element) => element.id === "landing go")!.decision = false;
  const calculator = new RelatedCalculator(graph);
  assert.equal(calculator.hasDecisions, false);
  // Both ways are followed, as before decisions: TEI adds up both.
  assert.equal(calculator.value("TEI", "budget in"), 1450 + (1450 - 2100 - 1870));
  const issues = decisionIssues(calculator, graph.elements.map((element) => element.id));
  assert.equal(issues.length, 1);
  assert.match(issues[0].message, /landing go is not a decision, so the outcome "\[remaining\] >= 3970", "otherwise"/);
});

test("Validate: outcomes that cannot be read, overlap, leave a case open or are missing", () => {
  const issuesOf = (change: (graph: RelatedGraph) => void, budget = 9500) => {
    const graph = mission(budget);
    change(graph);
    return decisionIssues(new RelatedCalculator(graph), graph.elements.map((element) => element.id)).map((issue) => issue.message);
  };
  const outcome = (graph: RelatedGraph, target: string, text: string | undefined) => {
    graph.relationships.find((relationship) => relationship.source === "landing go" && relationship.target === target)!.outcome = text;
  };
  assert.deepEqual(issuesOf(() => {}), []);
  assert.match(issuesOf((graph) => outcome(graph, "await go", "[remaining] >="))[0], /cannot be read/);
  assert.match(issuesOf((graph) => outcome(graph, "TEI", "[remaining] >= 0"))[0], /2 outcomes of landing go hold at once/);
  assert.match(issuesOf((graph) => outcome(graph, "TEI", "[remaining] < 1000"), 5500)[0], /No outcome of landing go holds/);
  assert.match(issuesOf((graph) => outcome(graph, "TEI", undefined))[0], /its relationship to TEI has no outcome and is always followed/);
  assert.match(
    issuesOf((graph) => {
      outcome(graph, "TEI", undefined);
      outcome(graph, "await go", undefined);
    })[0],
    /is a decision, but none of its relationships has an outcome/,
  );
  // A misspelt attribute would never hold without a word.
  assert.match(issuesOf((graph) => outcome(graph, "await go", "[remainng] >= 3970"))[0], /reads \[remainng\], which landing go does not have/);
  // A decision that reads a value nobody gave cannot be decided.
  const undecided = issuesOf((graph) => {
    graph.elements.find((element) => element.id === "flight")!.attributes[0].value = "";
  });
  assert.match(undecided.join("\n"), /landing go cannot be decided \("\[remaining\] >= 3970"\): .*"budget" of flight has no value yet/);
});

test("own [attribute] in an outcome reads the decision's own value", () => {
  const graph = mission(5500);
  const decision = graph.elements.find((element) => element.id === "landing go")!;
  decision.attributes.push(number("needed", 1000));
  graph.relationships.find((relationship) => relationship.target === "await go")!.outcome = "[remaining] >= own [needed]";
  assert.equal(new RelatedCalculator(graph).isReached("descent"), true);
});

test("a loop is reached through its entry, and left by a decision", () => {
  const item = (id: string, decision = false) => ({ id, name: id, type: "Step", ...(decision ? { decision: true } : {}), attributes: [number("tries", 3), derived("is reached", "reached()")] });
  const graph: RelatedGraph = {
    elements: [item("start"), item("try"), item("check", true), item("done"), item("give up")],
    relationships: [
      then("start", "try"),
      then("try", "check"),
      then("check", "try", "[tries] < 3"),
      then("check", "done", "otherwise"),
      then("give up", "give up 2"),
    ],
  };
  const calculator = new RelatedCalculator(graph);
  for (const id of ["start", "try", "check", "done"]) assert.equal(calculator.isReached(id), true, id);
  // Asked from inside the loop first, the answer is the same.
  const again = new RelatedCalculator(graph);
  assert.equal(again.isReached("check"), true);
  assert.equal(again.isReached("try"), true);
});

test("the editor's data: decision on the element, outcome on the relationship", () => {
  assert.equal(graphElementOf({ id: "a", type: "part", data: { label: "A", decision: true } }).decision, true);
  assert.equal(graphElementOf({ id: "a", type: "part", data: { label: "A" } }).decision, undefined);
  assert.equal(graphRelationshipOf({ id: "e", source: "a", target: "b", data: { label: "followed by", outcome: " otherwise " } }).outcome, "otherwise");
  assert.equal(parseOutcome("Otherwise"), "otherwise");
  assert.ok(parseOutcome("[x] > 1 and [y] = \"go\"") instanceof Error === false);
  assert.match((parseOutcome("sum([x] of \"next\") > 3") as Error).message, /cannot read related elements/);
  assert.ok(parseOutcome("[x] > 1 2") instanceof Error);
});
