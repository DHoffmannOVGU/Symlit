import assert from "node:assert/strict";
import test from "node:test";
import { isFormulaPending } from "./formula";
import { formulaLoopIssues, invalidFormulaIssues, unmatchedAggregateIssues } from "./model-validation";
import { RelatedCalculator, type GraphAttribute, type GraphElement, type RelatedGraph } from "./related-formula";

const number = (name: string, value: string): GraphAttribute => ({ id: name, name, type: "number", value });
const text = (name: string, value: string): GraphAttribute => ({ id: name, name, type: "string", value });
const related = (name: string, formula: string): GraphAttribute => ({ id: name, name, type: "related", formula, value: "" });
const derived = (name: string, formula: string): GraphAttribute => ({ id: name, name, type: "derived", formula, value: "" });
const element = (id: string, type: string, attributes: GraphAttribute[] = []): GraphElement => ({ id, name: id, type, attributes });
const link = (source: string, target: string, name = "consists of") => ({ source, target, name });

const TOTAL = "[mass] + sum([total mass] of \"consists of\")";

/** An espresso machine with a boiler group of two parts, and a pump. */
const machine = (): RelatedGraph => ({
  elements: [
    element("E1", "Machine", [number("mass", "2"), related("total mass", TOTAL), related("parts", 'count(of "consists of")')]),
    element("Boiler group", "Assembly", [number("mass", "1"), related("total mass", TOTAL), text("status", "released")]),
    element("Boiler", "Component", [number("mass", "3"), related("total mass", TOTAL), text("status", "released")]),
    element("Heater", "Component", [number("mass", "0.5"), related("total mass", TOTAL), text("status", "draft")]),
    element("Pump", "Pump", [number("mass", "1.5"), related("total mass", TOTAL), text("status", "draft")]),
    element("Tank", "Tank", [number("volume", "1.8")]),
  ],
  relationships: [
    link("E1", "Boiler group"),
    link("Boiler group", "Boiler"),
    link("Boiler group", "Heater"),
    link("E1", "Pump"),
    link("Tank", "Pump", "feeds"),
    // Drawn again in a second diagram: counts once.
    link("E1", "Pump"),
  ],
});
const calc = (graph: RelatedGraph, id: string, formula: string) => {
  const target = graph.elements.find((candidate) => candidate.id === id)!;
  target.attributes.push(related("result", formula));
  return new RelatedCalculator(graph).value(id, "result");
};

test("count and sum one step along a relationship; the same relationship in two diagrams counts once", () => {
  assert.equal(calc(machine(), "E1", 'count(of "consists of")'), 2);
  assert.equal(calc(machine(), "E1", 'sum([mass] of "consists of")'), 2.5);
  assert.equal(calc(machine(), "Pump", 'count(of incoming "feeds")'), 1);
  assert.equal(calc(machine(), "Pump", "count(of all)"), 2);
  assert.equal(calc(machine(), "Pump", "count(of all outgoing)"), 0);
  assert.equal(calc(machine(), "E1", 'count(of "Consists Of")'), 2, "names in any case");
});

test("a roll-up over several levels comes from formulas reading the related elements' formulas", () => {
  const calculator = new RelatedCalculator(machine());
  // 2 + (1 + 3 + 0.5) + 1.5
  assert.equal(calculator.value("E1", "total mass"), 8);
  assert.equal(calculator.value("Boiler group", "total mass"), 4.5);
  assert.equal(calculator.value("Heater", "total mass"), 0.5, "a leaf sums over nothing: 0");
});

test("where keeps the related elements that meet the condition", () => {
  assert.equal(calc(machine(), "Boiler group", 'sum([mass] of "consists of" where [status] = "released")'), 3);
  assert.equal(calc(machine(), "E1", 'count(of "consists of" where type = "pump")'), 1);
  assert.equal(calc(machine(), "E1", 'count(of "consists of" where [mass] > 1 and name contains "group")'), 0);
  assert.equal(calc(machine(), "E1", 'count(of "consists of" where [mass] >= 1 or [status] is not set)'), 2);
  // What is taken can be calculated from the related element's attributes.
  assert.equal(calc(machine(), "Boiler group", 'max([mass] * 2 of "consists of")'), 6);
  // A calculated attribute of the related element can be compared too.
  assert.equal(calc(machine(), "E1", 'count(of "consists of" where [total mass] > 2)'), 1);
});

test("related elements without the attribute do not take part; over none, sum is 0 and avg is not calculated yet", () => {
  assert.equal(calc(machine(), "Pump", 'sum([mass] of incoming "feeds")'), 0, "the tank has no mass");
  assert.throws(() => calc(machine(), "Pump", 'avg([mass] of incoming "feeds")'), isFormulaPending);
  assert.throws(() => calc(machine(), "Heater", 'min([mass] of "consists of")'), isFormulaPending);
  assert.equal(calc(machine(), "Heater", 'count(of "consists of")'), 0);
});

test("an empty value of a related element means not calculated yet, not zero", () => {
  const graph = machine();
  graph.elements.find((candidate) => candidate.id === "Pump")!.attributes[0].value = "";
  assert.throws(() => new RelatedCalculator(graph).value("E1", "total mass"), isFormulaPending);
  // Also in a condition that compares a number.
  const blank = machine();
  blank.elements.find((candidate) => candidate.id === "Heater")!.attributes[0].value = "";
  assert.throws(() => calc(blank, "Boiler group", 'count(of "consists of" where [mass] > 1)'), isFormulaPending);
  // A related element without the attribute does not meet the condition, except "is not set".
  assert.equal(calc(machine(), "E1", 'count(of "consists of" where [status] is not set)'), 0);
  assert.equal(calc(machine(), "Pump", 'count(of incoming "feeds" where [status] is not set)'), 1);
});

test("a circle through related elements is reported, not followed for ever", () => {
  const graph: RelatedGraph = {
    elements: [
      element("A", "Part", [related("total", 'sum([total] of "uses")')]),
      element("B", "Part", [related("total", 'sum([total] of "uses")')]),
    ],
    relationships: [link("A", "B", "uses"), link("B", "A", "uses")],
  };
  assert.throws(() => new RelatedCalculator(graph).value("A", "total"), /Circular/);
});

