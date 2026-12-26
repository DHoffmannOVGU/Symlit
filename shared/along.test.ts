import assert from "node:assert/strict";
import test from "node:test";
import { uncountedElementIssues } from "./counted-elements";
import { printExpression, readCondition, readFormula } from "./expression";
import { unmatchedAggregateIssues } from "./model-validation";
import {
  displayRelatedFormula,
  RelatedCalculator,
  relatedFormulaContext,
  storeRelatedFormula,
  unlinkedRelatedReferences,
  type GraphAttribute,
  type GraphElement,
  type GraphRelationship,
  type RelatedGraph,
} from "./related-formula";
import { ruleHolds } from "./rule-evaluation";
import { builderFromRule, storeRuleCondition, type RuleTextContext } from "./rule-text";

const number = (name: string, value: string): GraphAttribute => ({ id: name, name, type: "number", value });
const element = (id: string, type: string, attributes: GraphAttribute[] = []): GraphElement => ({ id, name: id, type, attributes });
const link = (source: string, target: string, name = "feeds", rest: Partial<GraphRelationship> = {}): GraphRelationship => ({ source, target, name, ...rest });

/** Two sources feed a town through works, a reservoir and mains; the works reach the town two ways. */
const water = (): RelatedGraph => ({
  elements: [
    element("Lake", "Source", [number("nitrate", "12")]),
    element("Well", "Source", [number("nitrate", "61")]),
    element("Works", "Works"),
    element("Reservoir", "Reservoir"),
    element("Main", "Main"),
    element("Town", "Zone"),
    element("Farm", "Zone"),
  ],
  relationships: [
    link("Lake", "Works"),
    link("Well", "Works"),
    link("Works", "Reservoir"),
    link("Works", "Main"),
    link("Reservoir", "Town"),
    link("Main", "Town"),
    link("Lake", "Farm"),
    link("Town", "Farm", "is next to"),
  ],
});
const ring = (): RelatedGraph => ({
  elements: ["A", "B", "C"].map((id, index) => element(id, "Station", [number("depth", String(10 * (index + 1)))])),
  relationships: [link("A", "B"), link("B", "C"), link("C", "A")],
});
const calc = (graph: RelatedGraph, id: string, formula: string) => {
  graph.elements.find((candidate) => candidate.id === id)!.attributes.push({ id: "result", name: "result", type: "related", formula, value: "" });
  return new RelatedCalculator(graph).value(id, "result");
};
const holds = (graph: RelatedGraph, id: string, condition: string) => {
  const calculator = new RelatedCalculator(graph);
  return ruleHolds(readCondition(condition)!, calculator.element(id)!, calculator);
};

test("along takes the elements any number of steps away, each once", () => {
  assert.equal(calc(water(), "Lake", 'count(along "feeds")'), 5, "the works, its two ways, the town once, and the farm");
  assert.equal(calc(water(), "Town", 'count(along incoming "feeds")'), 5);
  assert.equal(calc(water(), "Town", 'max([nitrate] along incoming "feeds")'), 61);
  assert.equal(calc(water(), "Town", 'count(along incoming "feeds" where [nitrate] > 50)'), 1, "what has no nitrate is left out");
  assert.equal(calc(water(), "Farm", 'count(along incoming "feeds" where [nitrate] > 50)'), 0);
  assert.equal(calc(water(), "Farm", "count(along all incoming)"), 6, "over every relationship");
  assert.equal(calc(water(), "Town", 'count(along "feeds")'), 0, "nothing further on");
  assert.equal(calc(water(), "Works", 'list(name along "feeds")'), "Main, Reservoir, Town");
  assert.equal(calc(water(), "Town", 'count(along incoming "FEEDS" where type = "Source" and name != "Lake")'), 1);
});

test("along ends on a ring, and comes round to the element it starts from", () => {
  assert.equal(calc(ring(), "A", 'count(along "feeds")'), 3);
  assert.equal(calc(ring(), "A", 'sum([depth] along "feeds" where name != own name)'), 50);
  assert.ok(holds(ring(), "A", 'any along "feeds" has name = own name'), "which finds a ring");
  assert.ok(!holds(water(), "Works", 'any along "feeds" has name = own name'));
  const self: RelatedGraph = { elements: [element("A", "Step")], relationships: [link("A", "A")] };
  assert.equal(calc(self, "A", 'count(along "feeds")'), 1, 'as of "feeds" does');
});

test("a rule looks along a relationship with any, all and none", () => {
  assert.ok(holds(water(), "Town", 'any along incoming "feeds" has [nitrate] > 50'));
  assert.ok(!holds(water(), "Farm", 'any along incoming "feeds" has [nitrate] > 50'));
  assert.ok(holds(water(), "Farm", 'none along incoming "feeds" where type = "Works"'));
  assert.ok(holds(water(), "Town", 'all along incoming "feeds" where type = "Source" have [nitrate] < 100'));
  assert.ok(holds(water(), "Town", 'count(along incoming "feeds" where type = "Source") > 1'));
});

