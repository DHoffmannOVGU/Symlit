import assert from "node:assert/strict";
import test from "node:test";
import { comparisonAdviceIssues, unusedDefaultOf } from "./comparison-advice";
import type { ModelRule } from "./contracts";
import { ruleHolds } from "./rule-evaluation";
import { parseRuleCondition } from "./rule-text";
import { RelatedCalculator, type GraphElement, type RelatedGraph } from "./related-formula";

/* Hints for comparisons that cannot be meant: list options (#421), a rule's units (#410), a default never used (#415). */

const rule = (expression: string, targetType = "Charger"): ModelRule =>
  ({ id: expression, name: "Probe", enabled: true, targetType, expression, outcome: { kind: "tag", label: "x" } }) as ModelRule;

const charger = (id: string, connector: string): GraphElement => ({
  id, name: id, type: "Charger", attributes: [
    { id: "c", name: "connector", type: "list", value: connector, options: ["CCS 2", "Pantograph"] },
    { id: "z", name: "zones", type: "multiselect", value: '["A"]', options: ["A", "B"] },
    { id: "p", name: "power", type: "number", unit: "kW", value: "9900" },
    { id: "m", name: "published", type: "number", unit: "MW", value: "9.9" },
    { id: "k", name: "minimum", type: "number", unit: "kW", value: "5" },
    { id: "n", name: "plain", type: "number", value: "5" },
  ] as GraphElement["attributes"],
});

function advice(rules: ModelRule[], formula?: string, type = "related") {
  const depot: GraphElement = {
    id: "depot", name: "Depot", type: "Depot", attributes: [
      { id: "limit", name: "limit", type: "number", unit: "MW", value: "20" } as GraphElement["attributes"][number],
      ...(formula ? [{ id: "f", name: "result", type, value: "", formula }] : []),
    ],
  };
  const graph: RelatedGraph = {
    elements: [charger("one", "CCS 2"), charger("two", "Pantograph"), depot],
    relationships: [{ source: "depot", target: "one", name: "has" }, { source: "depot", target: "two", name: "has" }],
  };
  return comparisonAdviceIssues(graph, new RelatedCalculator(graph), graph.elements.map(({ id }) => id), rules).map(({ message }) => message);
}

test("a value that is none of a list's options is named, in rules and in formulas", () => {
  assert.deepEqual(advice([rule('[connector] = "CCS2"')]), [
    'Rule "Probe" may not be what is meant: it compares [connector] with "CCS2", which is not one of its options (did you mean "CCS 2"?).',
  ]);
  assert.match(advice([rule('[zones] != "North"')])[0], /its options are A, B/);
  assert.match(advice([rule('any of "has" where [connector] = "CCS2" has [power] > 5', "Depot")])[0], /did you mean "CCS 2"/);
  assert.match(advice([], 'count(of "has" where [connector] = "CCS2")')[0], /^"result" of Depot may not be what is meant: it compares \[connector\]/);
  assert.match(
    advice([], 'starts at 0 changes by count(of "has" where [connector] = "CCS2") per h', "stock")[0],
    /^"result" of Depot may not be what is meant: it compares \[connector\]/,
  );
  // Case aside, as rules compare; contains looks for a part; an entered number has no options.
  assert.deepEqual(advice([rule('[connector] = "ccs 2"'), rule('[connector] contains "CCS"'), rule("[power] = 7"), rule('[attr:c] = "Pantograph"')]), []);
});

test("a rule's comparisons are unit-checked, once for all its elements", () => {
  assert.deepEqual(advice([rule("[power] != [published]")]), [
    'Units: rule "Probe" may be off for 2 elements: it compares kW and MW without converting (1 kW = 0.001 MW).',
  ]);
  assert.match(advice([rule('any of "has" has [power] > own [limit]', "Depot")])[0], /for Depot: it compares kW and MW/);
  assert.deepEqual(
    advice([rule("[power] < [minimum]"), rule("[power] > 5"), rule("[power] > [plain]"), rule("[power] / 1000 > [published]"), rule("[power] is set")]),
    [],
  );
});

test("ifempty around sum or count says that its default is never used, unless the default is 0", () => {
  assert.match(unusedDefaultOf('ifempty(sum([end] of incoming "then"), [start])') ?? "", /sum gives 0, which is not empty/);
  assert.match(unusedDefaultOf('1 + ifempty(count(of "has"), 1)') ?? "", /count gives 0/);
  for (const fine of ['ifempty(sum([end] of "then"), 0)', 'ifempty(max([end] of "then"), [start])', 'ifempty(sum([a] of "b") / count(of "b"), 1)', "ifempty("]) {
    assert.equal(unusedDefaultOf(fine), null, fine);
  }
  assert.match(advice([], 'ifempty(sum([power] of "has"), [limit])')[0], /ifempty never uses its default/);
});

