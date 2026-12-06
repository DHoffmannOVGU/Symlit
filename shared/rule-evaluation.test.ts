import assert from "node:assert/strict";
import test from "node:test";
import { RelatedCalculator, type GraphAttribute, type GraphElement, type RelatedGraph } from "./related-formula";
import { ruleHolds } from "./rule-evaluation";
import { parseRuleCondition, printRuleCondition } from "./rule-text";

const number = (name: string, value: string): GraphAttribute => ({ id: `a-${name}`, name, type: "number", value });
const text = (name: string, value: string): GraphAttribute => ({ id: `a-${name}`, name, type: "text", value });
const element = (id: string, type: string, attributes: GraphAttribute[] = [], extra: Partial<GraphElement> = {}): GraphElement => ({
  id,
  name: id,
  type,
  attributes,
  ...extra,
});

/**
 * A plant in the shape of the PPR papers: a work cell with two screwdrivers
 * and a robot, the processes they execute, and the products those take in.
 */
const plant = (): RelatedGraph => ({
  elements: [
    element("Work Cell 3", "Work Cell", [number("budget", "100")]),
    element("Work Cell 4", "Work Cell"),
    element("SDriver1", "Screwdriver", [number("cost", "40"), text("status", "released"), number("torque", "5"), number("max torque", "8")]),
    element("SDriver2", "Screwdriver", [number("cost", ""), text("status", "draft"), number("torque", "9"), number("max torque", "8")]),
    element("Robot1", "Robot", [number("cost", "70"), text("status", "released"), { id: "a-double", name: "double cost", type: "derived", formula: "[cost] * 2", value: "" }]),
    element("Screw", "Process", [number("duration", "4")]),
    element("Insert", "Process", [number("duration", "2")]),
    element("Idle", "Process"),
    element("SwR", "Product", [number("mass", "3")]),
    element("Bolt", "Product", [number("mass", "1")]),
  ],
  relationships: [
    { source: "Work Cell 3", target: "SDriver1", name: "children" },
    { source: "Work Cell 3", target: "SDriver2", name: "children" },
    { source: "Work Cell 3", target: "Robot1", name: "children", relationId: "edge-children" },
    // The same relationship drawn in a second diagram counts once.
    { source: "Work Cell 3", target: "Robot1", name: "Children", relationId: "edge-children" },
    // A relationship of an element with itself is left out.
    { source: "Work Cell 3", target: "Work Cell 3", name: "children" },
    { source: "SDriver1", target: "Screw", name: "executes" },
    { source: "Robot1", target: "Insert", name: "executes" },
    { source: "SwR", target: "Screw", name: "input" },
    { source: "Bolt", target: "Insert", name: "input" },
  ],
});

const checker = (graph: RelatedGraph = plant()) => {
  const calculator = new RelatedCalculator(graph);
  return (condition: string, id: string) =>
    ruleHolds(parseRuleCondition(condition), graph.elements.find((candidate) => candidate.id === id)!, calculator);
};

test("one step: any, all and none of the related elements", () => {
  const holds = checker();
  assert.equal(holds('any of "children"', "Work Cell 3"), true);
  assert.equal(holds('any of "children"', "Work Cell 4"), false);
  assert.equal(holds('none of "children"', "Work Cell 4"), true);
  assert.equal(holds('none of "children"', "Work Cell 3"), false);
  assert.equal(holds('any of "children" has [status] = "draft"', "Work Cell 3"), true);
  assert.equal(holds('all of "children" have [status] = "released"', "Work Cell 3"), false);
  assert.equal(holds('none of "children" has [status] = "scrapped"', "Work Cell 3"), true);
  // "all" needs at least one related element, also after "where".
  assert.equal(holds('all of "children" have [status] = "released"', "Work Cell 4"), false);
  assert.equal(holds('all of "children" where type = "Conveyor" have [status] = "released"', "Work Cell 3"), false);
  // The other words for the same.
  assert.equal(holds('some of "children" has [status] = "draft"', "Work Cell 3"), true);
  assert.equal(holds('every of "children" has [cost] is set', "Work Cell 3"), false);
  assert.equal(holds('no of "children" has [status] = "scrapped"', "Work Cell 3"), true);
});

