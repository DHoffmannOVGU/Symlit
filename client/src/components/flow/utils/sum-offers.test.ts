import assert from "node:assert/strict";
import test from "node:test";
import { RelatedCalculator, graphElementOf, graphRelationshipOf } from "@shared/related-formula";
import type { DiagramEdge, DiagramNode, NodeAttribute } from "../types";
import { sumOffers } from "./sum-offers";

const number = (name: string, value = "1", more: Partial<NodeAttribute> = {}) => ({ id: `id-${name}-${value}`, name, value, unit: "g", type: "number", ...more }) as NodeAttribute;
const part = (id: string, ...attributes: NodeAttribute[]) => ({ id, type: "part", position: { x: 0, y: 0 }, data: { label: id, attributes } }) as DiagramNode;
const line = (source: string, target: string, label = "", quantity = "") =>
  ({
    id: `${source}-${target}`,
    source,
    target,
    type: "association",
    data: { edgeType: "association", ...(label ? { label } : {}), ...(quantity ? { attributes: [{ id: "q", name: "quantity", type: "number", value: quantity }] } : {}) },
  }) as unknown as DiagramEdge;
const dishes = [part("Soup", number("protein", "12")), part("Cod", number("protein", "34")), part("Yoghurt", number("protein", "6"))];
const formulas = (own: NodeAttribute[], nodes: DiagramNode[], edges: DiagramEdge[]) => sumOffers("Lunch", own, nodes, edges).map(({ formula }) => formula);

const totalOf = (formula: string, nodes: DiagramNode[], edges: DiagramEdge[]) => {
  const lunch = part("Lunch", { id: "total", name: "total", type: "related", value: "", unit: "", formula });
  const calculator = new RelatedCalculator({ elements: [lunch, ...nodes].map(graphElementOf), relationships: edges.map((edge) => graphRelationshipOf({ ...edge, edgeType: edge.type })) });
  return calculator.explain("Lunch", "total").value;
};

test("lines without a name are added up, whichever way they are drawn", () => {
  const ways: Array<[DiagramEdge[], string]> = [
    [[line("Lunch", "Soup"), line("Lunch", "Cod"), line("Lunch", "Yoghurt")], "sum([protein] of all outgoing)"],
    [[line("Soup", "Lunch"), line("Cod", "Lunch"), line("Yoghurt", "Lunch")], "sum([protein] of all incoming)"],
    [[line("Lunch", "Soup"), line("Lunch", "Cod"), line("Yoghurt", "Lunch")], "sum([protein] of all)"],
  ];
  for (const [edges, formula] of ways) {
    const offers = sumOffers("Lunch", [], dishes, edges);
    assert.deepEqual(offers.map((offer) => [offer.formula, offer.count]), [[formula, 3]]);
    assert.equal(totalOf(formula, dishes, edges), 52);
  }
});

test("a name that all lines share is used, and another relationship stays out", () => {
  const named = [line("Lunch", "Soup", "consists of"), line("Lunch", "Cod", "consists of")];
  assert.deepEqual(formulas([], dishes, named), ['sum([protein] of "consists of")']);
  assert.deepEqual(formulas([], dishes, named.map((edge) => ({ ...edge, source: edge.target, target: edge.source }))), ['sum([protein] of incoming "consists of")']);
  // A total above it is not one of its parts.
  const week = part("Week", number("protein", "", { type: "related", formula: "sum([protein] of all)" }));
  assert.deepEqual(formulas([], [...dishes, week], [line("Lunch", "Soup"), line("Lunch", "Cod"), line("Week", "Lunch")]), ["sum([protein] of all outgoing)"]);
});

test("offers nothing that is there already, or that would not be a right sum", () => {
  const edges = [line("Lunch", "Soup"), line("Lunch", "Cod")];
  assert.deepEqual(formulas([number("Protein", "50")], dishes, edges), []);
  assert.deepEqual(formulas([number("Protein", "")], dishes, edges).length, 1);
  assert.deepEqual(formulas([number("total", "", { type: "related", formula: "sum([protein] of all)" })], dishes, edges), []);
  assert.deepEqual(formulas([number("total", "", { type: "related", formula: "sum([attr:id-protein-12] of all)" })], [part("Soup", number("protein", "12")), part("Cod", number("protein", "12"))], edges), []);
  assert.deepEqual(formulas([], dishes, [line("Lunch", "Soup")]), []);
  assert.deepEqual(formulas([], [part("Soup", number("protein")), part("Cod", number("protein", "1", { unit: "kg" }))], edges), []);
  assert.deepEqual(formulas([], [part("Soup", number("protein")), part("Cod", number("protein", "1", { per: "months" }))], edges), []);
  assert.deepEqual(formulas([], [part("Soup", number("protein")), part("Cod", number("protein", "high", { type: "string" }))], edges), []);
  assert.deepEqual(formulas([], dishes, [line("Lunch", "Soup", "", "4"), line("Lunch", "Cod")]), []);
});
