import assert from "node:assert/strict";
import test from "node:test";
import { graphElementOf } from "@shared/related-formula";
import type { DiagramNode, NodeAttribute, NodeData } from "../types";
import { asElementOfType, canMakeType, namedAttributeIds, othersLike, relationsOfType, typeOfElement } from "./make-type";

const attribute = (id: string, name: string, more: Partial<NodeAttribute> = {}): NodeAttribute => ({ id, name, type: "number", value: "", unit: "", ...more });
const element = (id: string, attributes: NodeAttribute[] = [], data: NodeData = {}): DiagramNode => ({
  id, type: "part", position: { x: 0, y: 0 }, data: { label: id, type: "Object", typeId: "__default_part__", attributes, ...data },
});
const here = () => false;
const typed = (seed: DiagramNode, others: DiagramNode[] = []) => ({
  id: "mm:7:boat",
  data: typeOfElement("boat", "Boat", seed, others, { x: 0, y: 0 }).data as unknown as NodeData,
});

test("a type is made of elements without one, and the others of their kind go with it", () => {
  const four = element("four");
  const all = [four, element("eight", [], { typeId: undefined }), element("anna", [], { type: "Performer", typeId: undefined }), element("club", [], { typeId: "mm:1:club" })];
  assert.deepEqual(all.filter((node) => canMakeType(node, here)).map(({ id }) => id), ["four", "eight", "anna"]);
  assert.deepEqual(othersLike(four, all, here).map(({ id }) => id), ["eight"]);
  assert.deepEqual(othersLike(four, all, (id) => id === "eight"), []);
});

test("the type has the element's attributes without their values, a table with its content, and every option in use", () => {
  const seed = element("four", [
    attribute("y", "Year", { value: "2016", metadata: [{ key: "source", value: "plate" }] as never }),
    attribute("t", "prices", { type: "table", value: "{}" }),
    attribute("s", "state", { type: "list", value: "old", options: ["old"] }),
    attribute("n", " "),
  ]);
  const type = typeOfElement("boat", "Boat", seed, [element("eight", [attribute("s2", "State", { type: "list", options: ["new", "old"] })])], { x: 1, y: 2 });
  assert.equal(type.type, "partdef");
  assert.equal(type.data.label, "Boat");
  assert.deepEqual(
    type.data.attributes!.map(({ id, value, options, metadata }) => [id, value, options, metadata]),
    [["y", "", undefined, undefined], ["t", "{}", undefined, undefined], ["s", "", ["old", "new"], undefined]],
  );
});

test("elements keep their values, take the type's ids in their own formulas, get what they lack and keep what only they have", () => {
  const seed = element("four", [attribute("y", "Year", { value: "2016" }), attribute("p", "Price", { value: "100", unit: "€" }), attribute("d", "double", { type: "derived", formula: "[attr:p] * 2" })]);
  const type = typed(seed);
  const eight = asElementOfType(element("eight", [attribute("p2", "price", { value: "300", unit: "€" }), attribute("own", "half", { type: "derived", formula: "[attr:p2] / 2" })]).data, type, () => false);
  assert.equal(eight.typeId, "mm:7:boat");
  assert.equal(eight.type, "Boat");
  assert.deepEqual(
    eight.attributes!.map(({ id, name, value, formula, inheritedFrom }) => [id, name, value, formula, inheritedFrom?.attrId]),
    [["p", "price", "300", undefined, "p"], ["own", "half", "150", "[attr:p] / 2", undefined], ["y", "Year", "", undefined, "y"], ["d", "double", "600", "[attr:p] * 2", "d"]],
  );
  // The element it was made of changes in nothing but where its attributes come from.
  assert.deepEqual(asElementOfType(seed.data, type, () => true).attributes!.map(({ id, value }) => [id, value]), [["y", "2016"], ["p", "100"], ["d", "200"]]);
});

test("an attribute that something else names by its id keeps it, and the type's formula reads it there", () => {
  const type = typed(element("four", [attribute("p", "Price", { value: "100" }), attribute("d", "double", { type: "derived", formula: "[attr:p] * 2" })]));
  const eight = asElementOfType(element("eight", [attribute("p2", "Price", { value: "300" })]).data, type, (id) => id === "p2");
  assert.deepEqual(eight.attributes!.map(({ id, value, inheritedFrom }) => [id, value, inheritedFrom?.attrId]), [["p2", "300", "p"], ["d", "600", "d"]]);
  assert.deepEqual(Array.from(namedAttributeIds(["sum([attr:p2] of \"x\") + [y]", undefined])), ["p2"]);
});

test("one of the same name and another kind is the element's own, and nothing is added beside it", () => {
  const type = typed(element("four", [attribute("y", "Year", { value: "2016" })]));
  const eight = asElementOfType(element("eight", [attribute("z", "Year", { type: "string", value: "about 1990" })]).data, type, () => false);
  assert.deepEqual(eight.attributes!.map(({ id, value, inheritedFrom }) => [id, value, inheritedFrom]), [["z", "about 1990", undefined]]);
});

test("an element looks as it did: like the type, or as it was given", () => {
  const type = typed(element("four", [], { icon: "Ship", color: "#112233" }));
  assert.equal(asElementOfType(element("eight", [], { icon: "Ship", color: "#112233" }).data, type, () => false).inheritStyle, true);
  const own = asElementOfType(element("pair", [], { icon: "Box", color: "#445566" }).data, type, () => false);
  assert.deepEqual([own.inheritStyle, own.icon, own.color], [false, "Box", "#445566"]);
});

test("the relationships the elements have become the type's, each once; those to elements without a type wait", () => {
  const elements = [element("four"), element("eight"), element("club", [], { typeId: "mm:7:c" }), element("oar"), element("other", [], { typeId: "mm:8:c" })].map(graphElementOf);
  const relationship = (source: string, target: string, name: string, kind = "association") => ({ source, target, name, kind });
  const graph = {
    elements,
    relationships: [
      relationship("club", "four", "owns"), relationship("club", "eight", "owns"), relationship("four", "eight", "tows"),
      relationship("four", "oar", "has"), relationship("other", "four", "lends"), relationship("club", "oar", "owns"), relationship("four", "eight", "", "generalization"),
    ],
  };
  const made = (metamodelId: number | null) =>
    relationsOfType("boat", new Set(["four", "eight"]), metamodelId, graph, () => "id").map(({ source, target, data }) => [source, target, (data as { label?: string }).label]);
  assert.deepEqual(made(7), [["c", "boat", "owns"], ["boat", "boat", "tows"]]);
  assert.deepEqual(made(null), [["boat", "boat", "tows"]]);
});
