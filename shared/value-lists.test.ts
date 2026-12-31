import assert from "node:assert/strict";
import test from "node:test";
import { printExpression, readCondition, readFormula } from "./expression";
import { formulaUnitsOf } from "./formula-units";
import { evaluateModelRuleResults, modelRuleIssues } from "./model-rules";
import { listEntryIssues, unmatchedAggregateIssues } from "./model-validation";
import {
  displayEntryNames,
  graphElementOf,
  linkRelationships,
  RelatedCalculator,
  storeEntryNames,
  withCalculatedValues,
  type GraphAttribute,
  type GraphElement,
  type GraphRelationship,
  type GraphSpace,
} from "./related-formula";
import type { ModelRule } from "./schema";
import { followTypeAttributeChanges, changedTypeAttributes, linkedToTypeAttributes } from "./type-attributes";
import { listToCalculateFor, namesIn, pickEntry, projectValueListsSchema, readValueLists, unfoldAttributes, withCalculated, type ValueList } from "./value-lists";

const GASES: ValueList = {
  id: "gases",
  name: "Gases",
  entries: [
    { id: "gash2", name: "H2" },
    { id: "gasn2", name: "N2" },
    { id: "gasnh3", name: "NH3" },
  ],
};
const MONTHS: ValueList = { id: "months", name: "Months", entries: [{ id: "mjan", name: "January" }, { id: "mfeb", name: "February" }] };
const LISTS = [GASES, MONTHS];

const perGas = (name: string, values: Record<string, string>, extra: Partial<GraphAttribute> = {}): GraphAttribute => ({
  id: name,
  name,
  type: "number",
  per: "gases",
  values: Object.fromEntries(Object.entries(values).map(([gas, value]) => [`gas${gas}`, value])),
  ...extra,
});
const number = (name: string, value: string): GraphAttribute => ({ id: name, name, type: "number", value });
const calculated = (name: string, formula: string, extra: Partial<GraphAttribute> = {}): GraphAttribute => ({ id: name, name, type: "related", formula, ...extra });
const each = (name: string, formula: string, extra: Partial<GraphAttribute> = {}) => calculated(name, formula, { per: "gases", ...extra });
const element = (id: string, ...attributes: GraphAttribute[]): GraphElement => ({ id, name: id, type: "Unit", attributes });

const graphOf = (elements: GraphElement[], relationships: GraphRelationship[] = [], spaces?: GraphSpace[]) =>
  linkRelationships({ elements, relationships, ...(spaces ? { spaces } : {}) }, [], new Map(), undefined, undefined, LISTS);
const calculatorOf = (...args: Parameters<typeof graphOf>) => new RelatedCalculator(graphOf(...args));
const gases = (calculator: RelatedCalculator, id: string, name: string) => GASES.entries.map((entry) => calculator.value(id, `${name}@${entry.id}`));

test("a formula of an attribute per gas reads, of every other one, the same gas", () => {
  const calculator = calculatorOf([
    element("Stream", perGas("flow", { h2: "3", n2: "1", nh3: "0" }), perGas("molar mass", { h2: "2", n2: "28", nh3: "17" }), number("hours", "10"), each("mass", "[flow] * [molar mass] * [hours]")),
  ]);
  assert.deepEqual(gases(calculator, "Stream", "mass"), [60, 280, 0]);
});

test("sum, min, max and avg of one value go over the list; with several values they stay with the gas", () => {
  const calculator = calculatorOf([
    element(
      "Stream",
      perGas("flow", { h2: "3", n2: "1", nh3: "4" }),
      calculated("total", "sum([flow])"),
      calculated("largest", "max([flow])"),
      calculated("average", "avg([flow])"),
      each("share", "[flow] / sum([flow])"),
      each("at least 2", "max([flow], 2)"),
      each("weighted", "[flow] * sum([flow] * [flow])"),
      calculated("squares", "sum([flow] * sum([flow]))"),
    ),
  ]);
  const value = (name: string) => calculator.value("Stream", name);
  assert.equal(value("total"), 8);
  assert.equal(value("largest"), 4);
  assert.equal(value("average"), 8 / 3);
  assert.deepEqual(gases(calculator, "Stream", "share"), [3 / 8, 1 / 8, 4 / 8]);
  assert.deepEqual(gases(calculator, "Stream", "at least 2"), [3, 2, 4]);
  assert.deepEqual(gases(calculator, "Stream", "weighted"), [78, 26, 104]);
  assert.equal(value("squares"), 64);
});

