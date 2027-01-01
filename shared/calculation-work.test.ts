import assert from "node:assert/strict";
import { test } from "node:test";
import { CALCULATION_LIMIT, TooMuchWorkError, Work } from "./calculation-work";
import { FormulaUnits } from "./formula-units";
import { calculatorFor, evaluateModelRuleResults, modelRuleIssues } from "./model-rules";
import { formulaLoopIssues, readAttributeKeys } from "./model-validation";
import { RelatedCalculator, type GraphAttribute, type GraphElement, type RelatedGraph } from "./related-formula";
import { asRuleSeesIt } from "./rule-evaluation";
import { parseRuleCondition, remapRuleIds } from "./rule-text";
import { parseUnit } from "./unit-algebra";
import { configurePattern, PresenceSyntaxError } from "./variability";

/** Far more than any of these takes, and far less than they took. */
const SOON = 30_000;

const element = (id: string, attributes: GraphAttribute[]): GraphElement => ({ id, name: id, type: "Part", kind: "part", typeId: undefined, attributes }) as unknown as GraphElement;
const nested = (depth: number, inner: string, around: (inner: string) => string) => Array.from({ length: depth }).reduce<string>((text) => around(text), inner);

/** Ten elements, each related to every other: each step away multiplies by nine. */
function everyoneRelated(formula: string): RelatedGraph {
  const elements = Array.from({ length: 10 }, (_, index) =>
    element(`e${index}`, [
      { id: `x${index}`, name: "x", type: "number", value: "1" },
      ...(index === 0 ? [{ id: "y", name: "y", type: "related", formula }] : []),
      ...(index === 1 ? [{ id: "z", name: "z", type: "related", formula: "sum([x] of all)" }] : []),
    ]),
  );
  const relationships = elements.flatMap((source, from) =>
    elements.slice(0, from).map((target) => ({ id: `${source.id}-${target.id}`, source: source.id, target: target.id, name: "r" })),
  );
  return { elements, relationships } as unknown as RelatedGraph;
}

test("work: throws once the limit is passed, and again for everything after", () => {
  const work = new Work(10);
  work.spend(10);
  assert.throws(() => work.spend(), TooMuchWorkError);
  assert.throws(() => work.spend(0), TooMuchWorkError);
});

test("aggregates inside aggregates: calculated while there are few, given up when they take too much", { timeout: SOON }, () => {
  const few = new RelatedCalculator(everyoneRelated(nested(2, "sum([x] of all)", (inner) => `sum(${inner} of all)`)));
  assert.equal(few.value("e0", "y"), 729);
  assert.ok(few.work.spent < CALCULATION_LIMIT / 100);

  const many = new RelatedCalculator(everyoneRelated(nested(14, "sum([x] of all)", (inner) => `sum(${inner} of all)`)));
  assert.throws(() => many.value("e0", "y"), TooMuchWorkError);
  assert.match(formulaLoopIssues(many, ["e0"])[0].message, /"y" cannot be calculated: The model takes too much calculation/);
});

test("phrases inside phrases: a formula, a rule and the units are given up too", { timeout: SOON }, () => {
  const phrase = nested(12, "[x] > 0 and [x] < 1", (inner) => `any of all where (${inner})`);
  assert.throws(() => new RelatedCalculator(everyoneRelated(`if(${phrase}, 1, 0)`)).value("e0", "y"), TooMuchWorkError);

  const graph = everyoneRelated("1");
  const nodes = graph.elements.map(({ id }) => ({ id, type: "part", data: { label: id } }));
  const rule = { id: "r", name: "r", enabled: true, targetType: "all", expression: phrase, outcome: { kind: "issue", severity: "warning" } };
  assert.deepEqual(evaluateModelRuleResults([rule] as never, nodes as never, [], graph), []);

  const units = everyoneRelated(nested(12, "sum([x] of all)", (inner) => `sum(${inner} of all)`));
  const owner = calculatorFor(units).element("e0")!;
  assert.equal(new FormulaUnits(calculatorFor(units)).calculated(owner, owner.attributes[1]).result.kind, "unknown");
});

test("lists of lists: given up before the text fills the memory", { timeout: SOON }, () => {
  const elements: GraphElement[] = [];
  const relationships: Array<{ id: string; source: string; target: string; name: string }> = [];
  const relate = (source: string, target: string) => relationships.push({ id: `${source}-${target}`, source, target, name: "r" });
  for (let level = 0; level <= 40; level += 1) {
    for (const side of ["a", "b"]) {
      const id = `${side}${level}`;
      elements.push(element(id, [level === 0 ? { id: "x", name: "x", type: "text", value: id } : { id: "x", name: "x", type: "related", formula: 'list([x] of "r")' }]));
      if (level === 0) continue;
      elements.push(element(`own ${id}`, [{ id: "x", name: "x", type: "text", value: `own ${id}` }]));
      [`a${level - 1}`, `b${level - 1}`, `own ${id}`].forEach((target) => relate(id, target));
    }
  }
  const calculator = new RelatedCalculator({ elements, relationships } as unknown as RelatedGraph);
  assert.equal(calculator.value("a1", "x"), "a0, b0, own a1");
  assert.throws(() => calculator.value("a40", "x"), TooMuchWorkError);
});