test("one step: where keeps, has checks", () => {
  const holds = checker();
  assert.equal(holds('all of "children" where type = "Robot" have [status] = "released"', "Work Cell 3"), true);
  assert.equal(holds('all of "children" where type = "Screwdriver" have [status] = "released"', "Work Cell 3"), false);
  assert.equal(holds('any of "children" where type = "Screwdriver"', "Work Cell 3"), true);
  assert.equal(holds('none of "children" where type = "Screwdriver" has [cost] > 50', "Work Cell 3"), true);
  assert.equal(holds('any of "children" where (type = "Robot" or type = "Screwdriver") has ([cost] > 50 and [status] = "released")', "Work Cell 3"), true);
  assert.equal(holds('any of "children" where type = "Screwdriver" has ([cost] > 50 and [status] = "released")', "Work Cell 3"), false);
  // One named element.
  assert.equal(holds('any of "children" where name = "SDriver1"', "Work Cell 3"), true);
  assert.equal(holds('any of "children" where name = "SDriver3"', "Work Cell 3"), false);
  assert.equal(holds('any of "children" where name contains "driver"', "Work Cell 3"), true);
  // "and" after the phrase is about the element itself again.
  assert.equal(holds('any of "children" has [cost] > 50 and [budget] >= 100', "Work Cell 3"), true);
  assert.equal(holds('any of "children" has [cost] > 50 and [budget] > 100', "Work Cell 3"), false);
});

test("one step: directions, any relationship, names and ids", () => {
  const holds = checker();
  assert.equal(holds('any of incoming "children"', "SDriver1"), true);
  assert.equal(holds('any of "children"', "SDriver1"), false);
  assert.equal(holds('any of outgoing "executes"', "SDriver1"), true);
  assert.equal(holds('any of incoming "executes" where type = "Robot"', "Insert"), true);
  assert.equal(holds('none of incoming "executes"', "Idle"), true);
  assert.equal(holds('any of all where type = "Work Cell"', "SDriver1"), true);
  assert.equal(holds('any of all outgoing where type = "Work Cell"', "SDriver1"), false);
  assert.equal(holds('any of all incoming where type = "Product"', "Screw"), true);
  // A relationship's name is read without regard to case, or it is named by its id.
  assert.equal(holds('any of "CHILDREN"', "Work Cell 3"), true);
  assert.equal(holds('any of "rel:edge-children" where type = "Robot"', "Work Cell 3"), true);
  assert.equal(holds('any of "rel:edge-children" where type = "Screwdriver"', "Work Cell 3"), false);
});

test("one step: values of the related elements", () => {
  const holds = checker();
  // Without the attribute, only "is not set" holds.
  assert.equal(holds('any of "executes" has [cost] < 100', "SDriver1"), false);
  assert.equal(holds('any of "executes" has [cost] is not set', "SDriver1"), true);
  // An attribute without a value is not set.
  assert.equal(holds('any of "children" has [cost] is not set', "Work Cell 3"), true);
  assert.equal(holds('all of "children" have [cost] is set', "Work Cell 3"), false);
  // Calculated attributes are calculated.
  assert.equal(holds('any of "children" has [double cost] = 140', "Work Cell 3"), true);
  assert.equal(holds('any of "children" has [double cost] > 140', "Work Cell 3"), false);
});

test("one step: counting and adding up", () => {
  const holds = checker();
  // The same relationship in two diagrams, and one to the element itself, do not add elements.
  assert.equal(holds('count(of "children") = 3', "Work Cell 3"), true);
  assert.equal(holds('count(of "children" where type = "Screwdriver") = 2', "Work Cell 3"), true);
  assert.equal(holds('count(of "children" where [cost] is set) = 2', "Work Cell 3"), true);
  assert.equal(holds('count(of "children") = 0', "Work Cell 4"), true);
  // One value is missing: the sum is not known, and nothing compares with it.
  assert.equal(holds('sum([cost] of "children") > 1', "Work Cell 3"), false);
  assert.equal(holds('sum([cost] of "children") is not set', "Work Cell 3"), true);
  assert.equal(holds('sum([cost] of "children" where [cost] is set) = 110', "Work Cell 3"), true);
  assert.equal(holds('sum([cost] of "children" where [cost] is set) > [budget]', "Work Cell 3"), true);
  assert.equal(holds('max([duration] of "executes") <= 4', "SDriver1"), true);
});

test("one step: phrases print as they were written", () => {
  for (const condition of [
    'any of "children"',
    'none of incoming "executes"',
    'any of all where type = "Work Cell"',
    'all of all incoming have [status] = "released"',
    'any of "children" where name = "SDriver1"',
    'all of "children" where type = "Robot" have [status] = "released"',
    'any of "children" where (type = "Robot" or type = "Screwdriver") has ([cost] > 50 and [status] = "released")',
    'any of "children" has ([a] = 1 or [b] = 2 and [c] = 3)',
    'any of "children" has [cost] is not set',
    'any of "children" has [flag] is true',
    'any of "children" has [code] = "0.50"',
    'any of "children" has [delta] > -3',
    'any of "children" has [flag] = yes',
    'any of "children" has name contains "driver" and [budget] > 1',
    'not any of "children" where type = "Robot"',
  ]) {
    assert.equal(printRuleCondition(parseRuleCondition(condition)), condition, condition);
  }
});
