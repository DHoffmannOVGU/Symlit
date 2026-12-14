import assert from "node:assert/strict";
import test from "node:test";
import { isFormulaPending } from "./formula";
import {
  graphRelationshipOf,
  RelatedCalculator,
  relatedFormulaContext,
  storeRelatedFormula,
  type GraphAttribute,
  type GraphElement,
  type GraphRelationship,
  type RelatedGraph,
} from "./related-formula";
import { normalizeRelationship, quantityLabel, relationshipDataSchema, relationshipQuantity } from "./relationships";
import { ruleHolds } from "./rule-evaluation";
import { parseRuleCondition } from "./rule-text";

/*
 * Attributes on relationships, with the cases from the PPR metamodel review
 * that turn a link into a class only to carry data.
 */

const number = (name: string, value: string, id = name): GraphAttribute => ({ id, name, type: "number", value });
const related = (name: string, formula: string): GraphAttribute => ({ id: name, name, type: "related", formula, value: "" });
const element = (id: string, type: string, attributes: GraphAttribute[] = []): GraphElement => ({ id, name: id, type, attributes });
const link = (source: string, target: string, name: string, attributes?: GraphAttribute[]): GraphRelationship => ({
  id: `${source}-${target}`,
  source,
  target,
  name,
  ...(attributes ? { attributes } : {}),
});

const calc = (graph: RelatedGraph, id: string, formula: string) => {
  graph.elements.find((candidate) => candidate.id === id)!.attributes.push(related("result", formula));
  return new RelatedCalculator(graph).value(id, "result");
};

test("an aggregate reads the attributes of the relationships it follows (Meixner 2021: cost on comesFrom)", () => {
  const graph = (): RelatedGraph => ({
    elements: [element("Assemble", "Process"), element("Screw", "Product"), element("Housing", "Product")],
    relationships: [
      link("Assemble", "Screw", "comesFrom", [number("cost", "2")]),
      link("Assemble", "Housing", "comesFrom", [number("cost", "5")]),
    ],
  });
  assert.equal(calc(graph(), "Assemble", 'sum([cost] of "comesFrom")'), 7);
  assert.equal(calc(graph(), "Assemble", 'min([cost] of "comesFrom")'), 2);
  assert.equal(calc(graph(), "Assemble", 'count(of "comesFrom" where [cost] > 3)'), 1);
});

test("one term can mix the related element's attributes and the relationship's (quantity on the link)", () => {
  const graph: RelatedGraph = {
    elements: [
      element("Machine", "Assembly"),
      element("Screw", "Part", [number("mass", "0.01")]),
      element("Frame", "Part", [number("mass", "4")]),
    ],
    relationships: [
      link("Machine", "Screw", "consists of", [number("quantity", "12")]),
      link("Machine", "Frame", "consists of", [number("quantity", "1")]),
    ],
  };
  assert.equal(calc(graph, "Machine", 'sum([quantity] * [mass] of "consists of")'), 4.12);
});

test("one element stands for many through the quantity on its link: totals multiply, sum([quantity]) counts them (#49)", () => {
  const graph = (): RelatedGraph => ({
    elements: [element("Hornsea 2", "Wind farm"), element("SG 8.0-167", "Turbine", [number("rated power", "8")])],
    relationships: [link("Hornsea 2", "SG 8.0-167", "consists of", [number("quantity", "165")])],
  });
  assert.equal(calc(graph(), "Hornsea 2", 'sum([quantity] * [rated power] of "consists of")'), 1320);
  assert.equal(calc(graph(), "Hornsea 2", 'sum([quantity] of "consists of")'), 165);
});

test("the line shows a relationship's quantity as ×N (#49)", () => {
  const withQuantity = (value: unknown, name = "quantity") => ({ attributes: [{ id: "q", name, type: "number", value }] });
  assert.equal(relationshipQuantity(withQuantity("165")), 165);
  assert.equal(relationshipQuantity(withQuantity(" 2.5 ")), 2.5);
  assert.equal(relationshipQuantity(withQuantity(12)), 12);
  assert.equal(relationshipQuantity(withQuantity("165", "Quantity ")), 165);
  assert.equal(relationshipQuantity(withQuantity("")), undefined);
  assert.equal(relationshipQuantity(withQuantity("about 165")), undefined);
  assert.equal(relationshipQuantity(withQuantity("165", "count")), undefined);
  assert.equal(relationshipQuantity({}), undefined);
  assert.equal(relationshipQuantity(undefined), undefined);
  assert.equal(quantityLabel(165), "×165");
  assert.equal(quantityLabel(1200), "×1,200");
});

