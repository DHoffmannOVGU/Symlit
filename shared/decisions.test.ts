import assert from "node:assert/strict";
import test from "node:test";
import { isNotReached } from "./formula";
import { modelRuleIssues } from "./model-rules";
import { balanceOf } from "./balance-spaces";
import { uncountedElementIssues } from "./counted-elements";
import { decisionIssues, formulaUnitIssues, unevenShareIssues, unmatchedAggregateIssues } from "./model-validation";
import { evaluateCheck } from "./requirement-check";
import { buildSheetTable, type Sheet } from "./sheets";
import type { ModelRule } from "./schema";
import { graphElementOf, graphRelationshipOf, parseOutcome, RelatedCalculator, type GraphAttribute, type GraphElement, type GraphRelationship, type GraphSpace, type RelatedGraph } from "./related-formula";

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
  id: `${source}>${target} ${name}`,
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
  assert.deepEqual(modelRuleIssues([rule], nodes, [], graph, { projectType: "instance" }), []);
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

// --- Over time: a decision is taken anew at every moment of a span ----------

const stock = (name: string, formula: string): GraphAttribute => ({ id: name, name, type: "stock", formula });
const item = (id: string, attributes: GraphAttribute[], decision = false): GraphElement => ({ id, name: id, type: "Step", ...(decision ? { decision: true } : {}), attributes });
const near = (actual: unknown, expected: number, tolerance = 1e-6) =>
  assert.ok(typeof actual === "number" && Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${actual} is not ${expected}`);
const span = (members: string[], hours: number, step = 1): GraphSpace => ({ id: "space", name: "Plant", members, time: { span: hours, step, unit: "h" } });
/** Reads a value as it is at one time of the span. */
const at = (calculator: RelatedCalculator, hour: number, element: string, attribute: string) =>
  calculator.atMoment("space", hour, () => {
    try {
      return calculator.value(element, attribute);
    } catch (error) {
      return isNotReached(error) ? "not reached" : (error as Error).message;
    }
  });

/** A tank fills at 10 an hour; from 50 on, the valve sends what comes on to the overflow instead. */
const filling = (): RelatedGraph => ({
  elements: [
    item("source", [number("flow", 10)]),
    item("valve", [related("flow", 'sum([flow] of incoming "feeds")'), related("level seen", 'only([level] of "watches")')], true),
    item("tank", [related("inflow", 'sum([flow] of incoming "feeds")'), stock("level", "starts at 0 changes by [inflow] per h")]),
    item("overflow", [related("flow", 'sum([flow] of incoming "feeds")'), derived("open", "reached()"), stock("lost", "starts at 0 changes by if(reached(), [flow], 0) per h")]),
  ],
  relationships: [
    then("source", "valve", undefined, "feeds"),
    then("valve", "tank", "[level seen] < 50", "feeds"),
    then("valve", "overflow", "otherwise", "feeds"),
    then("valve", "tank", undefined, "watches"),
  ],
  spaces: [span(["source", "valve", "tank", "overflow"], 8)],
});

test("over time, an outcome is followed while it holds: a valve turns to the overflow once the tank is full", () => {
  const calculator = new RelatedCalculator(filling());
  assert.equal(at(calculator, 3, "overflow", "open"), 0);
  assert.equal(at(calculator, 3, "overflow", "flow"), "not reached");
  near(at(calculator, 3, "tank", "level"), 30);
  assert.equal(at(calculator, 7, "overflow", "open"), 1);
  assert.equal(at(calculator, 7, "overflow", "flow"), 10);
  // The tank stays full, as its inflow stops: a step that is not reached holds what it has.
  near(calculator.value("tank", "level"), 50, 1e-3);
  near(calculator.value("overflow", "lost"), 30, 1e-3);
  // Outside a moment everything is shown as it is at the end of the span.
  assert.equal(calculator.isReached("tank"), false);
  assert.equal(calculator.isReached("overflow"), true);
  assert.match(calculator.whyNotReached("tank"), /valve took another outcome than "\[level seen\] < 50"/);
  assert.deepEqual(calculator.spaceProblems(), []);
});

test("an outcome that turns with the time turns exactly then, also one that is first asked later", () => {
  const graph: RelatedGraph = {
    elements: [
      item("shift", [], true),
      item("day", [derived("on", "reached()"), derived("hours", "total([on] over time in h)"), stock("made", "starts at 0 changes by if(reached(), 6, 0) per h")]),
      item("evening", [derived("on", "reached()"), derived("hours", "total([on] over time in h)"), derived("since", "time when reached() = 1")], true),
      item("late", [derived("on", "reached()"), derived("hours", "total([on] over time in h)")]),
      item("night", [derived("on", "reached()"), derived("hours", "total([on] over time in h)")]),
    ],
    relationships: [
      then("shift", "day", "time < 7.3"),
      then("shift", "evening", "time >= 7.3 and time < 15.1"),
      then("shift", "night", "otherwise"),
      then("evening", "late", "time >= 11.7"),
    ],
    spaces: [span(["shift", "day", "evening", "late", "night"], 24, 6)],
  };
  const calculator = new RelatedCalculator(graph);
  near(calculator.value("day", "made"), 6 * 7.3, 1e-9);
  near(calculator.value("day", "hours"), 7.3, 1e-9);
  near(calculator.value("evening", "hours"), 7.8, 1e-9);
  near(calculator.value("evening", "since"), 7.3, 1e-8);
  near(calculator.value("late", "hours"), 15.1 - 11.7, 1e-9);
  near(calculator.value("night", "hours"), 24 - 15.1, 1e-9);
});

test("a stock of a step that is not reached keeps its amount; one that starts there has none to start with", () => {
  const graph: RelatedGraph = {
    elements: [
      item("phase", [number("rate", 4)], true),
      item("heat", [related("rate", 'sum([rate] of incoming "followed by")'), stock("energy", "starts at 0 changes by [rate] per h")]),
      item("rest", []),
    ],
    relationships: [then("phase", "heat", "time >= 2 and time < 5"), then("phase", "rest", "otherwise")],
    spaces: [span(["phase", "heat", "rest"], 10)],
  };
  const calculator = new RelatedCalculator(graph);
  near(calculator.value("heat", "energy"), 12, 1e-9);
  near(at(calculator, 1, "heat", "energy"), 0, 1e-9);
  near(at(calculator, 4, "heat", "energy"), 8, 1e-9);
  graph.elements[1].attributes[1].formula = "starts at [rate] changes by [rate] per h";
  assert.match(new RelatedCalculator(graph).spaceProblems()[0].message, /"energy" of heat: heat is not reached/);
});

test("a span is followed again when only the decision switch changes", () => {
  const graph = filling();
  near(new RelatedCalculator(graph).value("tank", "level"), 50, 1e-3);
  graph.elements[1].decision = false;
  near(new RelatedCalculator(graph).value("tank", "level"), 80);
});

test("Validate looks at a decision at every moment, and names the first at which it goes wrong", () => {
  const issuesOf = (change: (graph: RelatedGraph) => void) => {
    const graph = filling();
    change(graph);
    return decisionIssues(new RelatedCalculator(graph), graph.elements.map((element) => element.id)).map((issue) => issue.message);
  };
  assert.deepEqual(issuesOf(() => {}), []);
  // Fine at the end of the span, not at its start.
  assert.match(issuesOf((graph) => (graph.relationships[2].outcome = "time > 2"))[0], /^At 2 h: 2 outcomes of valve hold at once/);
  assert.match(issuesOf((graph) => (graph.relationships[2].outcome = "[level seen] > 60"))[0], /^At \S+ h: No outcome of valve holds/);
});

test("a balance counts what crosses its edge only while the decision sends it there", () => {
  const graph = filling();
  graph.relationships[1].attributes = [number("mass flow", 10)];
  const [quantity] = balanceOf({ id: "space", name: "Plant", members: ["tank"], quantities: [{ attribute: "mass flow", conserved: true, held: "level" }], time: { span: 8, step: 1, unit: "h" } }, graph).quantities;
  assert.equal(quantity.over!.off, null);
  near(quantity.over!.in, 50, 1e-3);
  assert.equal(quantity.in, 0);
});

test("a loop of formulas through a decision has one value, whatever is asked first", () => {
  // Half of what is checked comes back for rework as long as more than `limit` is checked: 10 + 0.5 x = 20.
  const rework = (limit: number): RelatedGraph => ({
    elements: [
      item("start", [number("out", 10)]),
      item("check", [related("amount", 'sum([out] of incoming "followed by")'), derived("out", "[amount]")], true),
      item("rework", [related("out", '0.5 * sum([amount] of incoming "followed by")')]),
      item("done", []),
    ],
    relationships: [then("rework", "check"), then("start", "check"), then("check", "rework", `[amount] > ${limit}`), then("check", "done", "otherwise")],
  });
  for (const first of ["rework", "check", "done"]) {
    const calculator = new RelatedCalculator(rework(5));
    calculator.isReached(first);
    near(calculator.value("check", "amount"), 20);
    near(calculator.value("rework", "out"), 10);
    assert.equal(calculator.isReached("rework"), true);
    assert.equal(calculator.isReached("done"), false);
  }
  // Not enough comes in to send anything back.
  for (const first of ["rework", "check", "done"]) {
    const calculator = new RelatedCalculator(rework(30));
    calculator.isReached(first);
    near(calculator.value("check", "amount"), 10);
    assert.equal(calculator.isReached("rework"), false);
    assert.equal(calculator.isReached("done"), true);
  }
});

test("a decision that cannot be decided yet leaves values open; Validate and sheets still work", () => {
  const graph = mission(9500);
  graph.elements[0].attributes[0].value = "";
  const decision = graph.elements.find((element) => element.id === "landing go")!;
  decision.attributes.push(
    related("next", 'sum([delta-v] of "followed by")'),
    related("typo", 'sum([delta-w] of "followed by")'),
    related("shares", 'share(sum([delta-v]) <= 240 along "followed by" by [delta-v])'),
  );
  const ids = graph.elements.map((element) => element.id);
  const calculator = new RelatedCalculator(graph);
  assert.match(calculator.explain("landing go", "next").problem!.message, /landing go cannot be decided/);
  // What looks at how the model is written does not depend on where the decision goes.
  assert.deepEqual(calculator.linked("landing go", { relationship: "followed by", direction: "outgoing" }).map(({ id }) => id), ["await go", "TEI"]);
  assert.match(unmatchedAggregateIssues(graph, calculator, ids).map((issue) => issue.message).join("\n"), /none of the 2 elements related by "followed by" has an attribute "delta-w"/);
  assert.doesNotThrow(() => unevenShareIssues(calculator, ids));
  assert.doesNotThrow(() => uncountedElementIssues(graph, calculator, ids));
  assert.doesNotThrow(() => formulaUnitIssues(calculator, ids));
  const column = { header: "Step", value: "name" };
  const sheet = { id: "steps", name: "Steps", levels: [{ type: "Mission step", columns: [column] }, { type: "Mission step", relationship: "followed by", columns: [column] }] } as Sheet;
  assert.ok(buildSheetTable(sheet, graph).rows.length > 0);
  // Rules that need to know where it goes say that they could not be checked, and why.
  const nodes = graph.elements.map((element) => ({ id: element.id, type: "part", data: { label: element.name, type: element.type, attributes: element.attributes } }));
  for (const expression of ['any of "followed by" has [delta-v] > 2000', "not reached()"]) {
    const rule = { id: "r", name: "Rule", enabled: true, targetType: "Mission step", expression, outcome: { kind: "issue", severity: "error" } } as ModelRule;
    assert.match(modelRuleIssues([rule], nodes, [], graph, { projectType: "instance" }).map((issue) => issue.message).join("\n"), /could not be checked/, expression);
  }
});

test("along a sequence, only the steps the decisions lead to are added up", () => {
  const flown = (budget: number, moments = false) => {
    const graph = mission(budget);
    graph.elements.find((element) => element.id === "TLI")!.attributes.push(related("still to spend", 'sum([delta-v] along "followed by")'));
    graph.elements.find((element) => element.id === "TEI")!.attributes.push(related("spent before", 'sum([delta-v] along incoming "followed by")'));
    if (moments) graph.spaces = [span(graph.elements.map((element) => element.id), 4)];
    return new RelatedCalculator(graph);
  };
  assert.equal(flown(9500).value("TLI", "still to spend"), 900 + 2100 + 1870 + 1000);
  const apollo8 = flown(5500);
  assert.equal(apollo8.value("TLI", "still to spend"), 900 + 1000);
  assert.equal(apollo8.value("TEI", "spent before"), 3150 + 900);
  // await go, descent, surface and ascent.
  assert.equal(apollo8.explain("TLI", "still to spend").explanations[0].notTaken, 4);
  assert.equal(apollo8.linked("TLI", { relationship: "followed by", direction: "outgoing", along: true }).length, 8);
  assert.equal(at(flown(5500, true), 2, "TLI", "still to spend"), 1900);
  // Later on the way, a decision that turns with the time.
  const graph = mission(9500);
  graph.relationships.find((relationship) => relationship.target === "await go")!.outcome = "time < 3";
  graph.elements.find((element) => element.id === "TLI")!.attributes.push(related("still to spend", 'sum([delta-v] along "followed by")'));
  graph.spaces = [span(graph.elements.map((element) => element.id), 4)];
  const calculator = new RelatedCalculator(graph);
  assert.equal(at(calculator, 2, "TLI", "still to spend"), 5870);
  assert.equal(at(calculator, 3.5, "TLI", "still to spend"), 1900);
});

test("a requirement's check follows decisions, and is undecided while one cannot be decided", () => {
  const graph = mission(5500);
  graph.elements.push({ id: "req", name: "Descent", type: "Requirement", attributes: [{ id: "met", name: "met", type: "check", formula: 'any of "followed by" has [delta-v] > 500' } as GraphAttribute] });
  graph.relationships.push(then("req", "landing go", undefined, "satisfied by"));
  const state = () => {
    const calculator = new RelatedCalculator(graph);
    const requirement = calculator.element("req")!;
    return evaluateCheck(calculator, requirement, requirement.attributes[0]).state;
  };
  // Trans-Earth injection needs 1000 m/s, and is where the decision leads.
  assert.equal(state(), "passed");
  graph.elements[0].attributes[0].value = "9500";
  assert.equal(state(), "failed");
  graph.elements[0].attributes[0].value = "";
  assert.equal(state(), "undecided");
});