test("along reads back as it is written, and says what it cannot do", () => {
  for (const text of [
    'count(along "feeds")',
    'sum([mass] * 2 along incoming "feeds" where [mass] > 1)',
    "max([x] along all outgoing)",
    'sum(count(along "contains") of "consists of")',
    'share(sum([time]) <= 240 along "then")',
  ]) assert.equal(printExpression(readFormula(text, { related: true })), text);
  for (const text of ['any along "feeds" where type = "Source" has [nitrate] > 50', 'none along all incoming']) assert.equal(printExpression(readCondition(text)!), text);

  const refused = (text: string, message: RegExp) => assert.throws(() => readFormula(text, { related: true }), message, text);
  refused("count(along all)", /goes one way/);
  refused("count(along feeds)", /After "along" comes a relationship's name in quotes/);
  refused("sum(along \"feeds\")", /needs a value before "along"/);
  refused('sum(link [length] along "feeds")', /reads the relationship to the next element/);
  refused('sum([x] along "feeds" where link [length] > 1)', /reads the relationship to the next element/);
  refused('sum([x] of "a" along "b")', /follows one relationship only.*Follow one relationship here/);
  refused('sum([x] along "a" of "b")', /follows one relationship only.*Follow one relationship here/);
  assert.throws(() => readCondition('any along "feeds" has link [length] > 1'), /reads the relationship to the next element/);
  assert.throws(() => readFormula('count(along "feeds")'), /Related Formula/);
  // A link of an aggregate inside is that one's own.
  assert.doesNotThrow(() => readFormula('sum(sum(link [length] of "feeds") along "feeds")', { related: true }));
});

test("an attribute of the relationships on the way is not read as the element's", () => {
  const tracks = () => {
    const graph = ring();
    graph.relationships.forEach((relationship) => (relationship.attributes = [number("length", "5")]));
    return graph;
  };
  assert.equal(calc(tracks(), "A", 'count(along "feeds")'), 3, "relationships with values of their own do not count apart");
  const graph = tracks();
  assert.equal(calc(graph, "A", 'sum([length] along "feeds")'), 0);
  assert.match(unmatchedAggregateIssues(graph, new RelatedCalculator(graph), ["A"])[0].message, /has an attribute "length"/);
});

test("names after along stay names: the next step's relationship is not the one further on", () => {
  // Source feeds Works and Works feeds Zone are two relationships of the metamodel.
  const graph: RelatedGraph = {
    elements: [
      { ...element("Well", "Source", [{ ...number("nitrate", "61"), id: "n1" }]), typeId: "source" },
      { ...element("Works", "Works", [{ ...number("nitrate", "40"), id: "n2" }]), typeId: "works" },
      { ...element("Town", "Zone"), typeId: "zone" },
    ],
    relationships: [link("Well", "Works", "feeds", { kind: "association" }), link("Works", "Town", "feeds", { kind: "association" })],
  };
  const relations = [
    { id: "r1", label: "feeds", edgeType: "association", sourceTypeId: "source", targetTypeId: "works" },
    { id: "r2", label: "feeds", edgeType: "association", sourceTypeId: "works", targetTypeId: "zone" },
  ];
  const context = relatedFormulaContext(graph, "Town", [], undefined, [], { relations, parentMap: new Map(), typeId: "zone" });
  assert.equal(storeRelatedFormula('max([nitrate] of incoming "feeds")', context), 'max([attr:n2] of incoming "rel:r2")');
  const along = 'max([nitrate] along incoming "feeds")';
  assert.equal(storeRelatedFormula(along, context), along);
  assert.equal(displayRelatedFormula(along, context), along);
  assert.deepEqual(unlinkedRelatedReferences(along, context), ["[nitrate]", '"feeds"']);
  assert.equal(calc(graph, "Town", along), 61);

  const rules: RuleTextContext = {
    types: [{ value: "node:source", label: "Source" }],
    ownAttributes: [{ id: "limit", name: "limit" }],
    relatedAttributes: [{ id: "n1", name: "nitrate" }],
    relationCandidates: () => ["r2"],
    relationName: () => "feeds",
  };
  assert.equal(
    storeRuleCondition('any along incoming "feeds" where type = "Source" has [nitrate] > own [limit]', rules),
    'any along incoming "feeds" where type = "type:node:source" has [nitrate] > own [attr:limit]',
  );
});

test("the rules panel's lists do not show a phrase along a relationship as one step", () => {
  assert.ok(builderFromRule(readCondition('any of "feeds" has [nitrate] > 50')));
  assert.equal(builderFromRule(readCondition('any along "feeds" has [nitrate] > 50')), null);
});

test("Validate says that along takes a part once that stands for four", () => {
  const graph = (quantity: number): RelatedGraph => ({
    elements: [element("Car", "Car"), element("Axle", "Part", [number("mass", "20")]), element("Wheel", "Part", [number("mass", "8")])],
    relationships: [
      link("Car", "Axle", "consists of", { id: "1", kind: "composition" }),
      link("Car", "Wheel", "consists of", { id: "2", kind: "composition", attributes: [number("quantity", String(quantity))] }),
    ],
  });
  const issues = (quantity: number) => {
    const model = graph(quantity);
    assert.equal(calc(model, "Car", 'sum([mass] along "consists of")'), 28);
    return uncountedElementIssues(model, new RelatedCalculator(model), ["Car"]);
  };
  assert.deepEqual(issues(1), []);
  assert.equal(issues(4).length, 1);
  assert.match(issues(4)[0].message, /Wheel stands for ×4 in its whole, and is added up once.*"along" takes each element once/);
});

test("along a long chain in little time", () => {
  const size = 1000;
  const graph: RelatedGraph = {
    elements: Array.from({ length: size }, (_, index) => element(`S${index}`, "Segment", [number("length", "1"), { id: "rest", name: "rest", type: "related", formula: 'sum([length] along "then")', value: "" }])),
    relationships: Array.from({ length: size - 1 }, (_, index) => link(`S${index}`, `S${index + 1}`, "then")),
  };
  const calculator = new RelatedCalculator(graph);
  const start = performance.now();
  graph.elements.forEach(({ id }, index) => assert.equal(calculator.value(id, "rest"), size - 1 - index));
  const took = performance.now() - start;
  assert.ok(took < 10_000, `${Math.round(took)} ms`);
});