test("repeated elements inside repeated ones: refused above the limit, before they are made", { timeout: SOON }, () => {
  const pattern = (depth: number, repeat: string) => ({
    nodes: Array.from({ length: depth }, (_, index) => ({ id: `p${index}`, parentId: index ? `p${index - 1}` : null, data: { label: `p${index}`, repeat } })),
    edges: [{ id: "e", source: "p0", target: `p${depth - 1}`, data: {} }],
  });
  assert.equal(configurePattern(pattern(3, "5"), []).nodes.length, 5 + 25 + 125);
  assert.throws(() => configurePattern(pattern(4, "500"), []), (error) => error instanceof PresenceSyntaxError && /more than 10000/.test(error.message));
  // Few elements, but a relationship from each to each.
  const both = { nodes: ["a", "b"].map((id, index) => ({ id, data: { label: id, repeat: String(400 + index) } })), edges: [{ id: "e", source: "a", target: "b", data: {} }] };
  assert.throws(() => configurePattern(both, []), PresenceSyntaxError);
});

test("long texts: read in one go", { timeout: SOON }, () => {
  const long = 1_000_000;
  assert.equal(parseUnit(`m${" ".repeat(long)}q`), undefined);
  assert.equal(readAttributeKeys([], [{ expression: "[".repeat(long) }]).size, 0);
  const open = "[attr:".repeat(long / 5);
  assert.equal(remapRuleIds(open, { attributeName: () => "x" }), open);
  assert.equal(remapRuleIds("[attr:a] > 1 and [attr:b", { attributeName: (id) => id.toUpperCase() }), "[A] > 1 and [attr:b");
});

test("Same as from type to type: a long row is followed to its end", { timeout: SOON }, () => {
  // Said in the order that used to take one more round for each.
  const steps = Array.from({ length: 1000 }, (_, index) => 1000 - index);
  const sameAs = steps.map((step) => ({
    types: ["Part", "Other"],
    attributes: [[{ id: `a${step}`, name: `n${step}` }, { id: `a${step - 1}`, name: `n${step - 1}` }]],
    same: [[`a${step}`, `a${step - 1}`]],
  }));
  const graph = { elements: [], relationships: [], sameAs, typeParents: new Map() } as unknown as RelatedGraph;
  const seen = asRuleSeesIt({ ...element("e", [{ id: "a0", name: "n0", type: "number", value: "7" }]), typeId: "Part" }, "type:last", parseRuleCondition("[attr:a1000] > 0"), graph);
  assert.equal(seen.attributes.find(({ id }) => id === "a1000")?.value, "7");
});

/** 3,000 elements and 50 rules of 100 comparisons each: 15 million comparisons. */
function manyComparisons(comparison: string) {
  const elements = Array.from({ length: 3000 }, (_, index) => element(`e${index}`, [{ id: `a${index}`, name: "mass", type: "number", value: "3", unit: "kg" }]));
  const expression = Array.from({ length: 100 }, () => comparison).join(" or ");
  const rules = Array.from({ length: 50 }, (_, index) => ({ id: `r${index}`, name: `r${index}`, enabled: true, targetType: "all", expression, outcome: { kind: "issue", severity: "warning" } }));
  return { graph: { elements, relationships: [] } as unknown as RelatedGraph, rules: rules as never[], nodes: elements.map(({ id }) => ({ id, type: "part", data: { label: id } })) as never[] };
}

test("many rules with many comparisons: given up, and Validate says so", { timeout: SOON }, () => {
  const { graph, rules, nodes } = manyComparisons("[mass] > 5");
  const messages = modelRuleIssues(rules, nodes, [], graph, { projectType: "instance" }).map(({ message }) => message);
  assert.equal(messages.length, 1);
  assert.match(messages[0], /The rules were not checked for every element/);
  const few = { elements: graph.elements.slice(0, 20), relationships: [] } as unknown as RelatedGraph;
  assert.deepEqual(modelRuleIssues(rules, nodes.slice(0, 20), [], few, { projectType: "instance" }), []);
});

test("many rules with many comparisons: their units are looked at only so long", { timeout: SOON }, () => {
  for (const comparison of ["[mass] > 5", "[mass] > 5 kg"]) {
    const { graph, rules } = manyComparisons(comparison);
    const units = new FormulaUnits(calculatorFor(graph));
    const condition = parseRuleCondition((rules[0] as { expression: string }).expression)!;
    for (let rule = 0; rule < rules.length; rule += 1) {
      units.mixedUnitProblems(graph.elements, condition);
      for (const target of graph.elements) units.conditionProblems(target, condition);
    }
    assert.ok(units.usedUp);
  }
});