test("a loop of formulas is reported for every value it leaves empty, upstream too (#63)", () => {
  // A 95 % pass and a 5 % rework path back: Triage → Treat → Review → Treat.
  const graph: RelatedGraph = {
    elements: [
      element("Arrive", "Step", [number("time", "1"), related("total", '[time] + sum([total] of "next")')]),
      element("Treat", "Step", [number("time", "2"), related("total", '[time] + sum([total] of "next")')]),
      element("Review", "Step", [number("time", "3"), related("total", '[time] + sum([total] of "next")'), derived("hours", "[total] / 60")]),
      element("Discharge", "Step", [number("time", "4"), related("total", '[time] + sum([total] of "next")')]),
    ],
    relationships: [link("Arrive", "Treat", "next"), link("Treat", "Review", "next"), link("Review", "Treat", "next"), link("Review", "Discharge", "next")],
  };
  const calculator = new RelatedCalculator(graph);
  assert.equal(calculator.calculatedValues("Arrive").get("total"), "", "still empty: a loop has no value");
  assert.throws(
    () => calculator.value("Treat", "total"),
    (error: Error) => error.name === "CircularFormulaError" && /"total" of Treat → "total" of Review → "total" of Treat/.test(error.message),
  );
  const problems = calculator.formulaLoopProblems(graph.elements.map((e) => e.id));
  assert.deepEqual(
    problems.map((problem) => [problem.elementId, problem.attributeId, problem.inLoop]),
    [
      ["Arrive", "total", false],
      ["Treat", "total", true],
      ["Review", "total", true],
      ["Review", "hours", false],
    ],
  );
  assert.match(problems[0].message, /^"total" cannot be calculated: it depends on a loop of formulas\. Circular formula:/);
  assert.match(problems[1].message, /^"total" cannot be calculated\. Circular formula:/);
  // Validate shows them on their elements.
  assert.deepEqual(
    formulaLoopIssues(calculator, ["Arrive"]).map((issue) => [issue.type, issue.id]),
    [["node", "Arrive"]],
  );
  // Over the whole diagram: the loop once, and one line for what depends on it (#132).
  const issues = formulaLoopIssues(calculator, graph.elements.map((e) => e.id));
  assert.deepEqual(
    issues.map((issue) => [issue.id, issue.relatedNodeIds]),
    [
      ["Treat", ["Treat", "Review"]],
      ["Arrive", ["Arrive", "Review"]],
    ],
  );
  assert.match(issues[0].message, /^2 values cannot be calculated\. Circular formula: "total" of Treat → "total" of Review → "total" of Treat/);
  assert.equal(
    issues[1].message,
    '2 values depend on a loop of formulas and stay empty: "total" of Arrive, "hours" of Review.',
  );
  // Downstream of the loop is unaffected.
  assert.equal(calculator.value("Discharge", "total"), 4);
  // Without a loop there is nothing to report.
  assert.deepEqual(new RelatedCalculator(machine()).formulaLoopProblems(["E1", "Boiler group"]), []);
});

test("a Derived Formula can use a Related Formula of its element, and the editor learns what was used", () => {
  const graph = machine();
  graph.elements[0].attributes.push(number("budget", "10"), derived("reserve", "[budget] - [total mass]"));
  const calculator = new RelatedCalculator(graph);
  assert.equal(calculator.value("E1", "reserve"), 2);
  const values = calculator.calculatedValues("E1");
  assert.equal(values.get("total mass"), "8");
  assert.equal(values.get("reserve"), "2");

  const explained = new RelatedCalculator(machine());
  const boilerGroup = explained.explain("Boiler group", "total mass");
  assert.equal(boilerGroup.value, 4.5);
  assert.deepEqual(boilerGroup.explanations, [{ used: ["Boiler", "Heater"], leftOut: 0, without: 0 }]);
});

test("a Derived Formula cannot aggregate; mistakes say what is wrong", () => {
  const graph = machine();
  graph.elements[0].attributes.push(derived("bad", 'sum([mass] of "consists of")'));
  const result = new RelatedCalculator(graph).explain("E1", "bad");
  assert.equal(result.problem?.pending, false);
  assert.match(result.problem!.message, /Related Formula/);
  assert.match(new RelatedCalculator(machine()).explain("E1", "parts").problem?.message ?? "ok", /ok/);
});

test("the phrase reads as it means, and mistakes say what is wrong", async () => {
  const { readFormula } = await import("./expression");
  const message = (formula: string, aggregates = true) => {
    try {
      readFormula(formula, { related: aggregates });
      return "ok";
    } catch (error) {
      return (error as Error).message;
    }
  };
  assert.equal(message('max([lead time] of \u201csupplied by\u201d where [critical] = yes and ([lead time] > 30 or type = "Pump"))'), "ok");
  assert.equal(message('sum([a] of "x" where [b] is not set or name contains "valve")'), "ok");
  assert.equal(message("count(of all incoming)"), "ok");
  assert.equal(message("sum(1, 2)"), "ok", "the function sum is still there");
  assert.match(message('sum([mass] of "x")', false), /Related Formula/);
  assert.equal(message('sum(count(of "a") of "b")'), "ok", "an aggregate inside another takes its step on each related element");
  assert.match(message('sum([mass] of "a" of "b")'), /one relationship only/);
  assert.match(message("count([x] + 1)"), /count\(of "relationship"\)/);
  assert.equal(message("count([x])"), "ok", "the options chosen in a multiselect (#148)");
  assert.match(message('sum(of "x")'), /needs a value before "of"/);
  assert.match(message("sum([a] of x)"), /name in quotes/);
  assert.match(message('sum([a] of "x", 2)'), /one value/);
  assert.match(message("[a] = 3"), /only in a condition: after where, or in if\(…\)/);
  assert.match(message('count(of "x" where [a] ~ 3)'), /Unexpected token/);
  assert.match(message('count(of "x" where [a] = )'), /incomplete: something is missing after "="/);
  assert.match(message('count(of "x" where [a] is)'), /is set/);
});

test("references are stored by id where they name one attribute, and shown by the name it has now", async () => {
  const {
    displayRelatedFormula,
    relatedFormulaContext,
    remapOwnReferences,
    storeRelatedFormula,
    unlinkedRelatedReferences,
  } = await import("./related-formula");
  // Parts made from one type share its attributes' ids; a hand-made element has its own.
  const typed = (id: string, mass: string): GraphElement => ({
    id,
    name: id,
    type: "Part",
    attributes: [
      { id: "type-mass", name: "mass", type: "number", value: mass },
      { id: "type-total", name: "total", type: "related", formula: "" },
      { id: `${id}-status`, name: "status", type: "string", value: "released" },
    ],
  });
  const graph: RelatedGraph = {
    elements: [typed("Frame", "4"), typed("Arm", "1"), typed("Wrist", "0.5")],
    // Two parts of the frame, each with a status of its own.
    relationships: [link("Frame", "Arm"), link("Frame", "Wrist")],
  };
  const frame = graph.elements[0];
  const context = relatedFormulaContext(graph, "Frame", frame.attributes, "type-total");

  const written = '[mass] + sum([total] of "consists of" where [status] = "released")';
  const stored = storeRelatedFormula(written, context);
  // Its own mass and the parts' total are one attribute each; the parts' status are separate ones.
  assert.equal(stored, '[attr:type-mass] + sum([attr:type-total] of "consists of" where [status] = "released")');
  assert.deepEqual(unlinkedRelatedReferences(stored), ["[status]"]);
  assert.equal(displayRelatedFormula(stored, context), written);

  // Renamed on the elements: the formula shows the new names and still calculates.
  for (const element of graph.elements) {
    element.attributes[0].name = "weight";
    element.attributes[1].name = "total weight";
  }
  const renamed = relatedFormulaContext(graph, "Frame", frame.attributes, "type-total");
  assert.equal(
    displayRelatedFormula(stored, renamed),
    '[weight] + sum([total weight] of "consists of" where [status] = "released")',
  );
  for (const element of graph.elements) element.attributes[1].formula = stored;
  assert.equal(new RelatedCalculator(graph).value("Frame", "type-total"), 5.5);

  // Without related elements known yet, a reference inside stays by name; one that cannot be found shows as stored.
  const alone = relatedFormulaContext(null, "Frame", frame.attributes, "type-total");
  assert.equal(storeRelatedFormula('sum([mass] of "x")', alone), 'sum([mass] of "x")');
  assert.equal(displayRelatedFormula('sum([attr:gone] of "x")', alone), 'sum([attr:gone] of "x")');
  // Not readable yet: stored as written.
  assert.equal(storeRelatedFormula("[weight] + sum(", renamed), "[weight] + sum(");

  // Copied with new ids, its own references follow; the related elements' keep theirs.
  assert.equal(
    remapOwnReferences(stored, new Map([["type-mass", "copy-mass"], ["type-total", "copy-total"]])),
    '[attr:copy-mass] + sum([attr:type-total] of "consists of" where [status] = "released")',
  );
});