test("a rule that adds up one value says that it is the element's own, and what to do (#566)", () => {
  const total = advice([rule("sum([power]) > 2000")]);
  assert.equal(total.length, 1);
  assert.match(total[0], /^Rule "Probe" may not be what is meant: sum\(\[power\]\) is only the element's own power\. To add up several elements, relate them to one element and give that one the rule, with sum\(\[power\] of "the relationship"\)\.$/);
  assert.match(advice([rule("not max([attr:p]) < 10")])[0], /max\(\[power\]\) is only the element's own power\. To take together/);
  // Several values, or those of related elements.
  assert.deepEqual(advice([rule("sum([power], [minimum]) > 5"), rule('sum([power] of "has") > 5', "Depot"), rule("sum([power] of all) > 5", "Depot")]), []);
});

test("`of all` in a rule for elements that nothing is related to is explained (#566)", () => {
  const street: GraphElement = { id: "s", name: "Harbour Street", type: "Street", attributes: [{ id: "w", name: "power", type: "number", value: "420" }] };
  const lone: RelatedGraph = { elements: [street, { ...street, id: "t" }], relationships: [] };
  const found = (text: string) => comparisonAdviceIssues(lone, new RelatedCalculator(lone), ["s", "t"], [rule(text, "Street")]).map(({ message }) => message);
  assert.match(found("sum([power] of all) > 2000")[0], /"of all" means all related elements, and nothing is related to the elements it looks at\. To add up several elements/);
  // An element without relationships can be what is looked for, and a named relationship may come.
  assert.deepEqual([...found("count(of all) = 0"), ...found("none of all"), ...found('sum([power] of "has") > 5')], []);
});

const pump = (id: string, value: string, unit?: string): GraphElement => ({
  id, name: id, type: "Pump", attributes: [{ id: "s", name: "suction", type: "number", value, unit } as GraphElement["attributes"][number]],
});
const pumps: RelatedGraph = {
  elements: [pump("Alma", "120", "mmHg"), pump("Birk", "18", "kPa"), pump("Cleo", "0.15", "bar"), pump("Dora", "125", "mmHg")],
  relationships: [],
};
const pumpRule = (text: string) => comparisonAdviceIssues(pumps, new RelatedCalculator(pumps), pumps.elements.map(({ id }) => id), [rule(text, "Pump")]).map(({ message }) => message);
const strong = (text: string) => {
  const calculator = new RelatedCalculator(pumps);
  return pumps.elements.filter((element) => ruleHolds(parseRuleCondition(text), element, calculator)).map(({ id }) => id);
};

test("a rule's number without a unit, compared with values in several units, is named (#641)", () => {
  const [message, ...more] = pumpRule("[suction] > 125");
  assert.deepEqual(more, []);
  assert.match(message, /^Units: rule "Probe" may be off: it compares one number with values in mmHg \(Alma\) and kPa \(Birk\): 1 mmHg = 0\.133\d* kPa\. Write the number with its unit/);
  // Also from the left, and when only elements of one unit are in the diagram.
  assert.equal(pumpRule("125 < [suction]").length, 1);
  assert.equal(comparisonAdviceIssues(pumps, new RelatedCalculator(pumps), ["Birk"], [rule("[suction] > 125", "Pump")]).length, 1);
  // 0 is 0 in each of them; what is set, or a text, has no unit; one unit needs none.
  assert.deepEqual([...pumpRule("[suction] > 0"), ...pumpRule("[suction] is set"), ...pumpRule('[suction] = "high"')], []);
  assert.deepEqual(advice([rule("[power] > 5")]), []);
});

test("a rule's number with a unit is converted to each value's (#641)", () => {
  assert.deepEqual(strong("[suction] > 125"), []);
  assert.deepEqual(strong("[suction] > 125 mmHg"), ["Birk"]);
  assert.deepEqual(strong("125 mmHg < [suction]"), ["Birk"]);
  assert.deepEqual(strong("[suction] = 150 mbar"), ["Cleo"]);
  assert.deepEqual(strong("not [suction] <= 16 kPa"), ["Birk", "Dora"]);
  assert.deepEqual(pumpRule("[suction] > 125 mmHg"), []);
  // What cannot be converted is said.
  assert.match(pumpRule("[suction] > 125 kg")[0], /it compares mmHg and kg, which measure different things/);
  const warm: RelatedGraph = { elements: [pump("Hall", "20", "°C"), pump("Yard", "-5", "°C")], relationships: [] };
  const holds = (text: string) => warm.elements.filter((element) => new RelatedCalculator(warm).meets(element, parseRuleCondition(text)!)).map(({ id }) => id);
  assert.deepEqual(holds("[suction] > 280 K"), ["Hall"]);
  assert.deepEqual(holds("[suction] < -1 °C"), ["Yard"]);
});

test("a related element's value is compared in its own unit too (#641)", () => {
  const graph: RelatedGraph = {
    elements: [{ id: "Ward", name: "Ward", type: "Ward", attributes: [] }, ...pumps.elements],
    relationships: pumps.elements.map(({ id }) => ({ source: "Ward", target: id, name: "has" })),
  };
  const calculator = new RelatedCalculator(graph);
  assert.equal(ruleHolds(parseRuleCondition('any of "has" has [suction] > 130 mmHg'), graph.elements[0], calculator), true);
  assert.equal(ruleHolds(parseRuleCondition('any of "has" has [suction] > 140 mmHg'), graph.elements[0], calculator), false);
});
