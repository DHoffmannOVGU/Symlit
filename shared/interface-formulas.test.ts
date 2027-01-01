import assert from "node:assert/strict";
import test from "node:test";
import { balanceOf } from "./balance-spaces";
import { interfaceTypeIds } from "./interfaces";
import { linkRelationships, RelatedCalculator, relatedFormulaContext, type GraphAttribute, type MetaRelation, type RelatedGraph } from "./related-formula";
import { sameCalculation } from "./same-calculation";

/* What a part's formulas, rules and balance spaces read through its interfaces (#217). */

const number = (name: string, value: string): GraphAttribute => ({ id: name, name, type: "number", value, unit: "" });
const formula = (id: string, text: string): GraphAttribute => ({ id, name: id, type: "related", formula: text });
const element = (id: string, typeId: string, attributes: GraphAttribute[] = []) => ({ id, name: id, type: typeId, typeId, kind: "part", attributes });
const line = (id: string, source: string, name: string, target: string, kind = "association", attributes: GraphAttribute[] = []) => ({ id, source, target, name, kind, attributes });
const interfaceTypes = interfaceTypeIds([{ id: "cable", type: "interfacedef" }, { id: "socket", type: "interfacedef" }, { id: "charger", type: "partdef" }]);

/** A charger with two cables, each charging a bus by its socket; it also feeds the first bus's heater straight. */
const depot = (formulas: GraphAttribute[] = [], more: RelatedGraph["relationships"] = []): RelatedGraph => ({
  interfaceTypes,
  elements: [
    element("Charger", "charger", [number("power", "300"), ...formulas]),
    element("Cable 1", "cable", [formula("socket rating", 'sum([rating] of "charges")'), formula("buses", 'count(of "charges")')]),
    element("Cable 2", "cable"),
    element("Bus 1", "bus", [number("battery", "200"), formula("charged with", 'sum([power] of incoming "charges")')]),
    element("Bus 2", "bus", [number("battery", "350")]),
    element("Socket 1", "socket", [number("rating", "150")]),
    element("Socket 2", "socket", [number("rating", "120")]),
  ],
  relationships: [
    line("h1", "Charger", "has", "Cable 1", "composition"),
    line("h2", "Charger", "has", "Cable 2", "composition"),
    line("h3", "Bus 1", "has", "Socket 1", "composition"),
    line("h4", "Bus 2", "has", "Socket 2", "composition"),
    line("c1", "Cable 1", "charges", "Socket 1", "association", [number("current", "40")]),
    line("c2", "Cable 2", "charges", "Socket 2", "association", [number("current", "60")]),
    ...more,
  ],
});
const valueOf = (graph: RelatedGraph, id: string, attribute: string) => new RelatedCalculator(graph).value(id, attribute);

test("a part's formula reads the parts its interfaces connect it to, and the relationship's values", () => {
  const graph = depot([
    formula("batteries", 'sum([battery] of "charges")'),
    formula("amps", 'sum([current] of "charges")'),
    formula("buses", 'count(of "charges")'),
    formula("cables", 'count(of "has")'),
  ]);
  assert.equal(valueOf(graph, "Charger", "batteries"), 550);
  assert.equal(valueOf(graph, "Charger", "amps"), 100);
  assert.equal(valueOf(graph, "Charger", "buses"), 2);
  assert.equal(valueOf(graph, "Charger", "cables"), 2);
  assert.equal(valueOf(graph, "Bus 1", "charged with"), 300);
});

test("at the interface, the relationship leads to the interface at its other end", () => {
  assert.equal(valueOf(depot(), "Cable 1", "socket rating"), 150);
  assert.equal(valueOf(depot(), "Cable 1", "buses"), 1);
});

test("a part connected twice, by two cables or also straight, counts once", () => {
  const plain = (id: string, source: string, target: string) => line(id, source, "supplies", target);
  const graph = depot([formula("batteries", 'sum([battery] of "supplies")')], [plain("s1", "Cable 1", "Socket 1"), plain("s2", "Cable 2", "Socket 1"), plain("s3", "Charger", "Bus 1")]);
  assert.equal(valueOf(graph, "Charger", "batteries"), 200);
});

test("without the types known to be interfaces, nothing is read through", () => {
  const { interfaceTypes: _types, ...graph } = depot([formula("buses", 'count(of "charges")')]);
  assert.equal(valueOf(graph, "Charger", "buses"), 0);
  // So what was calculated before they are known does not hold after.
  assert.equal(sameCalculation(graph, { ...graph, interfaceTypes }), false);
});

const relation = (id: string, sourceTypeId: string, label: string, targetTypeId: string, edgeType = "association"): MetaRelation => ({ id, sourceTypeId, targetTypeId, label, edgeType });
const relations = [relation("m1", "charger", "has", "cable", "composition"), relation("m2", "bus", "has", "socket", "composition"), relation("m3", "cable", "charges", "socket")];

test("the formula editor knows the relationship for the part's type and element", () => {
  const linked = linkRelationships(depot(), relations, new Map());
  const context = relatedFormulaContext(linked, "Charger", [], undefined, [], { relations, parentMap: new Map(), typeId: "charger", interfaceTypes });
  assert.deepEqual(context.relationCandidates?.("charges", "outgoing"), ["m3"]);
  assert.deepEqual(context.relationCandidates?.("charges", "incoming"), []);
  assert.ok(context.relatedAttributes?.({ relationship: "charges", direction: "outgoing" }).some(({ name }) => name === "battery"));
  const fresh = relatedFormulaContext(null, "x", [], undefined, [], { relations, parentMap: new Map(), typeId: "bus", interfaceTypes });
  assert.deepEqual(fresh.relationCandidates?.("charges", "incoming"), ["m3"]);
});

test("what crosses the edge of a balance space at an interface crosses at its part", () => {
  const space = { id: "s", name: "Yard", members: ["Charger"], quantities: [{ attribute: "current" }] };
  const { quantities } = balanceOf(space as never, depot());
  assert.deepEqual(
    quantities[0].crossings.map(({ direction, inside, outside, value }) => [direction, inside, outside, value]),
    [["out", "Charger", "Bus 1", 40], ["out", "Charger", "Bus 2", 60]],
  );
  // All of it inside: nothing crosses.
  const whole = balanceOf({ ...space, members: ["Charger", "Bus 1", "Bus 2"] } as never, depot());
  assert.deepEqual(whole.quantities[0].crossings, []);
});

test("a quantity on a connection between interfaces is not taken for a part's that is left out (#656)", () => {
  const graph = depot([formula("batteries", 'sum([battery] * instances of "charges")')], [line("c3", "Cable 1", "charges", "Socket 2", "association", [number("quantity", "4")])]);
  const calculator = new RelatedCalculator(graph);
  assert.equal(calculator.uncountedQuantity("Bus 2"), undefined);
  assert.equal(calculator.explain("Charger", "batteries").explanations[0].uncounted, undefined);
});