test("the element's own attribute comes before the relationship's of the same name", () => {
  const graph: RelatedGraph = {
    elements: [element("A", "T"), element("B", "T", [number("weight", "3")]), element("C", "T")],
    relationships: [link("A", "B", "uses", [number("weight", "100")]), link("A", "C", "uses", [number("weight", "10")])],
  };
  assert.equal(calc(graph, "A", 'sum([weight] of "uses")'), 13);
});

test("a stored reference by id reaches the relationship's attribute, even when the element has one of that name", () => {
  const graph: RelatedGraph = {
    elements: [element("A", "T"), element("B", "T", [number("weight", "3", "w-element")])],
    relationships: [link("A", "B", "uses", [number("weight", "100", "w-link")])],
  };
  assert.equal(calc(graph, "A", 'sum([attr:w-link] of "uses")'), 100);
});

test("a relationship's Derived Formula is calculated per relationship (Kathrein 2019: sprayer-to-cake distance)", () => {
  const distance = (dx: string, dy: string): GraphAttribute[] => [
    number("dx", dx),
    number("dy", dy),
    { id: "distance", name: "distance", type: "derived", formula: "[attr:dx] + [attr:dy]", value: "" },
  ];
  const graph = (): RelatedGraph => ({
    elements: [element("Cake", "Product"), element("Sprayer 1", "Resource"), element("Sprayer 2", "Resource")],
    relationships: [link("Sprayer 1", "Cake", "sprays", distance("10", "5")), link("Sprayer 2", "Cake", "sprays", distance("40", "2"))],
  });
  // Both relationships carry the attribute under the same id (copied from the metamodel relationship);
  // each is calculated with its own values.
  assert.equal(calc(graph(), "Cake", 'max([distance] of incoming "sprays")'), 42);
  assert.equal(calc(graph(), "Cake", 'min([distance] of incoming "sprays")'), 15);
});

test("a relationship without a value makes the aggregate wait, as an element without one does", () => {
  const graph: RelatedGraph = {
    elements: [element("A", "T"), element("B", "T")],
    relationships: [link("A", "B", "uses", [number("cost", "")])],
  };
  assert.throws(() => calc(graph, "A", 'sum([cost] of "uses")'), (error) => isFormulaPending(error));
});

test("rules check relationship attributes (Hoffmann 2024: fulfilment degree of skill-resource links)", () => {
  const graph: RelatedGraph = {
    elements: [element("Gripping", "Skill"), element("Welding", "Skill"), element("Robot", "Resource"), element("Cell", "Resource")],
    relationships: [
      link("Gripping", "Robot", "is provided by", [number("fulfilment degree", "0.9")]),
      link("Welding", "Robot", "is provided by", [number("fulfilment degree", "0.4")]),
      link("Welding", "Cell", "is provided by", [number("fulfilment degree", "0.6")]),
    ],
  };
  const calculator = new RelatedCalculator(graph);
  const condition = parseRuleCondition('any of "is provided by" where [fulfilment degree] >= 0.8');
  const holds = (id: string) => ruleHolds(condition, calculator.element(id)!, calculator);
  assert.equal(holds("Gripping"), true);
  assert.equal(holds("Welding"), false);
  const all = parseRuleCondition('all of "is provided by" have [fulfilment degree] > 0.5');
  assert.equal(ruleHolds(all, calculator.element("Welding")!, calculator), false);
  assert.equal(ruleHolds(all, calculator.element("Gripping")!, calculator), true);
});

test("relationship attributes come from the stored relationship and pass the server's check", () => {
  const data = {
    label: "comesFrom",
    relationId: "rel-1",
    attributes: [{ id: "cost", name: "cost", type: "number", value: "4", unit: "EUR" }],
  };
  assert.deepEqual(graphRelationshipOf({ id: "e1", source: "a", target: "b", edgeType: "association", data }).attributes, data.attributes);
  assert.equal(graphRelationshipOf({ source: "a", target: "b", data: { label: "x", attributes: [] } }).attributes, undefined);
  assert.equal(relationshipDataSchema.safeParse(normalizeRelationship({ edgeType: "association", data }).data).success, true);
  assert.equal(relationshipDataSchema.safeParse({ attributes: [{ name: "no id" }] }).success, false);
});

test("a formula is stored with the id of the relationship attribute it names", () => {
  // In a metamodel: a type's formula over its relationships, whose attributes define cost.
  const graph: RelatedGraph = {
    elements: [element("Process", "Process"), element("Product", "Product")],
    relationships: [link("Process", "Product", "comesFrom", [number("cost", "", "cost-def")])],
  };
  const own: GraphAttribute[] = [related("input cost", "")];
  const context = relatedFormulaContext(graph, "Process", own, "input cost");
  assert.equal(storeRelatedFormula('sum([cost] of "comesFrom")', context), 'sum([attr:cost-def] of "comesFrom")');
});
