import assert from "node:assert/strict";
import test from "node:test";
import { balanceOf } from "./balance-spaces";
import { printExpression, readFormula } from "./expression";
import { formulaUnitsOf } from "./formula-units";
import { invalidFormulaIssues, relationshipFormulaIssues } from "./model-validation";
import { readsModel, RelatedCalculator, withCalculatedValues, type GraphAttribute, type GraphElement, type GraphRelationship } from "./related-formula";

const attribute = (name: string, type: string, rest: Partial<GraphAttribute>): GraphAttribute => ({ id: `a-${name}`, name, type, value: "", ...rest });
const number = (name: string, value: number, unit = "") => attribute(name, "number", { value: String(value), unit });
const derived = (name: string, formula: string, unit = "") => attribute(name, "derived", { formula, unit });
const related = (name: string, formula: string, unit = "") => attribute(name, "related", { formula, unit });
const element = (id: string, attributes: GraphAttribute[]): GraphElement => ({ id, name: id, type: "Unit", attributes });
const feeds = (id: string, source: string, target: string, attributes: GraphAttribute[]): GraphRelationship => ({ id, source, target, name: "feeds", attributes });

/** A splitter gives a tenth of its flow to the purge and the rest to the recycle. */
const splitter = () => ({
  elements: [
    element("splitter", [number("flow", 200, "kg/h"), number("purge share", 0.1)]),
    element("purge", [related("flow", 'sum(link [flow] of incoming "feeds")', "kg/h")]),
    element("recycle", [related("flow", 'sum(link [flow] of incoming "feeds")', "kg/h"), number("share", 5)]),
  ],
  relationships: [
    feeds("p", "splitter", "purge", [derived("share", "source [purge share]"), derived("flow", "[share] * source [flow]", "kg/h")]),
    feeds("r", "splitter", "recycle", [derived("share", "1 - source [purge share]"), derived("flow", "[share] * source [flow]", "kg/h")]),
  ],
});

test("a relationship's formula reads its two ends, and the elements read the relationship", () => {
  const graph = splitter();
  const calculator = new RelatedCalculator(graph);
  assert.equal(calculator.value(calculator.link("p")!.id, "a-flow"), 20);
  assert.equal(calculator.value("purge", "a-flow"), 20);
  assert.equal(calculator.value("recycle", "a-flow"), 180);
  graph.relationships.push(feeds("t", "purge", "recycle", [derived("ratio", "target [flow] / source [flow]")]));
  const again = new RelatedCalculator({ ...graph, relationships: graph.relationships.map((item) => (item.id === "t" ? { ...item, name: "beside" } : item)) });
  assert.equal(again.value(again.link("t")!.id, "a-ratio"), 9);
});

test("link names the relationship's attribute where the related element has one of the same name", () => {
  const graph = splitter();
  graph.elements[0].attributes.push(related("by name", 'sum([share] of "feeds")'), related("by link", 'sum(link [share] of "feeds")'), related("counted", 'count(of "feeds" where link [share] > 0.5)'));
  const calculator = new RelatedCalculator(graph);
  // recycle has a share of its own, which comes first by name.
  assert.equal(calculator.value("splitter", "a-by name"), 5.1);
  assert.equal(calculator.value("splitter", "a-by link"), 1);
  assert.equal(calculator.value("splitter", "a-counted"), 1);
});

test("units go through the ends and the link", () => {
  const graph = splitter();
  graph.relationships[0].attributes!.push(derived("wrong", "source [flow] + 1", "kg/h"), derived("power", "source [flow]", "kW"));
  const calculator = new RelatedCalculator(graph);
  const link = calculator.link("p")!.id;
  assert.deepEqual(formulaUnitsOf(calculator, link, "a-flow"), { unit: "kg/h", problems: [] });
  assert.equal(formulaUnitsOf(calculator, "purge", "a-flow").unit, "kg/h");
  assert.equal(formulaUnitsOf(calculator, link, "a-power").problems.length, 1);
});

test("Validate names a relationship's formula that cannot be read, and ends where there are none", () => {
  const graph = splitter();
  graph.relationships[0].attributes!.push(derived("a", "source [flwo]"), derived("b", "[flow of it]"), derived("c", "link [share]"));
  const calculator = new RelatedCalculator(graph);
  const messages = relationshipFormulaIssues(["p", "r"], calculator).map(({ type, id, message }) => `${type} ${id} ${message}`);
  assert.equal(messages.length, 3, messages.join("\n"));
  assert.match(messages[0], /^edge p "a" of "feeds" from splitter to purge has an invalid formula .*The source has no such attribute\. Unknown attribute "flwo"/);
  assert.match(messages[1], /Unknown attribute "flow of it"/);
  assert.match(messages[2], /belongs inside an aggregate/);
  const [issue] = invalidFormulaIssues([element("x", [derived("d", "source [flow]")])]);
  assert.match(issue.message, /only a relationship's formula can read them/);
});

test("exports carry a relationship's calculated values, and a balance reads them", () => {
  const graph = splitter();
  const flow = { nodes: graph.elements.map(({ id, name, attributes }) => ({ id, data: { label: name, attributes } })), edges: graph.relationships.map(({ id, source, target, name, attributes }) => ({ id, source, target, data: { label: name, attributes } })) };
  const [filled] = withCalculatedValues([flow]);
  assert.deepEqual(
    filled.edges.map((edge) => (edge.data as { attributes: GraphAttribute[] }).attributes.map(({ value }) => value)),
    [["0.1", "20"], ["0.9", "180"]],
  );
  const [quantity] = balanceOf({ id: "space", name: "Split", members: ["splitter"], quantities: [{ attribute: "flow", conserved: true }] }, graph).quantities;
  assert.equal(quantity.out, 200);
});

test("the words are read only before an attribute, and are written back", () => {
  for (const text of ["source [a] + target [b]", 'sum(link [a] * [b] of "feeds")']) assert.equal(printExpression(readFormula(text, { related: true })), text);
  assert.equal(readsModel({ type: "derived", formula: "source [a]" }), true);
  assert.equal(readsModel({ type: "derived", formula: "[source flow]" }), false);
  assert.throws(() => readFormula("source + 1"), /After source comes an attribute in square brackets/);
});
