import assert from "node:assert/strict";
import test from "node:test";
import type { ModelRule } from "./contracts";
import { modelRuleIssues, type RuleNode } from "./model-rules";
import { RelatedCalculator, type GraphAttribute, type RelatedGraph } from "./related-formula";
import { ruleHolds } from "./rule-evaluation";
import { parseRuleCondition } from "./rule-text";

// A rule that cannot be calculated for an element is neither met nor passed (#456).

const number = (name: string, value: string): GraphAttribute => ({ id: name, name, type: "number", value });
const derived = (name: string, formula: string): GraphAttribute => ({ id: name, name, type: "related", formula, value: "" });

/** Three plasma scenarios of a tokamak: with ohmic power, with none (0), and with it left empty. */
const graph: RelatedGraph = {
  elements: [
    { id: "ITER", name: "ITER", type: "Tokamak", attributes: [number("limit", "10")] },
    ...[["Ohmic", "2"], ["Driven", "0"], ["Draft", ""]].map(([id, ohmic]) => ({
      id,
      name: id,
      type: "Scenario",
      attributes: [
        number("heating power", "50"),
        number("ohmic power", ohmic),
        { id: "fuel", name: "fuel", type: "string", value: "DT" },
        derived("ratio", "[heating power] / [ohmic power]"),
      ],
    })),
  ],
  relationships: ["Ohmic", "Driven"].map((target) => ({ source: "ITER", target, name: "runs" })),
};
const nodes: RuleNode[] = graph.elements.map((element) => ({
  id: element.id,
  type: "part",
  data: { label: element.name, type: element.type, attributes: element.attributes },
}));
const holds = (text: string, id: string) =>
  ruleHolds(parseRuleCondition(text), graph.elements.find((element) => element.id === id)!, new RelatedCalculator(graph));
/** The lines Validate gives for a rule on one element. */
const lines = (expression: string, id: string) =>
  modelRuleIssues(
    [{ id: "r", name: "Rule", enabled: true, targetType: "all", expression, outcome: { kind: "issue", severity: "warning" } } as ModelRule],
    nodes.filter((node) => node.id === id),
    [],
    graph,
    { projectType: "instance" },
  ).map((issue) => issue.message);

test("a rule that divides by zero could not be checked, also with not in front", () => {
  const rule = "[heating power] / [ohmic power] > 5";
  const unchecked = [
    "Model rule · Rule: could not be checked for Driven: it reads `[heating power] / [ohmic power]` of Driven (Cannot divide by zero), which cannot be calculated.",
  ];
  assert.equal(holds(rule, "Ohmic"), true);
  for (const text of [rule, `not ${rule}`, `not (not ${rule})`]) {
    assert.equal(holds(text, "Driven"), false, text);
    assert.deepEqual(lines(text, "Driven"), unchecked, text);
  }
});

test("other calculations without a result are reported with why", () => {
  assert.match(lines("sqrt([ohmic power] - 5) < 1", "Driven")[0], /`sqrt\(\[ohmic power\] - 5\)` of Driven \(sqrt: the value must not be negative\)/);
  assert.match(lines("[fuel] + 1 > 1", "Driven")[0], /could not be checked for Driven: it reads `\[fuel\] \+ 1` of Driven/);
  assert.match(lines("5 < [heating power] / [ohmic power]", "Driven")[0], /Cannot divide by zero/);
});

test("a calculated attribute without a value does not hold under not either", () => {
  assert.equal(holds("not [ratio] > 5", "Driven"), false);
  assert.deepEqual(lines("not [ratio] > 5", "Driven"), [
    'Model rule · Rule: could not be checked for Driven: it reads "ratio" of Driven (Cannot divide by zero), which cannot be calculated.',
  ]);
  // Named once as the attribute, not as a calculation of the rule as well.
  assert.deepEqual(lines("[ratio] * 2 > 5", "Driven"), lines("not [ratio] > 5", "Driven"));
  // Whether there is a value can always be said.
  assert.equal(holds("[ratio] is not set", "Driven"), true);
  assert.equal(holds("not [ratio] is set", "Driven"), true);
  assert.deepEqual(lines("[ratio] is set", "Driven"), []);
});

test("a side that decides the condition leaves nothing to report", () => {
  const failing = "[heating power] / [ohmic power] > 5";
  assert.deepEqual(lines(`[ohmic power] > 0 and ${failing}`, "Driven"), []);
  assert.deepEqual(lines(`${failing} and [ohmic power] > 0`, "Driven"), []);
  assert.equal(holds(`${failing} or [heating power] = 50`, "Driven"), true);
  assert.equal(holds(`not ([ohmic power] > 0 and ${failing})`, "Driven"), true);
});

test("an entered value left empty, or an attribute that is not there, is not a failed calculation", () => {
  assert.deepEqual(lines("[heating power] / [ohmic power] > 5", "Draft"), []);
  assert.deepEqual(lines("[limit] / [heating power] > 5", "ITER"), []);
});

test("any, none and all of related elements are undecided only when a failing one could change them", () => {
  const has = "has [heating power] / [ohmic power]";
  assert.equal(holds(`any of "runs" ${has} > 5`, "ITER"), true);
  assert.deepEqual(lines(`any of "runs" ${has} > 100`, "ITER"), [
    "Model rule · Rule: could not be checked for ITER: it reads `[heating power] / [ohmic power]` of Driven (Cannot divide by zero), which cannot be calculated.",
  ]);
  // "None" used to hold because the failing one did not count.
  assert.equal(holds(`none of "runs" ${has} > 100`, "ITER"), false);
  assert.equal(lines(`none of "runs" ${has} > 100`, "ITER").length, 1);
  assert.equal(holds(`not all of "runs" ${has} > 100`, "ITER"), true);
  assert.equal(holds(`not all of "runs" ${has} > 5`, "ITER"), false);
  assert.equal(holds(`all of "runs" where [ohmic power] > 0 ${has} > 5`, "ITER"), true);
  assert.equal(holds(`none of "runs" where [ratio] > 100 has [heating power] = 50`, "ITER"), false);
});