test("a Stock's formula is kept by id and follows a rename, what it holds itself included (#490)", async () => {
  const { displayRelatedFormula, relatedFormulaContext, remapOwnReferences, storeRelatedFormula } = await import("./related-formula");
  const number = (id: string, name: string): GraphAttribute => ({ id, name, type: "number", value: "1" });
  const attributes: GraphAttribute[] = [number("a-in", "inflow"), number("a-out", "outflow"), { id: "a-level", name: "level", type: "stock", formula: "" }];
  const context = relatedFormulaContext(null, "Tank", attributes, "a-level");
  const written = "starts at 5 changes by [inflow] - [outflow] * [level] per h";
  const stored = storeRelatedFormula(written, context);
  assert.equal(stored, "starts at 5 changes by [attr:a-in] - [attr:a-out] * [attr:a-level] per h");
  assert.equal(storeRelatedFormula(stored, context), stored);
  assert.equal(displayRelatedFormula(stored, context), written);

  const renamed = attributes.map((attribute) => ({ ...attribute, name: { inflow: "supply", level: "content" }[attribute.name] ?? attribute.name }));
  assert.equal(
    displayRelatedFormula(stored, relatedFormulaContext(null, "Tank", renamed, "a-level")),
    "starts at 5 changes by [supply] - [outflow] * [content] per h",
  );
  assert.equal(
    remapOwnReferences(stored, new Map([["a-in", "b-in"]])),
    "starts at 5 changes by [attr:b-in] - [attr:a-out] * [attr:a-level] per h",
  );

  const onOff = "starts off turns on when [level] < 20 turns off when [level] > 80";
  assert.equal(storeRelatedFormula(onOff, relatedFormulaContext(null, "Tank", attributes)), onOff.replaceAll("[level]", "[attr:a-level]"));
});

test("in a metamodel, a type related to itself links a roll-up's reference to its own attribute", async () => {
  const { relatedFormulaContext, storeRelatedFormula } = await import("./related-formula");
  const part: GraphElement = {
    id: "Part",
    name: "Part",
    type: "Object",
    attributes: [
      { id: "mass", name: "mass", type: "number", value: "" },
      { id: "total", name: "total mass", type: "related", formula: "" },
    ],
  };
  const context = relatedFormulaContext(
    { elements: [part], relationships: [link("Part", "Part")] },
    "Part",
    part.attributes,
    "total",
  );
  assert.equal(
    storeRelatedFormula('[mass] + sum([total mass] of "consists of")', context),
    '[attr:mass] + sum([attr:total] of "consists of")',
  );
});

test("relationships are linked to the metamodel relationship they stand for, and follow its rename", async () => {
  const { deriveRelationId, displayRelatedFormula, linkRelationships, relatedFormulaContext, storeRelatedFormula, unlinkedRelatedReferences } =
    await import("./related-formula");
  // The metamodel: a Machine consists of Components; a Pump is a Component.
  const relations = [
    { id: "mm:1:10:consists", label: "consists of", edgeType: "composition", sourceTypeId: "mm:1:Machine", targetTypeId: "mm:1:Component" },
    { id: "mm:1:10:drives", label: "drives", edgeType: "association", sourceTypeId: "mm:1:Machine", targetTypeId: "mm:1:Component" },
  ];
  const parentMap = new Map([["mm:1:Pump", new Set(["mm:1:Component"])]]);
  const typed = (id: string, typeId: string, mass: string): GraphElement => ({
    id,
    name: id,
    type: typeId.split(":").pop()!,
    typeId,
    attributes: [{ id: "mass", name: "mass", type: "number", value: mass }],
  });
  const graph: RelatedGraph = {
    elements: [typed("E1", "mm:1:Machine", "2"), typed("P1", "mm:1:Pump", "1.5"), typed("B1", "mm:1:Component", "3")],
    relationships: [
      // Drawn with Symlit's suggestion: it says which metamodel relationship it is.
      { source: "E1", target: "P1", name: "consists of", kind: "composition", relationId: "consists" },
      // Drawn before relationships recorded that: worked out from types, name and kind.
      { source: "E1", target: "B1", name: "consists of", kind: "composition" },
      { source: "E1", target: "B1", name: "drives", kind: "association" },
    ],
  };
  assert.equal(deriveRelationId(graph.relationships[1], "mm:1:Machine", "mm:1:Component", relations, parentMap), "consists");
  assert.equal(deriveRelationId(graph.relationships[1], "mm:1:Component", "mm:1:Machine", relations, parentMap), undefined, "the other way round");
  const linked = linkRelationships(graph, relations, parentMap);
  assert.deepEqual(linked.relationships.map((relationship) => relationship.relationId), ["consists", "consists", "drives"]);

  const machine = graph.elements[0];
  machine.attributes.push({ id: "parts", name: "parts mass", type: "related", formula: "" });
  const knowledge = { relations, parentMap, typeId: "mm:1:Machine" };
  const context = relatedFormulaContext(graph, "E1", machine.attributes, "parts", [], knowledge);
  const stored = storeRelatedFormula('sum([mass] of "consists of")', context);
  assert.equal(stored, 'sum([attr:mass] of "rel:consists")');
  assert.deepEqual(unlinkedRelatedReferences(stored, context), []);
  machine.attributes[1].formula = stored;
  assert.equal(new RelatedCalculator(linked).value("E1", "parts"), 4.5);

  // Renamed in the metamodel: the formula shows the new name, and the relationships drawn
  // before (still labelled "consists of") keep counting.
  const renamed = relations.map((relation) => (relation.id.endsWith("consists") ? { ...relation, label: "contains" } : relation));
  const renamedContext = relatedFormulaContext(graph, "E1", machine.attributes, "parts", [], { ...knowledge, relations: renamed });
  assert.equal(displayRelatedFormula(stored, renamedContext), 'sum([mass] of "contains")');
  // Recorded relationships keep counting. One that never recorded its metamodel relationship can no
  // longer be worked out from its old label: that is why the server records it once, at start.
  assert.equal(new RelatedCalculator(linkRelationships(graph, renamed, parentMap)).value("E1", "parts"), 1.5);
  assert.equal(new RelatedCalculator(linkRelationships(linked, renamed, parentMap)).value("E1", "parts"), 4.5);

  // Without a metamodel there is nothing to link: by name, as before, and nothing to point out.
  const unlinkedGraph: RelatedGraph = {
    ...graph,
    relationships: graph.relationships.map(({ relationId: _relationId, ...relationship }) => relationship),
  };
  const plain = relatedFormulaContext(unlinkedGraph, "E1", machine.attributes, "parts");
  assert.equal(storeRelatedFormula('count(of "consists of")', plain), 'count(of "consists of")');
  assert.deepEqual(unlinkedRelatedReferences('count(of "consists of")', plain), []);
  // A name no relationship of the metamodel has stays by name, and is pointed out.
  assert.equal(storeRelatedFormula('count(of "feeds")', context), 'count(of "feeds")');
  assert.deepEqual(unlinkedRelatedReferences('count(of "feeds")', context), ['"feeds"']);
});