test('for "NH3" picks one gas, by its name or by its id', () => {
  const calculator = calculatorOf([
    element("Stream", perGas("flow", { h2: "3", n2: "1", nh3: "4" }), calculated("product", '[flow] for "nh3"'), calculated("by id", '[flow] for "entry:gasnh3"'), each("ratio", '[flow] / [flow] for "N2"')),
  ]);
  assert.equal(calculator.value("Stream", "product"), 4);
  assert.equal(calculator.value("Stream", "by id"), 4);
  assert.deepEqual(gases(calculator, "Stream", "ratio"), [3, 1, 4]);
});

test("aggregates over relationships work gas by gas, and can be added up over the gases", () => {
  const flows = (h2: string, n2: string, nh3: string) => perGas("flow", { h2, n2, nh3 });
  const elements = [
    element("Mixer", each("flow in", 'sum([flow] of incoming "feeds")'), calculated("all in", 'sum(sum([flow] of incoming "feeds"))'), calculated("ammonia in", 'sum([flow] for "NH3" of incoming "feeds")'), calculated("with ammonia", 'count(of incoming "feeds" where [flow] for "NH3" > 0)')),
    element("Fresh", flows("3", "1", "0")),
    element("Recycle", flows("6", "2", "1")),
  ];
  const relationships = ["Fresh", "Recycle"].map((source) => ({ id: source, source, target: "Mixer", name: "feeds" }));
  const calculator = calculatorOf(elements, relationships);
  assert.deepEqual(gases(calculator, "Mixer", "flow in"), [9, 3, 1]);
  assert.equal(calculator.value("Mixer", "all in"), 13);
  assert.equal(calculator.value("Mixer", "ammonia in"), 1);
  assert.equal(calculator.value("Mixer", "with ammonia"), 1);
});

test("a relationship can hold a value per gas, and read its ends' gas by gas", () => {
  const relationships: GraphRelationship[] = [
    { id: "r", source: "Mixer", target: "Converter", name: "feeds", attributes: [{ id: "flow", name: "flow", type: "derived", per: "gases", formula: "source [out] * [share]" }, number("share", "0.5")] },
  ];
  const calculator = calculatorOf([element("Mixer", perGas("out", { h2: "6", n2: "2", nh3: "1" })), element("Converter", each("in", 'sum(link [flow] of incoming "feeds")'))], relationships);
  assert.deepEqual(gases(calculator, "Converter", "in"), [3, 1, 0.5]);
});

test("a loop is solved with every gas of it", () => {
  const relationships = [["Mixer", "Reactor"], ["Reactor", "Mixer"]].map(([source, target]) => ({ id: source, source, target, name: "feeds" }));
  const calculator = calculatorOf(
    [
      element("Mixer", perGas("fresh", { h2: "3", n2: "1", nh3: "0" }), each("flow", '[fresh] + sum([flow] of incoming "feeds")')),
      element("Reactor", perGas("passes", { h2: "0.5", n2: "0.75", nh3: "0" }), each("flow", '[passes] * sum([flow] of incoming "feeds")')),
    ],
    relationships,
  );
  gases(calculator, "Mixer", "flow").forEach((flow, index) => assert.ok(Math.abs(Number(flow) - [6, 4, 0][index]) < 1e-9, `${flow}`));
});

