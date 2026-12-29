import assert from "node:assert/strict";
import test from "node:test";
import type { PartDefEdge } from "../hooks/useMetamodelParts";
import type { DiagramNode } from "../types";
import { allowedRelations, chosenRelation, defaultRelation, distinctRelations, drawnNotice, newRelationshipEdge, relationAfterReverse, relationChoice, relationOptions, relationsToDraw, typeIdOf } from "./relationship-defaults";

// Metamodel: Drone --composition "powered by"--> Battery, Drone --association--> Payload,
// and Camera is a kind of Payload (generalization).
const relations: PartDefEdge[] = [
  { id: "r1", edgeType: "composition", label: "powered by", sourceTypeId: "drone", targetTypeId: "battery" },
  { id: "r2", edgeType: "association", sourceTypeId: "drone", targetTypeId: "payload" },
  { id: "r3", edgeType: "aggregation", label: "carries", sourceTypeId: "drone", targetTypeId: "payload" },
];
const parentMap = new Map([["camera", new Set(["payload"])]]);
const typeMeta = new Map([
  ["drone", { label: "Drone" }],
  ["battery", { label: "Battery" }],
  ["payload", { label: "Payload" }],
]);

test("finds the relationships the metamodel allows, including via supertypes", () => {
  assert.deepEqual(allowedRelations("drone", "battery", parentMap, relations).map((r) => r.id), ["r1"]);
  assert.deepEqual(allowedRelations("drone", "camera", parentMap, relations).map((r) => r.id), ["r2", "r3"]);
  assert.deepEqual(allowedRelations("battery", "drone", parentMap, relations), [], "direction matters");
  assert.deepEqual(allowedRelations(undefined, "drone", parentMap, relations), []);
});

test("suggests a named relationship first", () => {
  assert.equal(defaultRelation(allowedRelations("drone", "camera", parentMap, relations))?.id, "r3");
  assert.equal(defaultRelation([]), undefined);
});

test("a line drawn against the only direction there is, is turned round (#500)", () => {
  const draw = (source: string | undefined, target: string | undefined, extra: PartDefEdge[] = []) => {
    const { matches, turned, refused } = relationsToDraw(source, target, parentMap, [...relations, ...extra]);
    return { ids: matches.map((relation) => relation.id), turned, refused };
  };
  assert.deepEqual(draw("drone", "battery"), { ids: ["r1"], turned: false, refused: false });
  assert.deepEqual(draw("battery", "drone"), { ids: ["r1"], turned: true, refused: false });
  assert.deepEqual(draw("camera", "drone"), { ids: ["r2", "r3"], turned: true, refused: false }, "also through a supertype");
  const back: PartDefEdge = { id: "r4", edgeType: "association", label: "powers", sourceTypeId: "battery", targetTypeId: "drone" };
  assert.deepEqual(draw("battery", "drone", [back]), { ids: ["r4"], turned: false, refused: false }, "never when both directions are allowed");
  assert.deepEqual(draw("battery", "payload"), { ids: [], turned: false, refused: true });
  assert.deepEqual(draw(undefined, "drone"), { ids: [], turned: false, refused: false }, "an element without a type is not judged");
  assert.deepEqual(draw("__default_part__", "__default_action__"), { ids: [], turned: false, refused: false }, "nor are the built-in kinds");
  assert.deepEqual(draw("drone", "drone"), { ids: [], turned: false, refused: true });
});

test("says how a line was drawn, by the names on the cards", () => {
  const names = { source: "Li-Ion", target: "Mavic", sourceType: "Battery", targetType: "Drone" };
  assert.equal(drawnNotice({ turned: false, refused: false }, names, "powered by"), null);
  assert.deepEqual(drawnNotice({ turned: true, refused: false }, names, "powered by"), {
    title: "Drawn from Mavic to Li-Ion",
    description: 'The metamodel has "powered by" only in this direction, from Drone to Battery.',
  });
  assert.match(drawnNotice({ turned: false, refused: true }, names)!.description, /none between Battery and Drone, in either direction/);
});

test("a reversed line becomes the metamodel relationship of its new direction", () => {
  const [poweredBy, plain, carries] = relations;
  assert.equal(relationAfterReverse({ label: "" }, [poweredBy]), poweredBy, "an unnamed one gets the name");
  assert.equal(relationAfterReverse({ label: "powered by" }, [poweredBy]), poweredBy, "one named by hand is that relationship");
  assert.equal(relationAfterReverse({ label: "carries" }, [plain, carries]), carries);
  assert.equal(relationAfterReverse({ label: "" }, [plain, carries]), undefined, "several to choose from: none is guessed");
  assert.equal(relationAfterReverse({ label: "my own words" }, [poweredBy]), undefined, "a name of one's own stays");
  assert.equal(relationAfterReverse({ label: "powers", relationId: "x" }, [poweredBy]), poweredBy, "the other direction's name does not");
  assert.equal(relationAfterReverse({ label: "powered by" }, []), undefined);
});

