import assert from "node:assert/strict";
import test from "node:test";
import { RelatedCalculator, type GraphAttribute, type RelatedGraph } from "./related-formula";
import { ruleBlockers, ruleHolds } from "./rule-evaluation";
import { parseRuleCondition } from "./rule-text";

// A comparison gives the same answer whether its sides are entered, written in the condition or calculated.

const attribute = (name: string, type: string, value: string): GraphAttribute => ({ id: name, name, type, value });
const derived = (name: string, formula: string): GraphAttribute => ({ id: name, name, type: "derived", formula, value: "" });
const attributes = [
  attribute("width", "number", "0.30"),
  attribute("limit", "number", "0.3"),
  attribute("version", "string", "1.10"),
  attribute("other version", "string", "1.1"),
  attribute("kind", "string", "tall"),
  attribute("none", "number", ""),
  attribute("third", "number", "0.3333333333"),
  derived("sum", "0.1 + 0.2"),
  derived("a third", "1 / 3"),
  derived("broken", "1 / 0"),
  derived("label", 'if([limit] > 0, "tall", "flat")'),
];
const graph = (extra: GraphAttribute[] = []): RelatedGraph => ({
  elements: [{ id: "E", name: "Beam", type: "Beam", attributes: [...attributes, ...extra] }],
  relationships: [],
});
const holds = (rule: string) => {
  const model = graph();
  return ruleHolds(parseRuleCondition(rule), model.elements[0], new RelatedCalculator(model));
};
const formula = (condition: string) => new RelatedCalculator(graph([derived("result", `if(${condition}, "yes", "no")`)])).value("E", "result");

test("a number equals the same number written differently, in rules and in formulas", () => {
  for (const same of ["[width] = 0.3", "0.3 = [width]", "[width] = [limit]", "[width] = 0.30", "[width] = [sum]", "[sum] = [limit]", "[width] * 1 = [limit]", '[width] = "0.3"']) {
    assert.equal(holds(same), true, same);
    assert.equal(formula(same), "yes", same);
    const different = same.replace(" = ", " != ");
    assert.equal(holds(different), false, different);
    assert.equal(formula(different), "no", different);
  }
  assert.equal(holds("[width] = 0.31"), false);
});

test("two texts stay texts, also when they look like numbers", () => {
  assert.equal(holds("[version] = [other version]"), false);
  assert.equal(holds('[version] = "1.1"'), false);
  assert.equal(holds('[version] = "1.10"'), true);
});

test("a calculated number is compared as it is shown, from an attribute or written in the condition", () => {
  for (const calculated of ["[a third]", "1 / 3", "[a third] * 1"]) {
    assert.equal(holds(`${calculated} = 0.333333`), true, calculated);
    assert.equal(holds(`[third] = ${calculated}`), true, calculated);
    assert.equal(holds(`[third] > ${calculated}`), false, calculated);
  }
  // Entered numbers are compared as entered.
  assert.equal(holds("[third] = 0.333333"), false);
});

test("a text against a calculation: = and != have an answer, < and > have none", () => {
  assert.equal(holds("[kind] = [limit] * 2"), false);
  assert.equal(holds("[kind] != [limit] * 2"), true);
  assert.equal(formula("[kind] = [limit] * 2"), "no");
  assert.equal(holds("not [kind] > [limit] * 2"), false);
  assert.throws(() => formula("[kind] > [limit] * 2"), /"tall" is a text and cannot be compared by size with 0\.6/);
  assert.equal(holds("[kind] = [label]"), true);
});

test("an empty value and one that cannot be calculated: the same from an attribute and from a calculation", () => {
  for (const calculated of ["[sum]", "[limit] * 2"]) {
    assert.equal(holds(`[none] < ${calculated}`), false, calculated);
    assert.equal(holds(`[none] = ${calculated}`), false, calculated);
    assert.equal(holds(`[none] != ${calculated}`), true, calculated);
    assert.equal(holds(`${calculated} != [none]`), false, "nothing to compare with");
    assert.throws(() => formula(`[none] < ${calculated}`), /"none" of Beam has no value yet/);
    assert.throws(() => formula(`${calculated} = [none]`), /"none" of Beam has no value yet/);
  }
  const model = graph();
  for (const broken of ["[broken]", "1 / 0"]) {
    for (const rule of [`[limit] < ${broken}`, `not [limit] < ${broken}`, `[kind] = ${broken}`]) {
      const condition = parseRuleCondition(rule);
      assert.equal(ruleHolds(condition, model.elements[0], new RelatedCalculator(model)), false, rule);
      // Only what cannot be calculated is named, not the text on the other side.
      assert.equal(ruleBlockers(condition, model.elements[0], new RelatedCalculator(model)).length, 1, rule);
    }
    assert.equal(holds(`${broken} is set`), false);
    assert.equal(holds(`${broken} is not set`), true);
  }
});

test("a mistake on one side shows, also when a related element lacks what the other side reads", () => {
  const model = graph([{ id: "result", name: "result", type: "related", formula: 'count(of "has" where [size] = own [nothing])', value: "" }]);
  model.elements.push({ id: "P", name: "Part", type: "Part", attributes: [] });
  model.relationships.push({ source: "E", target: "P", name: "has" });
  assert.throws(() => new RelatedCalculator(model).value("E", "result"), /Unknown attribute "nothing"/);
});