test("a loop weighted by shares below 1 settles on its value; one that is not stays reported (#63)", () => {
  // Arrive → Treat → Review; from Review 5 % go back to Treat, 95 % on to Discharge.
  const share = (value: string) => [number("share", value)];
  const total = related("total", '[time] + sum([share] * [total] of "next")');
  const graph = (back: string, on: string): RelatedGraph => ({
    elements: [
      element("Arrive", "Step", [number("time", "1"), total, derived("hours", "[total] / 60")]),
      element("Treat", "Step", [number("time", "2"), total]),
      element("Review", "Step", [number("time", "3"), total]),
      element("Discharge", "Step", [number("time", "4"), total]),
    ],
    relationships: [
      { source: "Arrive", target: "Treat", name: "next", attributes: share("1") },
      { source: "Treat", target: "Review", name: "next", attributes: share("1") },
      { source: "Review", target: "Treat", name: "next", attributes: share(back) },
      { source: "Review", target: "Discharge", name: "next", attributes: share(on) },
    ],
  });
  const calculator = new RelatedCalculator(graph("0.05", "0.95"));
  // Treat = 2 + Review, Review = 3 + 0.05 Treat + 0.95 × 4: Treat = 8.8 / 0.95.
  const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} ≠ ${expected}`);
  close(calculator.value("Treat", "total"), 8.8 / 0.95);
  close(calculator.value("Review", "total"), 6.8 + 0.05 * (8.8 / 0.95));
  close(calculator.value("Arrive", "total"), 1 + 8.8 / 0.95);
  close(calculator.value("Arrive", "hours"), (1 + 8.8 / 0.95) / 60);
  assert.equal(calculator.calculatedValues("Arrive").get("total"), "10.263158");
  assert.deepEqual(calculator.formulaLoopProblems(["Arrive", "Treat", "Review", "Discharge"]), []);
  // Asked for in another order, the same values.
  const fromReview = new RelatedCalculator(graph("0.05", "0.95"));
  close(fromReview.value("Review", "total"), 6.8 + 0.05 * (8.8 / 0.95));
  close(fromReview.value("Treat", "total"), 8.8 / 0.95);

  // Everything goes round again (a share of 1 back): no value, and Validate says why.
  const endless = new RelatedCalculator(graph("1", "0"));
  assert.throws(() => endless.value("Arrive", "total"), /does not settle/);
  assert.deepEqual(
    endless.formulaLoopProblems(["Arrive", "Treat", "Review"]).map((problem) => [problem.elementId, problem.attributeId, problem.inLoop]),
    [["Arrive", "total", false], ["Arrive", "hours", false], ["Treat", "total", true], ["Review", "total", true]],
  );
  // An input of the loop with no value yet: not calculated yet, not a loop problem.
  const waiting = graph("0.05", "0.95");
  waiting.elements[2].attributes[0] = number("time", "");
  assert.throws(() => new RelatedCalculator(waiting).value("Arrive", "total"), isFormulaPending);
});

test("a loop that settles slowly (a recycle with a small purge) still gets its value (#436)", () => {
  // Mix → React → Split; the splitter sends nearly everything back to Mix and purges the rest.
  const flow = related("flow", '[feed] + sum([share] * [flow] of "from")');
  const graph = (back: string, purge: string): RelatedGraph => ({
    elements: [
      element("Mix", "Unit", [number("feed", "10"), flow]),
      element("React", "Unit", [number("feed", "0"), flow]),
      element("Split", "Unit", [number("feed", "0"), flow]),
      element("Purge", "Unit", [number("feed", "0"), flow, derived("tonnes per day", "[flow] * 24")]),
    ],
    relationships: [
      { source: "React", target: "Mix", name: "from", attributes: [number("share", "1")] },
      { source: "Split", target: "React", name: "from", attributes: [number("share", "1")] },
      { source: "Mix", target: "Split", name: "from", attributes: [number("share", back)] },
      { source: "Purge", target: "Split", name: "from", attributes: [number("share", purge)] },
    ],
  });
  const close = (actual: number, expected: number) =>
    assert.ok(Math.abs(actual - expected) <= 1e-7 * Math.abs(expected), `${actual} ≠ ${expected}`);
  // What goes round is 10 / purge; what leaves by the purge is the feed. Plain
  // repetition would need about 4,000 rounds at 0.5 % and 200,000 at 0.01 %.
  for (const purge of [0.019, 0.008, 0.005, 0.0001]) {
    const calculator = new RelatedCalculator(graph(String(1 - purge), String(purge)));
    close(calculator.value("Mix", "flow"), 10 / purge);
    close(calculator.value("Split", "flow"), 10 / purge);
    close(calculator.value("Purge", "flow"), 10);
    close(calculator.value("Purge", "tonnes per day"), 240);
    assert.deepEqual(calculator.formulaLoopProblems(["Mix", "React", "Split", "Purge"]), []);
  }
  // Nothing purged: it grows for ever and stays reported, as before.
  const closed = new RelatedCalculator(graph("1", "0"));
  assert.throws(() => closed.value("Mix", "flow"), /does not settle on a value/);
  // More than everything goes round: no jump to a value that does not hold.
  const growing = new RelatedCalculator(graph("1.01", "0"));
  assert.throws(() => growing.value("Mix", "flow"), /does not settle on a value/);
  // A loop that closes in ever more slowly (its gain is 1 right at its value)
  // has no value after the rounds, and is said to be still settling, not to grow.
  const crawling: RelatedGraph = {
    elements: [
      element("A", "Unit", [related("x", 'sum([x] + 0.5 * (1 - [x]) * (1 - [x]) * (1 - [x]) of "from")')]),
      element("B", "Unit", [related("x", 'sum([x] of "from")')]),
    ],
    relationships: [link("A", "B", "from"), link("B", "A", "from")],
  };
  assert.throws(
    () => new RelatedCalculator(crawling).value("A", "x"),
    /This loop is still settling: after 1,000 rounds its values still change by [\d.]+ % of their size per round\. Weight what goes round further below 1/,
  );
});

test("a date reads as days in a formula, so two dates give a duration (#50)", async () => {
  const { ruleHolds } = await import("./rule-evaluation");
  const { parseRuleCondition } = await import("./rule-text");
  const date = (name: string, value: string): GraphAttribute => ({ id: name, name, type: "date", value });
  const graph: RelatedGraph = {
    elements: [
      element("Project", "Project", [
        related("span", 'max([end] of "has") - min([start] of "has")'),
      ]),
      element("Build", "Phase", [date("start", "2022-01-01"), date("end", "2022-03-01"), derived("days", "[end] - [start]")]),
      element("Commission", "Phase", [date("start", "2022-03-01T12:00"), date("end", "2023-01-01"), derived("days", "[end] - [start]")]),
    ],
    relationships: [link("Project", "Build", "has"), link("Project", "Commission", "has")],
  };
  const calculator = new RelatedCalculator(graph);
  assert.equal(calculator.value("Build", "days"), 59);
  assert.equal(calculator.value("Commission", "days"), 305.5);
  assert.equal(calculator.value("Project", "span"), 365);
  assert.equal(ruleHolds(parseRuleCondition("[end] - [start] > 60"), graph.elements[2], calculator), true);
  assert.equal(ruleHolds(parseRuleCondition("[days] > 60"), graph.elements[1], calculator), false);
  // A date that is not one is not a number either.
  graph.elements[1].attributes[0].value = "2022-02-30";
  assert.throws(() => new RelatedCalculator(graph).value("Build", "days"), /"start" of Build holds "2022-02-30", which is not a date/);
});

test("a text in a number attribute is reported, and rules do not read the empty values as 0 (#133)", async () => {
  const { ruleHolds } = await import("./rule-evaluation");
  const { parseRuleCondition } = await import("./rule-text");
  // A pack of cells; one cell's capacity was entered with its unit.
  const pack = (capacity: string): RelatedGraph => ({
    elements: [
      element("Pack", "Pack", [
        number("mass", "2"),
        number("target", "300"),
        related("energy", 'sum([energy] of "contains")'),
        derived("specific energy", "[energy] / [mass]"),
      ]),
      element("Cell", "Cell", [number("capacity", capacity), number("voltage", "4"), derived("energy", "[capacity] * [voltage]")]),
    ],
    relationships: [link("Pack", "Cell", "contains")],
  });
  const good = new RelatedCalculator(pack("80"));
  assert.equal(good.value("Pack", "specific energy"), 160);
  assert.deepEqual(good.formulaLoopProblems(["Pack", "Cell"]), []);

  const graph = pack("78 Ah");
  const calculator = new RelatedCalculator(graph);
  assert.throws(() => calculator.value("Pack", "energy"), /"capacity" of Cell holds "78 Ah", which is not a number/);
  // Validate names the text and every value it leaves empty.
  assert.deepEqual(
    calculator.formulaLoopProblems(["Pack", "Cell"]).map((problem) => [problem.elementId, problem.attributeId]),
    [
      ["Pack", "energy"],
      ["Pack", "specific energy"],
      ["Cell", "capacity"],
      ["Cell", "energy"],
    ],
  );
  assert.match(
    formulaLoopIssues(calculator, ["Cell"])[0].message,
    /^"capacity" holds "78 Ah", which is not a number: formulas and rules cannot use it/,
  );
  // Validate: the text, then one line for the values it leaves empty (#132).
  const grouped = formulaLoopIssues(calculator, ["Pack", "Cell"]);
  assert.deepEqual(grouped.map((issue) => issue.id), ["Cell", "Pack"]);
  assert.equal(
    grouped[1].message,
    '3 values cannot be calculated: "capacity" of Cell holds "78 Ah", which is not a number. They are "energy" of Pack, "specific energy" of Pack, "energy" of Cell.',
  );
  // A rule against a constant no longer fires on the empty value (it used to read it as 0),
  // nor does one against a calculation; only "is not set" holds.
  const holds = (text: string) => ruleHolds(parseRuleCondition(text), graph.elements[0], calculator);
  assert.equal(holds("[specific energy] < 160"), false);
  assert.equal(holds("[specific energy] < [target]"), false);
  assert.equal(holds("[target] > [specific energy]"), false);
  assert.equal(holds("[specific energy] is not set"), true);
  assert.equal(holds("[specific energy] is set"), false);
  // In an "any of" over related elements too.
  assert.equal(holds('any of "contains" has [energy] < 100'), false);
});

test("a loop that an empty value keeps from being calculated is reported, with what it waits for (#63)", () => {
  // Travel time to a hub round a ring: a station takes the shortest of its segments, a segment
  // its run time plus the next station's. A dead-end segment leads to a station with no segment.
  const station = related("minutes", 'min([minutes] of incoming "starts at")');
  const segment = related("minutes", '[run] + max([minutes] of "ends at")');
  const ring = ["A", "B", "C"];
  const graph = (deadEnd: boolean): RelatedGraph => ({
    elements: [
      ...ring.map((id) => element(id, "Station", [station])),
      ...ring.map((id) => element(`${id}-seg`, "Segment", [number("run", "2"), segment])),
      ...(deadEnd ? [element("Dead end", "Station", [station]), element("A-dead", "Segment", [number("run", "1"), segment])] : []),
    ],
    relationships: [
      ...ring.flatMap((id, index) => [
        { source: `${id}-seg`, target: id, name: "starts at" },
        { source: `${id}-seg`, target: ring[(index + 1) % ring.length], name: "ends at" },
      ]),
      ...(deadEnd
        ? [
            // Met first, so that the calculation stops at the dead end before it meets the loop.
            { source: "A-dead", target: "A", name: "starts at" },
            { source: "A-dead", target: "Dead end", name: "ends at" },
          ]
        : []),
    ],
  });
  const ids = (g: RelatedGraph) => g.elements.map((e) => e.id);

  // The ring alone: the loop does not settle, and is named.
  const alone = graph(false);
  const aloneIssues = formulaLoopIssues(new RelatedCalculator(alone), ids(alone));
  assert.equal(aloneIssues.length, 1);
  assert.match(aloneIssues[0].message, /^6 values cannot be calculated\. Circular formula:/);

  // With the dead end, every value is not calculated yet, and Validate still says why.
  const dead = graph(true);
  const calculator = new RelatedCalculator(dead);
  assert.throws(() => calculator.value("A", "minutes"), isFormulaPending);
  const problems = calculator.formulaLoopProblems(ids(dead));
  assert.deepEqual(
    problems.map((problem) => problem.elementId).sort(),
    ["A", "A-seg", "B", "B-seg", "C", "C-seg"],
  );
  const issues = formulaLoopIssues(new RelatedCalculator(dead), ids(dead));
  assert.equal(issues.length, 1);
  assert.match(
    issues[0].message,
    /^6 values cannot be calculated: they are in a loop of formulas that waits for "minutes" of Dead end \(no related elements to take it from\)\. Give it a value, or change the formulas, to calculate the loop\. Loop: "minutes" of /,
  );
  assert.deepEqual([...(issues[0].relatedNodeIds ?? [])].sort(), ["A", "A-seg", "B", "B-seg", "C", "C-seg"]);

  // A value waiting for an input outside any loop is not a loop problem: it names the input (#214).
  const chain: RelatedGraph = {
    elements: [element("X", "Step", [number("time", ""), derived("double", "[time] * 2")])],
    relationships: [],
  };
  const waits = new RelatedCalculator(chain).formulaLoopProblems(["X"]);
  assert.equal(waits.length, 1);
  assert.equal(waits[0].waitingLoop, undefined);
  assert.deepEqual(waits[0].waitsForInput, { elementId: "X", attributeId: "time", attributeName: "time", label: '"time" of X' });
});

test("a roll-up left empty by a part without a value says which, and Validate lists it as a hint (#214)", () => {
  const totalMass = related("total mass", '[mass] + sum([total mass] of "consists of")');
  const part = (id: string, mass: string) => element(id, "Component", [number("mass", mass), totalMass]);
  const graph: RelatedGraph = {
    elements: [part("Stack", "0"), part("Stage", "10"), part("Engine", "5"), part("Instrument unit", "")],
    relationships: [link("Stack", "Stage"), link("Stage", "Engine"), link("Stack", "Instrument unit")],
  };
  const calculator = new RelatedCalculator(graph);
  // Empty is not 0: the stack has no total mass, and says what it waits for.
  const stack = calculator.explain("Stack", "total mass");
  assert.equal(stack.value, null);
  const reason = '"total mass" of Instrument unit cannot be calculated: "mass" of Instrument unit has no value yet.';
  assert.deepEqual(stack.problem, { message: reason, pending: true, inputs: false });
  assert.equal(calculator.pendingReason("Stack", "total mass"), reason);
  assert.equal(calculator.pendingReason("Stage", "total mass"), null, "the stage has its value");
  assert.equal(calculator.value("Stage", "total mass"), 15);

  const issues = formulaLoopIssues(calculator, graph.elements.map((candidate) => candidate.id));
  assert.equal(issues.length, 1, "one hint for the one empty input");
  assert.equal(issues[0].severity, "hint");
  assert.equal(issues[0].id, "Instrument unit");
  assert.match(issues[0].message, /^2 values are not calculated yet: they wait for "mass" of Instrument unit, which has no value\./);
  assert.match(issues[0].message, /They are "total mass" of Stack, "total mass" of Instrument unit\./);
  assert.match(issues[0].message, /not taken as 0/);
  assert.deepEqual([...(issues[0].relatedNodeIds ?? [])].sort(), ["Instrument unit", "Stack"]);

  // Given a value (0 too), nothing waits.
  const filled: RelatedGraph = { ...graph, elements: [...graph.elements.slice(0, 3), part("Instrument unit", "0")] };
  const complete = new RelatedCalculator(filled);
  assert.equal(complete.value("Stack", "total mass"), 15);
  assert.deepEqual(formulaLoopIssues(complete, filled.elements.map((candidate) => candidate.id)), []);

  // Left out with "where … is set", the roll-up is calculated and no hint is given.
  const skipping = related("total mass", '[mass] + sum([total mass] of "consists of" where [mass] is set)');
  const lenient: RelatedGraph = {
    ...graph,
    elements: [
      element("Stack", "Component", [number("mass", "0"), skipping]),
      element("Instrument unit", "Component", [number("mass", "")]),
    ],
    relationships: [link("Stack", "Instrument unit")],
  };
  assert.equal(new RelatedCalculator(lenient).value("Stack", "total mass"), 0);
});

test("one hint per empty input that empties values of other elements; an element's own formulas are left to its panel (#214)", () => {
  const graph: RelatedGraph = {
    elements: [
      element("A", "Step", [number("time", ""), number("cost", ""), derived("double", "[time] * 2"), derived("price", "[cost] + 1")]),
      element("Total", "Step", [related("time", 'sum([time] of "consists of")'), related("cost", 'sum([cost] of "consists of")')]),
      element("Lone", "Step", [number("time", ""), derived("double", "[time] * 2")]),
    ],
    relationships: [link("Total", "A")],
  };
  const issues = formulaLoopIssues(new RelatedCalculator(graph), ["A", "Total", "Lone"]);
  assert.deepEqual(
    issues.map((issue) => [issue.severity, issue.id, issue.message.split(":")[0]]),
    [
      ["hint", "A", '2 values are not calculated yet'],
      ["hint", "A", '2 values are not calculated yet'],
    ],
  );
  assert.match(issues[0].message, /wait for "time" of A/);
  assert.match(issues[1].message, /wait for "cost" of A/);
});

test("if(…) picks a value by a condition on the element, and count([…]) counts chosen options (#148)", async () => {
  const { readFormula: parseFormula, printExpression: printFormula } = await import("./expression");
  const list = (name: string, value: string): GraphAttribute => ({ id: name, name, type: "list", value });
  const multi = (name: string, value: string): GraphAttribute => ({ id: name, name, type: "multiselect", value });
  const line = (id: string, shape: string, zones: string) =>
    element(id, "Line", [
      list("shape", shape),
      multi("zones", zones),
      number("one way", "24"),
      number("turnaround", ""),
      derived("passes", 'if([shape] = "ring", 1, 2)'),
      derived("cycle", 'if([shape] = "ring", [one way], 2 * [one way] + [turnaround])'),
      derived("zone count", "count([zones])"),
    ]);
  const graph: RelatedGraph = {
    elements: [line("M3", "ring", '["1","2"]'), line("M4", "out and back", ""), element("Station", "Station", [number("x", "1")])],
    relationships: [
      { source: "Station", target: "M3", name: "on" },
      { source: "Station", target: "M4", name: "on" },
    ],
  };
  graph.elements[2].attributes.push(related("ring lines", 'sum(if([shape] = "ring", 1, 0) of "on")'));
  const calculator = new RelatedCalculator(graph);
  assert.equal(calculator.value("M3", "passes"), 1);
  assert.equal(calculator.value("M4", "passes"), 2);
  // The branch not taken is not calculated: no turnaround is entered, and M3 still has a cycle.
  assert.equal(calculator.value("M3", "cycle"), 24);
  assert.throws(() => calculator.value("M4", "cycle"), isFormulaPending);
  assert.equal(calculator.value("M3", "zone count"), 2);
  assert.equal(calculator.value("M4", "zone count"), 0);
  // Inside an aggregate the condition is about each related element.
  assert.equal(calculator.value("Station", "ring lines"), 1);

  // Compared as where compares: an empty list value is not "ring"; an empty number compared by size is not calculated yet.
  const empty = new RelatedCalculator({ elements: [line("M5", "", "")], relationships: [] });
  assert.equal(empty.value("M5", "passes"), 2);
  const bySize = new RelatedCalculator({ elements: [element("E", "T", [number("n", ""), derived("c", "if([n] > 2, 1, 0)")])], relationships: [] });
  assert.throws(() => bySize.value("E", "c"), isFormulaPending);
  // A text in a number attribute does not take the else branch: if() is not calculated, and Validate says why (#133).
  const heatPump = (temperature: string) =>
    new RelatedCalculator({
      elements: [
        element("Nov", "Month", [
          number("fjord temperature", temperature),
          number("min source", "2"),
          derived("mode", 'if([fjord temperature] >= own [min source], "full power", "reduced")'),
          derived("power", "if([fjord temperature] = 8, 60, 30)"),
          derived("own side", 'if([min source] <= own [fjord temperature], "full power", "reduced")'),
        ]),
      ],
      relationships: [],
    });
  assert.equal(heatPump("8").value("Nov", "mode"), "full power");
  assert.equal(heatPump("1").value("Nov", "mode"), "reduced");
  const text = heatPump("8 °C");
  for (const name of ["mode", "power", "own side"]) {
    assert.throws(() => text.value("Nov", name), /"fjord temperature" of Nov holds "8 °C", which is not a number/);
  }
  assert.deepEqual(
    text.formulaLoopProblems(["Nov"]).map((problem) => problem.attributeId),
    ["fjord temperature", "mode", "power", "own side"],
  );
  // "is set" still only asks whether there is a value.
  const isSet = new RelatedCalculator({
    elements: [element("E", "T", [number("n", "8 °C"), derived("c", "if([n] is set, 1, 0)")])],
    relationships: [],
  });
  assert.equal(isSet.value("E", "c"), 1);
  // count([…]) is for multiselect attributes.
  const wrong = new RelatedCalculator({ elements: [element("E", "T", [number("n", "2"), derived("c", "count([n])")])], relationships: [] });
  assert.throws(() => wrong.value("E", "c"), /counts the options chosen in a multiselect attribute/);

  assert.equal(printFormula(parseFormula('if([shape] = "ring" and [n] > 2, 1, 2 * [x])')), 'if([shape] = "ring" and [n] > 2, 1, 2 * [x])');
  assert.equal(printFormula(parseFormula("count([zones]) + 1")), "count([zones]) + 1");
  // ^ prints back as it reads (#164).
  for (const text of ["2 ^ 3 ^ 2", "(2 ^ 3) ^ 2", "-2 ^ 2", "(-2) ^ 2", "2 ^ -1", "(1 + [x]) ^ 2 * 3", "-[x] ^ 0.5 / ln([x])"]) {
    assert.equal(printFormula(parseFormula(text)), text);
  }
  assert.throws(() => parseFormula('if([shape] = "ring", 1)'), /if takes a condition and two values/);
  assert.throws(() => parseFormula('[shape] = "ring"'), /in if\(…\)/);
});

test("Validate names formulas that can never give a value (#162)", () => {
  const holders = [
    element("Mash-in", "Step", [
      number("kind", "1"),
      related("volume", 'sum([grist mass] of incoming "includes step" of "has batch")'),
      derived("double", "[kind] * 2"),
      derived("missing", "[nothing] * 2"),
      derived("empty", ""),
    ]),
    element("Boil", "Step", [
      number("kind", "2"),
      related("volume", 'sum([grist mass] of incoming "includes step" of "has batch")'),
    ]),
  ];
  const issues = invalidFormulaIssues(holders);
  assert.deepEqual(
    issues.map((issue) => [issue.id, issue.relatedNodeIds]),
    [
      ["Mash-in", ["Mash-in", "Boil"]],
      ["Mash-in", undefined],
    ],
  );
  assert.match(issues[0].message, /^"volume" of 2 elements \(Mash-in, Boil\) has an invalid formula and stays empty, with every value and rule that reads it: .+\. Formula: sum\(/);
  assert.match(issues[1].message, /^"missing" of Mash-in has an invalid formula .*Unknown attribute "nothing"/);
  // A formula that reads is not reported, with own on either side of a comparison.
  for (const where of ["[kind] = own [kind]", 'own [kind] = "lautering"']) {
    assert.deepEqual(
      invalidFormulaIssues([element("Lautering", "Step", [number("kind", "1"), related("v", `sum([m] of incoming "includes step" where ${where})`)])]),
      [],
    );
  }
});

test("a formula can give a date: shown and stored as one, compared as one in rules (#165)", async () => {
  const { ruleHolds } = await import("./rule-evaluation");
  const { parseRuleCondition } = await import("./rule-text");
  const { formatFormulaValue, FormulaDate } = await import("./formula");
  const date = (name: string, value: string): GraphAttribute => ({ id: name, name, type: "date", value });
  const batch = (id: string, brewed: string, hours: string) =>
    element(id, "Batch", [
      date("brew date", brewed),
      number("lead time", hours),
      derived("ready date", "[brew date] + [lead time] / 24"),
      derived("days to ready", "[ready date] - [brew date]"),
      derived("ready day", "floor([ready date])"),
    ]);
  const graph: RelatedGraph = {
    elements: [
      batch("B1", "2027-01-01", "60"),
      batch("B2", "2027-02-20", "480"),
      element("Plan", "Plan", [related("last ready", 'max([ready date] of "brews")'), related("first brew", 'min([brew date] of "brews")')]),
    ],
    relationships: [link("Plan", "B1", "brews"), link("Plan", "B2", "brews")],
  };
  const calculator = new RelatedCalculator(graph);
  const ready = calculator.value("B1", "ready date");
  assert.ok(ready instanceof FormulaDate);
  assert.equal(formatFormulaValue(ready), "2027-01-03T12:00", "a date, not 20821.5");
  assert.equal(calculator.value("B1", "days to ready"), 2.5, "the difference of two dates is days");
  assert.equal(calculator.calculatedValues("B1").get("ready day"), "2027-01-03");
  assert.equal(calculator.calculatedValues("B2").get("ready date"), "2027-03-12");
  assert.equal(calculator.calculatedValues("Plan").get("last ready"), "2027-03-12", "max of dates is a date");
  assert.equal(calculator.calculatedValues("Plan").get("first brew"), "2027-01-01");
  // The rule from the brewery run used to be always false.
  const before = parseRuleCondition('[ready date] < "2027-03-01"');
  assert.equal(ruleHolds(before, calculator.element("B1")!, calculator), true);
  assert.equal(ruleHolds(before, calculator.element("B2")!, calculator), false);
  assert.equal(ruleHolds(parseRuleCondition('[ready date] + 30 > "2027-04-01"'), calculator.element("B2")!, calculator), true);
});

test("a formula can give a text: if(…) picks a class by a calculated value (#168)", () => {
  const HARDNESS = 'if([hardness] < 8.4, "soft", if([hardness] <= 14, "medium", "hard"))';
  const zone = (id: string, hardness: string) => element(id, "Zone", [number("hardness", hardness), derived("range", HARDNESS)]);
  const graph: RelatedGraph = {
    elements: [
      zone("Z1", "6"),
      zone("Z2", "11.2"),
      zone("Z3", "16"),
      element("Net", "Net", [related("hard zones", 'count(of "supplies" where [range] = "hard")')]),
    ],
    relationships: ["Z1", "Z2", "Z3"].map((id) => link("Net", id, "supplies")),
  };
  const calculator = new RelatedCalculator(graph);
  assert.deepEqual(["Z1", "Z2", "Z3"].map((id) => calculator.value(id, "range")), ["soft", "medium", "hard"]);
  assert.equal(calculator.calculatedValues("Z2").get("range"), "medium");
  assert.equal(calculator.value("Net", "hard zones"), 1, "a where compares the text");
  // A text cannot be calculated with: shown when the formula is written.
  for (const formula of ['"soft" + 1', 'if([hardness] < 8, "soft", 2) * 3', 'sum([range] of "supplies") + "x"']) {
    assert.throws(() => calc(graph, "Net", formula), /cannot be calculated with/, formula);
  }
  // ifempty can give a text too.
  const fresh = { ...graph, elements: graph.elements.map((candidate) => (candidate.id === "Net" ? element("Net", "Net") : candidate)) };
  assert.equal(calc(fresh, "Net", 'ifempty(max([hardness] of "supplies" where [range] = "none"), "no such zone")'), "no such zone");
});

test("ifempty gives a default where a value is not calculated yet, so a chain's first step starts at 0 (#163)", () => {
  const START = 'ifempty(max([end] of incoming "followed by"), 0)';
  const step = (id: string, duration: string) =>
    element(id, "Step", [related("start", START), number("duration", duration), derived("end", "[start] + [duration]")]);
  const graph: RelatedGraph = {
    elements: [step("Mash", "2"), step("Boil", "1.5"), step("Ferment", "240")],
    relationships: [link("Mash", "Boil", "followed by"), link("Boil", "Ferment", "followed by")],
  };
  const calculator = new RelatedCalculator(graph);
  assert.equal(calculator.value("Mash", "start"), 0, "no step before it");
  assert.equal(calculator.value("Boil", "start"), 2);
  assert.equal(calculator.value("Ferment", "end"), 243.5);
  // Without ifempty the whole chain stays empty.
  assert.throws(() => calc(machine(), "Tank", 'max([mass] of "consists of")'), isFormulaPending);
  assert.equal(calc(machine(), "Tank", 'ifempty(max([mass] of "consists of"), -1)'), -1);
  const tank = machine();
  tank.elements.find((candidate) => candidate.id === "Tank")!.attributes.push(number("level", ""));
  assert.equal(calc(tank, "Tank", "ifempty([level], 5) * 2"), 10, "an input without a value");
  assert.equal(calc(machine(), "Tank", "ifempty([volume] / 0, 1)"), 1, "a division by zero");
  assert.equal(calc(machine(), "Tank", "ifempty([volume], 5)"), 1.8, "a value is kept");
  // A mistake is not hidden behind the default.
  assert.throws(() => calc(machine(), "Tank", "ifempty([weight], 0)"), (error) => !isFormulaPending(error));
});

test("Validate reports an aggregate over a misspelt relationship or attribute, which adds up nothing (#179)", () => {
  const graph = machine();
  const phone = (formulas: Record<string, string>) => ({
    ...graph,
    elements: [...graph.elements, element("Phone", "Phone", Object.entries(formulas).map(([name, formula]) => related(name, formula)))],
    relationships: [...graph.relationships, link("Phone", "Boiler"), link("Phone", "Heater")],
  });
  const issuesOf = (formulas: Record<string, string>, known = {}) => {
    const model = phone(formulas);
    return unmatchedAggregateIssues(model, new RelatedCalculator(model), ["Phone"], known);
  };
  // The roll-up of the machine itself is fine, also on leaves that relate to nothing.
  assert.deepEqual(unmatchedAggregateIssues(graph, new RelatedCalculator(graph), graph.elements.map((e) => e.id)), []);

  const typo = issuesOf({ total: 'sum([mas] of "consists of")', parts: 'count(of "consist of")' });
  assert.deepEqual(
    typo.map((issue) => issue.message),
    [
      '"total" of Phone adds up nothing: none of the 2 elements related by "consists of" has an attribute "mas". Is a name misspelt? Formula: sum([mas] of "consists of")',
      '"parts" of Phone adds up nothing: no relationship is named "consist of". Is a name misspelt? Formula: count(of "consist of")',
    ],
  );
  // Two attributes in one aggregate: only the misspelt one is named.
  assert.match(issuesOf({ total: 'sum([mass] * [quantiy] of "consists of")' })[0].message, /attribute "quantiy"/);
  assert.equal(issuesOf({ total: 'sum([mass] * [quantity] of "consists of")' }, {}).length, 1);
  // Right names, a `where` on an attribute some element has, and a relationship only the metamodel knows: nothing.
  assert.deepEqual(
    issuesOf(
      {
        total: 'sum([mass] of "consists of" where [status] = "released")',
        flows: 'sum([volume] of incoming "feeds")',
        later: 'count(of "is tested by")',
      },
      { relationNames: ["is tested by"] },
    ),
    [],
  );
  // A `where` on an attribute nothing has is reported; one only a type defines is not.
  assert.match(issuesOf({ released: 'count(of "consists of" where [stauts] = "released")' })[0].message, /no element has an attribute "stauts"/);
  assert.deepEqual(issuesOf({ released: 'count(of "consists of" where [grade] = "A")' }, { attributeNames: ["Grade"] }), []);
  // Many elements with the same formula give one issue naming them.
  const many = phone({});
  many.elements = many.elements.map((e) => (e.id === "Boiler" || e.id === "Heater" ? { ...e, attributes: [...e.attributes, related("n", 'count(of "conatins")')] } : e));
  const grouped = unmatchedAggregateIssues(many, new RelatedCalculator(many), ["Boiler", "Heater"]);
  assert.equal(grouped.length, 1);
  assert.deepEqual(grouped[0].relatedNodeIds, ["Boiler", "Heater"]);
  assert.match(grouped[0].message, /^"n" of 2 elements \(Boiler, Heater\) adds up nothing: no relationship is named "conatins"/);
});

test("an aggregate reaching one element without the attribute says so in the singular (#179)", () => {
  const graph = machine();
  const issues = unmatchedAggregateIssues(graph, new RelatedCalculator(graph), ["Tank"], {});
  assert.deepEqual(issues, []);
  const model: RelatedGraph = { ...graph, elements: graph.elements.map((e) => (e.id === "Tank" ? { ...e, attributes: [...e.attributes, related("fed mass", 'sum([weight] of "feeds")')] } : e)) };
  assert.match(
    unmatchedAggregateIssues(model, new RelatedCalculator(model), ["Tank"])[0].message,
    /^"fed mass" of Tank adds up nothing: the element related by "feeds" has no attribute "weight"\./,
  );
});

test("Validate reports an aggregate that leaves out related elements lacking the attribute (#447)", () => {
  // A cuvée blends wine lots of two subtypes; only the vins clairs have a grape cost.
  const graph: RelatedGraph = {
    elements: [
      element("Cuvee", "Cuvée", [related("cost", 'sum([grape cost] of "blends")')]),
      element("A", "Vin clair", [number("grape cost", "100"), number("volume", "10")]),
      element("B", "Vin clair", [number("grape cost", "50"), number("volume", "10")]),
      element("R1", "Reserve wine", [number("volume", "5")]),
      element("R2", "Reserve wine", [number("volume", "5")]),
    ],
    relationships: ["A", "B", "R1", "R2"].map((target) => link("Cuvee", target, "blends")),
  };
  const issuesFor = (formula: string) => {
    const model: RelatedGraph = {
      ...graph,
      elements: graph.elements.map((e) => (e.id === "Cuvee" ? { ...e, attributes: [related("cost", formula)] } : e)),
    };
    return unmatchedAggregateIssues(model, new RelatedCalculator(model), ["Cuvee"]).map((issue) => issue.message);
  };
  assert.deepEqual(issuesFor('sum([grape cost] of "blends")'), [
    '"cost" of Cuvee leaves elements out: 2 of the 4 elements related by "blends" have no attribute "grape cost" (R1, R2), so they do not take part. ' +
      'Give them the attribute, or leave them out on purpose with a where (where type = "…" or where [x] is set). Formula: sum([grape cost] of "blends")',
  ]);
  // Left out on purpose: nothing to report.
  assert.deepEqual(issuesFor('sum([grape cost] of "blends" where type = "Vin clair")'), []);
  assert.deepEqual(issuesFor('sum([grape cost] of "blends" where [grape cost] is set)'), []);
  // All have it, or a count: nothing to report.
  assert.deepEqual(issuesFor('sum([volume] of "blends")'), []);
  assert.deepEqual(issuesFor('count(of "blends")'), []);
  // None has it: the misspelling message, not this one.
  assert.match(issuesFor('sum([grape kost] of "blends")')[0], /adds up nothing/);
});

test("one formula of several elements is one line, whichever related elements each leaves out (#447)", () => {
  const points = () => related("points", 'sum([home points] of incoming "home team")');
  const graph: RelatedGraph = {
    elements: [
      element("Austria", "Team", [points()]),
      element("Spain", "Team", [points()]),
      element("G1", "Group match", [number("home points", "3")]),
      element("G2", "Group match", [number("home points", "1")]),
      element("K1", "Knockout match"),
      element("K2", "Knockout match"),
    ],
    relationships: [link("G1", "Austria", "home team"), link("K1", "Austria", "home team"), link("G2", "Spain", "home team"), link("K2", "Spain", "home team")],
  };
  const issues = unmatchedAggregateIssues(graph, new RelatedCalculator(graph), ["Austria", "Spain"]);
  assert.equal(issues.length, 1);
  assert.match(issues[0].message, /^"points" of 2 elements \(Austria, Spain\) leaves elements out: some of the elements related by "home team" have no attribute "home points" \(K1, K2\)/);
  assert.deepEqual(issues[0].relatedNodeIds, ["Austria", "Spain"]);
});

test("a related element lacks only what is read of it: not own, a relationship's or an element's fields (#447)", () => {
  const issuesFor = (formula: string, onSecond: GraphAttribute[] = [number("share", "2")]) => {
    const graph: RelatedGraph = {
      elements: [
        element("Mix", "Mix", [number("scale", "3"), related("total", formula)]),
        element("A", "Part", [number("mass", "1"), number("scale", "1")]),
        element("B", "Part", [number("mass", "2")]),
      ],
      relationships: [
        { ...link("Mix", "A", "takes"), id: "ra", attributes: [number("share", "1")] },
        { ...link("Mix", "B", "takes"), id: "rb", attributes: onSecond },
      ],
    };
    return unmatchedAggregateIssues(graph, new RelatedCalculator(graph), ["Mix"]).map((issue) => issue.message);
  };
  // B has no scale, but own [scale] is the mix's.
  assert.deepEqual(issuesFor('sum([mass] * own [scale] of "takes")'), []);
  assert.deepEqual(issuesFor('sum([mass] * [share] of "takes")'), []);
  assert.deepEqual(issuesFor('sum([mass] * link [share] of "takes")'), []);
  assert.deepEqual(issuesFor('list([name] of "takes")'), []);
  assert.match(issuesFor('sum([mass] * [scale] of "takes")')[0], /1 of the 2 elements related by "takes" has no attribute "scale" \(B\)/);
  assert.match(issuesFor('sum([mass] * link [share] of "takes")', [])[0], /1 of the 2 elements related by "takes" has no attribute "share" \(B\)/);
});
