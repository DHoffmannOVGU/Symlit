import assert from "node:assert/strict";
import test from "node:test";
import { comparisonAdviceIssues, unusedDefaultOf } from "./comparison-advice";
import type { ModelRule } from "./contracts";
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