test("a Stock per gas is followed over time, each from its own start and rate", () => {
  const space: GraphSpace = { id: "s", name: "Tank", members: ["Tank"], time: { span: 10, step: 5, unit: "h" } };
  const calculator = calculatorOf(
    [
      element(
        "Tank",
        perGas("start", { h2: "0", n2: "10", nh3: "0" }),
        perGas("in", { h2: "2", n2: "0", nh3: "1" }),
        { id: "level", name: "level", type: "stock", per: "gases", formula: "starts at [start] changes by [in] - 0.1 * [level] per h" },
        calculated("held", "sum([level])"),
      ),
    ],
    [],
    [space],
  );
  const left = Math.exp(-1);
  [20 * (1 - left), 10 * left, 10 * (1 - left)].forEach((expected, index) => assert.ok(Math.abs(Number(gases(calculator, "Tank", "level")[index]) - expected) < 1e-6));
  assert.ok(Math.abs(Number(calculator.value("Tank", "held")) - (30 * (1 - left) + 10 * left)) < 1e-6);
});

test("an attribute per gas read as one value says what to write instead", () => {
  const stream = element(
    "Stream",
    perGas("flow", { h2: "3", n2: "1", nh3: "4" }),
    { id: "cost", name: "cost", type: "number", per: "months", values: { mjan: "1", mfeb: "2" } },
    number("hours", "8"),
    calculated("wrong", "[flow] * 2"),
    calculated("reads wrong", "[wrong] + 1"),
    calculated("no such gas", '[flow] for "CO2"'),
    calculated("one value", '[hours] for "NH3"'),
    each("two lists", "[flow] * [cost]"),
  );
  const calculator = calculatorOf([stream]);
  const problem = (id: string) => calculator.explain("Stream", id).problem?.message;
  assert.equal(problem("wrong"), '"flow" has a value for each entry of Gases: add them up, as in sum([flow]), or pick one, as in [flow] for "H2".');
  assert.equal(problem("no such gas"), '"flow" has no value for "CO2": Gases has H2, N2, NH3.');
  assert.equal(problem("one value"), '"hours" has one value, not one for each entry of a list: leave out for "NH3".');
  assert.match(problem("two lists@gash2") ?? "", /"cost" has a value for each entry of Months, which is another list/);
  // Validate says it once for each formula, not for what reads it nor for each gas.
  const issues = listEntryIssues(calculator, ["Stream"]).map((issue) => issue.message);
  assert.equal(issues.length, 4);
  assert.match(issues[0], /^"wrong" of Stream stays empty, with every value and rule that reads it: "flow" has a value for each entry of Gases/);
  assert.equal(issues.filter((message) => message.startsWith('"two lists"')).length, 1);
});

test("an aggregate does not leave out related elements for reading a value per gas as one", () => {
  const calculator = calculatorOf([element("Mixer", calculated("in", 'sum([flow] of incoming "feeds")')), element("Fresh", perGas("flow", { h2: "3" }))], [{ id: "r", source: "Fresh", target: "Mixer", name: "feeds" }]);
  assert.match(calculator.explain("Mixer", "in").problem?.message ?? "", /has a value for each entry of Gases/);
});

test("a gas without a value leaves only its own results empty", () => {
  const calculator = calculatorOf([element("Stream", perGas("flow", { h2: "3", n2: "1" }), each("double", "2 * [flow]"), calculated("total", "sum([flow])"))]);
  assert.deepEqual(Array.from(calculator.calculatedValues("Stream").values()), ["6", "2", "", ""]);
  assert.match(calculator.explain("Stream", "total").problem?.message ?? "", /"flow for NH3" of Stream has no value yet/);
});

