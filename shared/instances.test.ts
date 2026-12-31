import assert from "node:assert/strict";
import test from "node:test";
import { uncountedElementIssues } from "./counted-elements";
import { printExpression, readCondition, readFormula } from "./expression";
import { isFormulaPending } from "./formula";
import { formulaUnitIssues } from "./model-validation";
import { RelatedCalculator, type GraphAttribute, type GraphElement, type GraphRelationship } from "./related-formula";

/*
 * `instances`: how many an element stands for, by the quantities on the
 * relationships to its wholes, for sums over any other relationship (#316).
 */

const number = (name: string, value: string, unit = ""): GraphAttribute => ({ id: name, name, type: "number", value, unit });
const related = (name: string, formula: string, unit = ""): GraphAttribute => ({ id: name, name, type: "related", formula, value: "", unit });
const element = (id: string, ...attributes: GraphAttribute[]): GraphElement => ({ id, name: id, type: "Part", attributes });
const partOf = (whole: string, part: string, quantity?: string | GraphAttribute, kind = "composition"): GraphRelationship => ({
  id: `${whole}>${part}`,
  source: whole,
  target: part,
  name: "consists of",
  kind,
  attributes: quantity === undefined ? [] : [typeof quantity === "string" ? number("quantity", quantity) : quantity],
});
const cools = (source: string, target: string): GraphRelationship => ({ id: `${source}-${target}`, source, target, name: "cools", kind: "association" });

const LOOP = 'sum([power] * instances of "cools")';
/** JUPITER's cooling loop (run 22): two kinds of rack, 116 and 9 of them. */
const jupiter = (formula: string, more: { elements?: GraphElement[]; relationships?: GraphRelationship[] } = {}) => ({
  elements: [
    element("System"),
    element("Rack A", number("power", "122", "kW")),
    element("Rack B", number("power", "123", "kW")),
    element("Loop", related("heat", formula, "kW")),
    ...(more.elements ?? []),
  ],
  relationships: [partOf("System", "Rack A", "116"), partOf("System", "Rack B", "9"), cools("Loop", "Rack A"), cools("Loop", "Rack B"), ...(more.relationships ?? [])],
});

const instances = (relationships: GraphRelationship[], id: string) => {
  const ids = Array.from(new Set([id, ...relationships.flatMap(({ source, target }) => [source, target])]));
  return new RelatedCalculator({ elements: ids.map((one) => element(one)), relationships }).instancesOf(id);
};

test("a sum over any relationship can count how many each element stands for", () => {
  assert.equal(new RelatedCalculator(jupiter('sum([power] of "cools")')).value("Loop", "heat"), 245);
  const calculator = new RelatedCalculator(jupiter(LOOP));
  assert.equal(calculator.value("Loop", "heat"), 122 * 116 + 123 * 9);
  assert.deepEqual(calculator.explain("Loop", "heat").explanations[0].used, ["Rack A ×116", "Rack B ×9"]);
  assert.equal(new RelatedCalculator(jupiter('sum(instances of "cools")')).value("Loop", "heat"), 125);
  assert.equal(new RelatedCalculator(jupiter('count(of "cools" where instances > 100)')).value("Loop", "heat"), 1);
});

test("quantities multiply down the levels and add up over several wholes", () => {
  assert.equal(instances([], "Alone"), 1);
  assert.equal(instances([partOf("Car", "Axle", "2"), partOf("Axle", "Wheel", "2")], "Wheel"), 4);
  assert.equal(instances([partOf("Car", "Axle", "2"), partOf("Axle", "Wheel")], "Wheel"), 2);
  assert.equal(instances([partOf("A", "Bolt", "3"), partOf("B", "Bolt", "2", "aggregation")], "Bolt"), 5);
  // Through both ways to the same top: 2 × 3 + 4 × 1.
  const diamond = [partOf("Top", "A", "2"), partOf("Top", "B", "4"), partOf("A", "Bolt", "3"), partOf("B", "Bolt", "1")];
  assert.equal(instances(diamond, "Bolt"), 10);
  // A quantity on a relationship that does not lead to a part is not how many there are.
  assert.equal(instances([{ ...partOf("Loop", "Rack", "5"), kind: "association" }], "Rack"), 1);
});

test("a relationship shown in two diagrams counts once", () => {
  const once = partOf("System", "Rack", "4");
  assert.equal(instances([{ ...once, key: "r" }, { ...once, id: "copy", key: "r" }], "Rack"), 4);
});

test("a calculated quantity counts", () => {
  const relationships = [partOf("System", "Rack", related("quantity", "source [rows] * 10"))];
  const elements = [element("System", number("rows", "3")), element("Rack")];
  assert.equal(new RelatedCalculator({ elements, relationships }).instancesOf("Rack"), 30);
});

test("many levels with many ways between them are still counted at once", () => {
  const relationships: GraphRelationship[] = [];
  for (let level = 0; level < 40; level += 1) {
    for (const from of ["a", "b"]) for (const to of ["a", "b"]) relationships.push(partOf(`${from}${level}`, `${to}${level + 1}`, "1"));
  }
  assert.equal(instances(relationships, "a40"), 2 ** 40);
});