test("labels the choices for the confirmation popover", () => {
  const options = relationOptions(allowedRelations("drone", "payload", parentMap, relations), typeMeta);
  assert.deepEqual(options.map((o) => o.displayLabel), ["Drone → Payload (association)", "carries"]);
});

test("an element's type is its typeId, or itself when it is a metamodel type", () => {
  const instance = { id: "x", position: { x: 0, y: 0 }, data: { typeId: "drone" } } as DiagramNode;
  const type = { id: "battery", position: { x: 0, y: 0 }, data: {} } as DiagramNode;
  const other = { id: "y", position: { x: 0, y: 0 }, data: {} } as DiagramNode;
  assert.equal(typeIdOf(instance, typeMeta), "drone");
  assert.equal(typeIdOf(type, typeMeta), "battery");
  assert.equal(typeIdOf(other, typeMeta), undefined);
});

test("new relationships carry their type, label and markers", () => {
  const edge = newRelationshipEdge({
    id: "e", source: "a", target: "b", sourceHandle: "right", targetHandle: "left", edgeType: "composition", label: "powered by",
  });
  assert.equal(edge.type, "composition");
  assert.equal(edge.data?.edgeType, "composition");
  assert.equal(edge.data?.label, "powered by");
  assert.ok(edge.markerStart, "composition has a diamond at the source");
});

test("a relationship made from a metamodel relationship starts with that relationship's attributes", () => {
  const cost = { id: "cost", name: "cost", value: "", unit: "EUR", type: "number" as const };
  const edge = newRelationshipEdge({
    id: "e", source: "a", target: "b", sourceHandle: "right", targetHandle: "left", edgeType: "association",
    label: "comesFrom", relationId: "mm:1:2:comes", attributes: [cost],
  });
  assert.equal(edge.data?.relationId, "comes");
  assert.deepEqual(edge.data?.attributes, [cost]);
  assert.equal("attributes" in (newRelationshipEdge({
    id: "f", source: "a", target: "b", sourceHandle: "right", targetHandle: "left", edgeType: "association",
  }).data ?? {}), false);
  const relation = { id: "mm:1:2:comes", edgeType: "association", label: "comesFrom", sourceTypeId: "p", targetTypeId: "q", attributes: [cost] };
  assert.deepEqual(relationOptions([relation], new Map())[0].attributes, [cost]);
});

test("in a model, the metamodel says what a relationship can be", () => {
  const choice = (source: string | undefined, target: string | undefined) => {
    const found = relationChoice(source, target, parentMap, relations);
    return found.free ? "free" : { ids: found.relations.map((relation) => relation.id), otherWay: found.otherWay };
  };
  assert.deepEqual(choice("drone", "camera"), { ids: ["r2", "r3"], otherWay: [] });
  assert.deepEqual(choice("battery", "drone"), { ids: [], otherWay: ["powered by"] });
  assert.deepEqual(choice("battery", "payload"), { ids: [], otherWay: [] });
  assert.equal(choice("__default_part__", "__default_action__"), "free");
  assert.equal(choice(undefined, "drone"), "free");
});

test("a relationship is the one it was made from, else the one of its name and kind", () => {
  const between = allowedRelations("drone", "payload", parentMap, relations);
  assert.equal(chosenRelation({ label: "old name", relationId: "r3", edgeType: "aggregation" }, between)?.id, "r3", "renamed since");
  assert.equal(chosenRelation({ label: "carries", edgeType: "aggregation" }, between)?.id, "r3");
  assert.equal(chosenRelation({ label: "carries", edgeType: "association" }, between), undefined);
  assert.equal(chosenRelation({ label: "holds", edgeType: "aggregation" }, between), undefined);
});

test("the list has a relationship drawn in two diagrams once, and tells two of one name apart", () => {
  const types = new Map([...typeMeta, ["camera", { label: "Camera" }]]);
  const again: PartDefEdge = { ...relations[2], id: "r3-copy" };
  assert.deepEqual(distinctRelations([relations[1], relations[2], again], types).map((option) => [option.name, option.relations.length]), [
    ["association, without a name", 1],
    ["carries", 2],
  ]);
  const special: PartDefEdge = { ...relations[2], id: "r5", targetTypeId: "camera" };
  assert.deepEqual(distinctRelations([relations[2], special], types).map((option) => option.name), [
    "carries (Drone → Payload, aggregation)",
    "carries (Drone → Camera, aggregation)",
  ]);
});
