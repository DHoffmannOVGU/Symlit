import assert from "node:assert/strict";
import test from "node:test";
import { invalidFormulaIssues } from "./model-validation";
import { RelatedCalculator, type GraphAttribute, type GraphElement, type RelatedGraph } from "./related-formula";
import { ruleHolds } from "./rule-evaluation";
import { parseRuleCondition } from "./rule-text";

// What formulas, conditions and rules calculate since they share one reader and
// one calculator: sentences one place read and another refused (#180, #181,
// #183, #216, #271, #272, #287) give the same answer wherever they stand.

const number = (name: string, value: string): GraphAttribute => ({ id: name, name, type: "number", value });
const text = (name: string, value: string): GraphAttribute => ({ id: name, name, type: "string", value });
const flag = (name: string, value: string): GraphAttribute => ({ id: name, name, type: "boolean", value });
const related = (name: string, formula: string): GraphAttribute => ({ id: name, name, type: "related", formula, value: "" });
const element = (id: string, type: string, attributes: GraphAttribute[] = []): GraphElement => ({ id, name: id, type, attributes });
const link = (source: string, target: string, name = "consists of") => ({ source, target, name });

/** A machine of a group (a boiler and a heater) and a pump. */
const machine = (): RelatedGraph => ({
  elements: [
    element("Machine", "Machine", [number("mass", "2"), text("kind", "big"), number("limit", "1.2"), flag("released", "true")]),
    element("Group", "Assembly", [number("mass", "1"), text("kind", "big"), flag("released", "false")]),
    element("Boiler", "Component", [number("mass", "3"), text("kind", "small")]),
    element("Heater", "Component", [number("mass", "0.5")]),
    element("Pump", "Pump", [number("mass", "1.5"), text("kind", "small"), flag("released", "true")]),
  ],
  relationships: [link("Machine", "Group"), link("Group", "Boiler"), link("Group", "Heater"), link("Machine", "Pump")],
});
const calc = (formula: string, id = "Machine", graph = machine()) => {
  graph.elements.find((candidate) => candidate.id === id)!.attributes.push(related("result", formula));
  return new RelatedCalculator(graph).value(id, "result");
};
const holds = (rule: string, id = "Machine", graph = machine()) =>
  ruleHolds(parseRuleCondition(rule), graph.elements.find((candidate) => candidate.id === id)!, new RelatedCalculator(graph));

test("own reads the formula's element inside what an aggregate adds up, also in if(…) (#287)", () => {
  // The group weighs 1 and the pump 1.5; the machine's limit is 1.2.
  assert.equal(calc('sum(if([mass] > own [limit], 1, 0) of "consists of")'), 1);
  assert.equal(calc('max([mass] - own [mass] of "consists of")'), -0.5);
  assert.equal(calc('sum([mass] of "consists of" where [mass] > own [mass] - 1)'), 1.5);
});

test("own stands on either side of a comparison, and both sides calculate (#181)", () => {
  assert.equal(calc('count(of "consists of" where own [kind] = [kind])'), 1);
  assert.equal(calc('count(of "consists of" where [kind] = own [kind])'), 1);
  // About the machine alone: every related element is kept, or none.
  assert.equal(calc('count(of "consists of" where own [kind] = "big")'), 2);
  assert.equal(calc('count(of "consists of" where own [kind] = "small")'), 0);
  assert.equal(calc('count(of "consists of" where [mass] * 2 > own [mass])'), 1);
  assert.equal(holds('any of "consists of" has [mass] * 2 > own [mass]'), true);
  assert.equal(holds('any of "consists of" has [mass] * 2 > own [mass] + 2'), false);
});

test("a condition calculates in if(…) as it does in a rule (#183, #216)", () => {
  assert.equal(calc('if(count(of "consists of" where [kind] = "small") > 0, [mass], 0)'), 2);
  assert.equal(calc("if(round([mass] / 3) > 0, 1, 0)"), 1);
  assert.equal(calc("if([mass] >= [limit], 1, 0)"), 1);
  assert.equal(holds("[mass] >= own [limit]"), true);
});

test("a yes/no attribute alone is a condition, and not turns any condition round (#272)", () => {
  assert.equal(calc("if([released], 4, 20)"), 4);
  assert.equal(calc("if([released], 4, 20)", "Group"), 20);
  assert.equal(calc("if(not [released], 4, 20)"), 20);
  assert.equal(holds("[released] and [mass] < 8"), true);
  assert.equal(holds("[released]", "Group"), false);
  assert.equal(calc('count(of "consists of" where [released])'), 1);
  assert.equal(calc('count(of "consists of" where not [kind] = "small")'), 1);
  assert.equal(holds('all of "consists of" has not [kind] = "tiny"'), true);
});

test("an element's name is a value: compared with this element's, and listed (#271)", () => {
  const graph = machine();
  graph.elements.push(element("Twin", "Machine"), { ...element("Other", "Machine"), name: "Machine" });
  graph.relationships.push(link("Machine", "Twin", "same as"), link("Machine", "Other", "same as"));
  assert.equal(calc('count(of "same as" where name = own name)', "Machine", graph), 1);
  assert.equal(calc('list(name of "consists of")'), "Group, Pump");
  assert.equal(calc('list([name] of "consists of")'), "Group, Pump");
});

test("an aggregate or a phrase inside another takes its step on each related element", () => {
  // The group consists of two parts, the pump of none.
  assert.equal(calc('sum(count(of "consists of") of "consists of")'), 2);
  assert.equal(calc('sum(sum([mass] of "consists of") of "consists of")'), 3.5);
  assert.equal(calc('count(of "consists of" where any of "consists of" has [mass] > 2)'), 1);
  assert.equal(calc('if(any of "consists of" has [mass] > 1, 1, 0)'), 1);
  assert.equal(holds('any of "consists of" where any of "consists of" has [mass] > 2'), true);
  assert.equal(holds('sum(count(of "consists of") of "consists of") = 2'), true);
});

test("share adds up what each step on a route gathers from its own related elements", () => {
  const graph: RelatedGraph = {
    elements: [
      element("Admit", "Step"),
      element("Treat", "Step"),
      element("Leave", "Step"),
      element("Form", "Task", [number("minutes", "10")]),
      element("Check", "Task", [number("minutes", "5")]),
      element("Surgery", "Task", [number("minutes", "20")]),
    ],
    relationships: [
      link("Admit", "Treat", "followed by"),
      link("Treat", "Leave", "followed by"),
      link("Admit", "Form", "has task"),
      link("Admit", "Check", "has task"),
      link("Treat", "Surgery", "has task"),
    ],
  };
  const share = (limit: number) => calc(`share(sum(sum([minutes] of "has task")) <= ${limit} along "followed by")`, "Admit", structuredClone(graph));
  // One route: 10 + 5, then 20, then nothing.
  assert.equal(share(35), 100);
  assert.equal(share(34), 0);
});

test("one step at a time: a path of two relationships is not read yet", () => {
  const issues = invalidFormulaIssues([element("Machine", "Machine", [related("deep", 'sum([mass] of "consists of" of "consists of")')])]);
  assert.equal(issues.length, 1);
  assert.match(issues[0].message, /one relationship only/);
});