test("an attribute whose list no metamodel has says so", () => {
  const calculator = new RelatedCalculator({ elements: [element("Stream", perGas("flow", { h2: "3" }), calculated("twice", "2 * [flow]"))], relationships: [] });
  assert.match(calculator.explain("Stream", "twice").problem?.message ?? "", /the list is in none of the model's metamodels/);
});

test("units are those of the attribute, whichever the gas", () => {
  const calculator = calculatorOf([
    element("Stream", perGas("flow", { h2: "3" }, { unit: "kg/h" }), { ...number("hours", "8"), unit: "h" }, each("mass", "[flow] * [hours]", { unit: "kg" }), calculated("wrong", "sum([flow]) + [hours]")),
  ]);
  assert.deepEqual(formulaUnitsOf(calculator, "Stream", "mass@gash2"), { unit: "kg/h·h", problems: [] });
  assert.match(formulaUnitsOf(calculator, "Stream", "wrong").problems[0], /adds kg\/h and h/);
});

test("a rule is looked at for each gas and names those it holds for", () => {
  const rule = (expression: string): ModelRule => ({ id: "r", name: "Limits", enabled: true, targetType: "all", expression, outcome: { kind: "issue", severity: "warning", message: "too much" } }) as ModelRule;
  const stream = element("Stream", perGas("flow", { h2: "3", n2: "1", nh3: "4" }), perGas("limit", { h2: "2", n2: "2", nh3: "2" }));
  const graph = graphOf([stream]);
  const nodes = [{ id: "Stream", type: "part", data: { label: "Stream", attributes: stream.attributes } }];
  const messages = (expression: string) => evaluateModelRuleResults([rule(expression)], nodes, [], graph).map((result) => result.message);
  assert.deepEqual(messages("[flow] > [limit]"), ["Stream: too much for H2 and NH3."]);
  assert.deepEqual(messages("[flow] > 10"), []);
  assert.deepEqual(messages("sum([flow]) > 7"), ["Stream: too much"]);
  assert.deepEqual(messages('[flow] for "N2" < 2'), ["Stream: too much"]);
  const unchecked = modelRuleIssues([rule('[flow] for "CO2" < 2')], nodes, [], graph, { projectType: "instance" });
  assert.match(unchecked[0].message, /could not be checked for Stream: .*has no value for "CO2"/);
});

test("the text of a formula reads and prints back, and only an attribute takes for", () => {
  for (const text of ['[flow] for "NH3" * 2', 'sum(link [flow] for "NH3" of "feeds")', '[flow] for "NH3" at 6 h', 'share(sum([time]) <= 8 along "then" by [share] for "NH3")']) {
    assert.equal(printExpression(readFormula(text, { related: true })), text);
  }
  assert.equal(printExpression(readCondition('own [flow] for "NH3" > 2')!), 'own [flow] for "NH3" > 2');
  assert.throws(() => readFormula("[flow] for NH3"), /After "for" comes the name of a list's entry in quotes/);
  assert.throws(() => readFormula('sum([flow]) for "NH3"'));
});

test("a formula names entries by id, so that it follows a rename", () => {
  const stored = storeEntryNames('[flow] for "nh3" + [cost] for "January"', LISTS);
  assert.equal(stored, '[flow] for "entry:gasnh3" + [cost] for "entry:mjan"');
  const renamed = [{ ...GASES, entries: GASES.entries.map((entry) => (entry.id === "gasnh3" ? { ...entry, name: "Ammonia" } : entry)) }, MONTHS];
  assert.equal(displayEntryNames(stored, renamed), '[flow] for "Ammonia" + [cost] for "January"');
  assert.equal(storeEntryNames('starts at 0 changes by [flow] for "NH3" per h', LISTS), 'starts at 0 changes by [flow] for "entry:gasnh3" per h');
  assert.equal(storeEntryNames('[flow] for "CO2"', LISTS), '[flow] for "CO2"');
});

test("exports hold the calculated values by gas, and what does not change stays the same object", () => {
  const attributes = [perGas("flow", { h2: "3", n2: "1", nh3: "4" }), each("double", "2 * [flow]", { values: { gash2: "99" } }), calculated("total", "sum([flow])")];
  const [flow] = withCalculatedValues([{ nodes: [{ id: "s", type: "part", data: { label: "Stream", attributes } }], edges: [] }], { relations: [], parentMap: new Map(), lists: LISTS });
  const [entered, double, total] = graphElementOf(flow.nodes[0]).attributes;
  assert.equal(entered, attributes[0]);
  assert.deepEqual(double.values, { gash2: "6", gasn2: "2", gasnh3: "8" });
  assert.equal(total.value, "8");
  assert.equal(withCalculated(double, new Map([["double@gash2", "6"], ["double@gasn2", "2"], ["double@gasnh3", "8"]])), double);
});

test("a type's list reaches its elements, which keep what they held", () => {
  const type = (per?: string) => ({ attributes: [{ id: "flow", name: "flow", type: "number", value: "", ...(per ? { per } : {}) }] });
  const [change] = changedTypeAttributes(7, "stream", type(), type("gases"));
  const own = [{ id: "flow", name: "flow", type: "number", value: "5", inheritedFrom: { nodeId: "mm:7:stream", attrId: "flow" } }];
  assert.deepEqual(followTypeAttributeChanges(own, [change]), [{ ...own[0], per: "gases" }]);
  const linked = linkedToTypeAttributes([{ id: "flow", name: "flow", type: "number", values: { gash2: "3" } }], "stream", new Map([["stream", type("gases").attributes]]), new Map()) as GraphAttribute[];
  assert.equal(linked[0].per, "gases");
});

test("lists are checked when saved and read leniently from files", () => {
  assert.equal(projectValueListsSchema.safeParse(LISTS).success, true);
  assert.equal(projectValueListsSchema.safeParse([{ ...GASES, entries: [GASES.entries[0], { id: "other", name: "h2" }] }]).success, false);
  assert.equal(projectValueListsSchema.safeParse([{ ...GASES, entries: [{ id: "quote", name: 'say "x"' }] }]).success, false);
  assert.deepEqual(readValueLists([GASES, { id: "x" }, GASES, null]), [GASES]);
  assert.equal(unfoldAttributes([number("a", "1")], LISTS).length, 1);
});

test("an attribute with a value for each entry is not taken for one that is missing (#447)", () => {
  const issuesFor = (...parts: GraphElement[]) => {
    const graph = graphOf(
      [element("Mixer", each("in", 'sum([flow] of "takes")'), calculated("wrong", 'sum([flow] of "takes")')), ...parts],
      parts.map(({ id }) => ({ source: "Mixer", target: id, name: "takes" })),
    );
    return unmatchedAggregateIssues(graph, new RelatedCalculator(graph), ["Mixer"]).map((issue) => issue.message);
  };
  const feed = (id: string) => element(id, perGas("flow", { h2: "1", n2: "2", nh3: "3" }));
  assert.deepEqual(issuesFor(feed("A"), feed("B")), []);
  assert.deepEqual(issuesFor(feed("A"), element("B", number("flow", "1"))), []);
  // Once for the attribute, not once for each gas.
  const lacking = issuesFor(feed("A"), element("B"));
  assert.equal(lacking.filter((message) => message.startsWith('"in" of Mixer leaves elements out: 1 of the 2')).length, 1);
});

test("the names in a text, and the list a formula with one value is meant for (#537)", () => {
  assert.deepEqual(namesIn(" protein, fat;fibre\n, "), ["protein", "fat", "fibre"]);
  const unfolded = unfoldAttributes([{ id: "flow", name: "flow", type: "number", value: "", unit: "", per: "gases", values: {} }] as GraphAttribute[], [GASES]);
  const errorOf = (wanted: Parameters<typeof pickEntry>[1]) => {
    try {
      pickEntry(unfolded, wanted);
      return undefined;
    } catch (error) {
      return (error as Error).message;
    }
  };
  assert.equal(listToCalculateFor(errorOf(undefined), [GASES]), GASES);
  // One gas that is not there is another mistake, which calculating for each does not mend.
  assert.equal(listToCalculateFor(errorOf({ picked: "Xe" }), [GASES]), undefined);
  assert.equal(listToCalculateFor(undefined, [GASES]), undefined);
});
