import assert from "node:assert/strict";
import test from "node:test";
import type { ModelRule } from "./contracts";
import { modelRuleIssues, type RuleNode } from "./model-rules";
import type { GraphAttribute, GraphElement, RelatedGraph } from "./related-formula";
import { undecidedRuleHints } from "./rule-empty-values";

/* What a rule says nothing about, because a value it compares is not entered (#581). */

const number = (name: string, value: string): GraphAttribute => ({ id: name, name, type: "number", value });
const machine = (name: string, noise: string, limit = "85"): GraphElement => ({
  id: name,
  name,
  type: "Machine",
  attributes: [number("noise level", noise), number("limit", limit), { id: "twice", name: "twice", type: "derived", value: "", formula: "[noise level] * 2" }],
});
const hall = (id: string): GraphElement => ({ id, name: id, type: "Hall", attributes: [] });

const graph: RelatedGraph = {
  elements: [machine("Saw", "92"), machine("Drill", "70"), machine("Lathe", ""), machine("Press", ""), hall("North"), hall("South"), hall("Empty")],
  relationships: [
    { source: "North", target: "Saw", name: "has" },
    { source: "North", target: "Lathe", name: "has" },
    { source: "South", target: "Drill", name: "has" },
    { source: "South", target: "Press", name: "has" },
  ],
};
const nodes: RuleNode[] = graph.elements.map(({ id, name, type, attributes }) => ({ id, type: "part", data: { label: name, type, attributes } }));
const ruleOf = (expression: string, targetType = "Machine"): ModelRule =>
  ({ id: "r", name: "Loud", enabled: true, targetType, expression, outcome: { kind: "tag", label: "Ear protection" } }) as ModelRule;
const hints = (expression: string, targetType?: string, only?: string[]) =>
  undecidedRuleHints([ruleOf(expression, targetType)], only ? nodes.filter(({ id }) => only.includes(id)) : nodes, [], graph);
const messages = (...args: Parameters<typeof hints>) => hints(...args).map(({ message }) => message);

test("elements without the value a rule compares are named, and are no issue", () => {
  const [hint, ...others] = hints("[noise level] > 85");
  assert.deepEqual(others, []);
  assert.equal(hint.message, '"noise level" of Lathe, Press has no value yet, so the rule "Loud" says nothing about them.');
  assert.equal(hint.id, "Lathe");
  assert.deepEqual(hint.relatedNodeIds, ["Lathe", "Press"]);
  assert.deepEqual(messages("[noise level] > 85", "Machine", ["Saw", "Press"]), ['"noise level" of Press has no value yet, so the rule "Loud" says nothing about it.']);
  assert.deepEqual(modelRuleIssues([ruleOf("[noise level] > 85")], nodes, [], graph, { projectType: "instance" }), []);
});

test("either side, and a calculation, can lack the value", () => {
  assert.equal(messages("85 <= [noise level]").length, 1);
  assert.equal(messages("[noise level] + 3 > [limit]").length, 1);
  // Has an answer for an empty value.
  assert.deepEqual(messages("ifempty([noise level], 0) > 85"), []);
});

test("nothing is said where the rule has an answer without the value", () => {
  assert.deepEqual(messages("[noise level] is set and [noise level] > 85"), []);
  assert.deepEqual(messages("[noise level] > 85 and [limit] < 10"), []);
  assert.deepEqual(messages("[noise level] > 85 or [limit] = 85"), []);
  assert.deepEqual(messages('[noise level] = 85'), []);
  assert.equal(messages("[noise level] > 85 or [limit] < 10").length, 1);
  assert.equal(messages("[noise level] > 85 and [limit] = 85").length, 1);
  // Reported by Validate as a rule that could not be checked, or as a missing attribute.
  assert.deepEqual(messages("[nois level] > 85"), []);
});

test("a related element without a value is not named: it mostly does not apply there", () => {
  assert.deepEqual(messages('any of "has" has [noise level] > 85', "Hall"), []);
});

test("rules that are off, or cannot be read, are passed by", () => {
  assert.deepEqual(undecidedRuleHints([{ ...ruleOf("[noise level] > 85"), enabled: false }, ruleOf("[noise level] >")], nodes, [], graph), []);
});
