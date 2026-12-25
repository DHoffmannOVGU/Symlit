import assert from "node:assert/strict";
import test from "node:test";
import type { ModelRule } from "./contracts";
import { modelRuleIssues, type RuleNode } from "./model-rules";
import { RelatedCalculator, type GraphAttribute, type RelatedGraph } from "./related-formula";
import { ruleHolds } from "./rule-evaluation";
import { parseRuleCondition } from "./rule-text";

// < and > between a text and a number have no answer, so neither "no" nor, under not, "yes" (#468).

const FORMULAS: Record<string, string> = {
  deep: 'if([far] > 100, "deep", "shallow")',
  near: 'if([far] < 100, "near", "not near")',
  over: 'if([build] > 100, "over", "not over")',
  mirrored: 'if(100 < [build], "over", "not over")',
  calculated: 'if([far] > [focus] * 10, "over", "not over")',
  fallback: 'ifempty(if([build] > 100, "over", "not over"), "none")',
  equal: 'if([far] = 100, "yes", "no")',
  open: 'if([empty] > 100, "over", "not over")',
};
const attributes: GraphAttribute[] = [
  { id: "focus", name: "focus", type: "number", value: "20" },
  { id: "far", name: "far", type: "derived", formula: 'if([focus] >= 10, "infinity", [focus] * 2)', value: "infinity" },
  { id: "build", name: "build", type: "string", value: "tall" },
  { id: "digits", name: "digits", type: "string", value: "150" },
  { id: "made", name: "made", type: "date", value: "2026-05-01" },
  { id: "empty", name: "empty", type: "number", value: "" },
  ...Object.entries(FORMULAS).map(([name, formula]) => ({ id: name, name, type: "related", formula, value: "" })),
];
const graph: RelatedGraph = {
  elements: [
    { id: "L", name: "Lens", type: "Lens", attributes },
    { id: "S", name: "Set", type: "Set", attributes: [{ id: "n", name: "n", type: "related", formula: 'count(of "holds" where [build] > 100)', value: "" }] },
  ],
  relationships: [{ source: "S", target: "L", name: "holds" }],
};
const nodes: RuleNode[] = graph.elements.map((element) => ({
  id: element.id,
  type: "part",
  data: { label: element.name, type: element.type, attributes: element.attributes },
}));
const holds = (text: string, id = "L") =>
  ruleHolds(parseRuleCondition(text), graph.elements.find((element) => element.id === id)!, new RelatedCalculator(graph));
const lines = (expression: string, id = "L") =>
  modelRuleIssues(
    [{ id: "r", name: "Rule", enabled: true, targetType: "all", expression, outcome: { kind: "issue", severity: "warning" } } as ModelRule],
    nodes.filter((node) => node.id === id),
    [],
    graph,
    { projectType: "metamodel" },
  ).map((issue) => issue.message);

test("a formula that compares a text with a number by size has no value, and Validate says why", () => {
  const calculator = new RelatedCalculator(graph);
  for (const name of ["deep", "near", "over", "mirrored", "calculated", "fallback"]) {
    assert.throws(() => calculator.value("L", name), /is a text and cannot be compared by size with/, name);
  }
  assert.throws(() => calculator.value("S", "n"), /"tall" is a text/);
  assert.equal(calculator.value("L", "equal"), "no", "equality can always be answered");
  const found = calculator.formulaLoopProblems(["L", "S"]);
  const problems = new Map(found.map((problem) => [problem.attributeName, problem.message]));
  assert.equal(problems.get("deep"), '"deep" cannot be calculated: "infinity" is a text and cannot be compared by size with 100.');
  assert.match(problems.get("n") ?? "", /"tall" is a text and cannot be compared by size with 100/);
  assert.ok(found.find((problem) => problem.attributeName === "open")?.waitsForInput, "an empty value is not calculated yet: no mistake, it waits for its input (#214)");
});

test("a rule that compares a text with a number by size could not be checked, also with not in front", () => {
  const unchecked = (condition: string, why: string) => [`Rule: could not be checked for Lens: it reads \`${condition}\` of Lens (${why}), which cannot be calculated.`];
  for (const not of ["", "not "]) {
    assert.equal(holds(`${not}[far] > 100`), false);
    assert.deepEqual(lines(`${not}[far] > 100`), unchecked("[far] > 100", '"infinity" is a text and cannot be compared by size with 100'));
    assert.equal(holds(`${not}[build] > 100`), false);
    assert.deepEqual(lines(`${not}[build] > 100`), unchecked("[build] > 100", '"tall" is a text and cannot be compared by size with 100'));
  }
  assert.match(lines("[made] > 100")[0], /2026-05-01 is a date and cannot be compared by size with 100/);
  assert.match(lines("[focus] * 2 > [far]")[0], /"infinity"/);
  assert.equal(holds('none of "holds" has [build] > 100', "S"), false);
  assert.match(lines('none of "holds" has [build] > 100', "S")[0], /`\[build\] > 100` of Lens \("tall" is a text/);
});

test("comparisons with an answer, or decided elsewhere, are as before", () => {
  assert.equal(holds("[digits] > 100"), true, "a number written in a text attribute");
  assert.equal(holds('[made] > "2026-01-01"'), true);
  assert.equal(holds("not [empty] > 100"), true, "an empty value is not larger than anything (#188)");
  assert.deepEqual(lines("[empty] > 100"), []);
  assert.equal(holds("[focus] = 20 or [far] > 100"), true);
  assert.deepEqual(lines("[focus] = 1 and [far] > 100"), []);
});