test("where it cannot be told there is no value, and Validate says why", () => {
  // One floor that two towers share, or one in each?
  assert.throws(() => instances([partOf("Tower 1", "Garage"), partOf("Tower 2", "Garage")], "Garage"), /Garage is a part of Tower 1 and Tower 2, .*Give each of these relationships a quantity/);
  assert.throws(() => instances([partOf("Tower 1", "Garage", "1"), partOf("Tower 2", "Garage")], "Garage"), /Give each/);
  assert.throws(() => instances([partOf("A", "B", "2"), partOf("B", "A", "2")], "A"), /part of itself/);
  assert.throws(() => instances([partOf("System", "Rack", "")], "Rack"), (error) => isFormulaPending(error));

  const shared = jupiter(LOOP, { elements: [element("Hall")], relationships: [partOf("Hall", "Rack A")] });
  const [problem] = new RelatedCalculator(shared).formulaLoopProblems(["Loop"]);
  assert.match(problem.message, /"heat" cannot be calculated: Rack A is a part of System and Hall/);
});

test("own instances is how many the formula's own element stands for", () => {
  // Each of 10 racks has a pump that cools its 4 boards.
  const elements = [element("Hall"), element("Rack"), element("Board", number("power", "50")), element("Pump", related("each", `${LOOP} / own instances`))];
  const relationships = [partOf("Hall", "Rack", "10"), partOf("Rack", "Board", "4"), partOf("Rack", "Pump"), cools("Pump", "Board")];
  assert.equal(new RelatedCalculator({ elements, relationships }).value("Pump", "each"), 200);
});

test("it reads wherever related elements do, and prints as it is written", () => {
  for (const text of [LOOP, 'own instances * [mass]', 'count(of "cools" where instances > own instances)']) {
    assert.equal(printExpression(readFormula(text, { related: true })), text);
  }
  const calculator = new RelatedCalculator(jupiter(LOOP));
  const holds = (id: string, rule: string) => calculator.meets(calculator.element(id)!, readCondition(rule)!);
  assert.equal(holds("Rack A", "instances > 100"), true);
  assert.equal(holds("Rack B", "instances > 100"), false);
  assert.equal(holds("Loop", 'any of "cools" has instances = 9'), true);
  assert.throws(() => readFormula("[mass] * instances"), /Related Formula/);
  // An attribute of that name stays an attribute.
  const named = jupiter('sum([instances] of "cools")');
  named.elements[1].attributes.push(number("instances", "7"));
  assert.equal(new RelatedCalculator(named).value("Loop", "heat"), 7);
});

/** The house of #656: ×12 rooms with ×2 heaters each, and a circuit that feeds the heaters. */
const house = (roomKind: string, heaterKind: string, feeds?: string) => ({
  elements: [element("House"), element("Room"), element("Heater", number("watts", "750", "W")), element("Circuit", related("load", "sum([watts] * instances of all)", "W"))],
  relationships: [
    partOf("House", "Room", "12", roomKind),
    partOf("Room", "Heater", "2", heaterKind),
    partOf("Circuit", "Heater", feeds, "association"),
  ],
});

test("a quantity that is left out because its relationship is no composition is named (#656)", () => {
  const said = (graph: ReturnType<typeof house>) => {
    const calculator = new RelatedCalculator(graph);
    const { uncounted } = calculator.explain("Circuit", "load").explanations[0];
    const issues = uncountedElementIssues(graph, calculator, ["Circuit"]).map(({ message }) => message);
    assert.equal(issues.length, uncounted ? 1 : 0);
    if (uncounted) assert.ok(issues[0].includes(uncounted), issues[0]);
    return uncounted;
  };
  assert.equal(new RelatedCalculator(house("association", "association")).value("Circuit", "load"), 750);
  assert.equal(
    said(house("association", "association")),
    "×2 from Room to Heater is not counted, because the relationship is an association. If Heater is a part of Room, make it a composition",
  );
  // Further up, too.
  assert.match(said(house("dependency", "composition"))!, /^×12 from House to Room is not counted, because the relationship is a dependency/);
  assert.equal(said(house("composition", "aggregation")), undefined);
  assert.equal(new RelatedCalculator(house("composition", "aggregation")).value("Circuit", "load"), 18000);
  // A quantity on the relationship the formula itself follows is there for it to read.
  assert.equal(said(house("composition", "composition", "3")), undefined);
  // Where a composition says how many there are, another relationship's quantity is about something else.
  const elsewhere = house("composition", "composition");
  elsewhere.elements.push(element("Supplier"));
  elsewhere.relationships.push(partOf("Supplier", "Heater", "24", "association"));
  assert.equal(said(elsewhere), undefined);
});

test("Validate offers it for a sum that counts such an element once, and is content with it", () => {
  const issues = (formula: string) => {
    const graph = jupiter(formula);
    const calculator = new RelatedCalculator(graph);
    return [...uncountedElementIssues(graph, calculator, ["Loop"]), ...formulaUnitIssues(calculator, ["Loop"])].map(({ message }) => message);
  };
  assert.deepEqual(issues('sum([power] of "cools")'), [
    '"heat" of Loop may be too small: Rack A stands for ×116 in its whole, and is added up once. If it means all of them, multiply by how many there are: sum([power] * instances of "cools"). Formula: sum([power] of "cools")',
  ]);
  assert.deepEqual(issues(LOOP), []);
});
