import assert from "node:assert/strict";
import test from "node:test";
import type { PartDefEdge } from "../hooks/useMetamodelParts";
import type { DiagramEdge } from "../types";
import { elementForEnd, movedNotice, movedRelationship } from "./moved-relationship";

const box = (x: number, y = 0, width = 100, height = 50) => ({ x, y, width, height });
const rects = [["bike", box(0)], ["library", box(300)], ["harbour", box(600)], ["town", box(250, -100, 500, 300)], ["bay", box(610, 10, 20, 20)]] as const;

test("a dragged end goes to the innermost other element under the pointer (#658)", () => {
  const at = (x: number, y: number) => elementForEnd({ x, y }, rects, "library", "bike", 8);
  assert.equal(at(680, 40), "harbour");
  assert.equal(at(705, 25), "harbour", "the handle stands half outside its card");
  assert.equal(at(620, 20), "bay");
  assert.equal(at(310, 5), null, "its own element");
  assert.equal(at(50, 25), null, "the relationship's other end");
  assert.equal(at(500, 100), null, "the container around its own element");
  assert.equal(at(900, 400), null, "nothing there");
  assert.equal(elementForEnd({ x: 500, y: 100 }, rects, "bike", "library", 8), "town", "a container it is not in");
});

const relations: PartDefEdge[] = [
  { id: "parked", edgeType: "association", label: "parkedAt", sourceTypeId: "bike", targetTypeId: "station" },
  { id: "stored", edgeType: "aggregation", label: "storedIn", sourceTypeId: "bike", targetTypeId: "hall", attributes: [{ id: "since", name: "since", type: "date", value: "" }] },
  { id: "washed", edgeType: "association", label: "washedIn", sourceTypeId: "bike", targetTypeId: "hall" },
];
const edge = (data: object) =>
  ({ id: "e1", source: "b", target: "h", type: "association", data: { edgeType: "association", label: "parkedAt", relationId: "parked", ...data } }) as DiagramEdge;
const between = (...allowed: PartDefEdge[]) => ({ free: false as const, relations: allowed, otherWay: [] });

test("a moved relationship keeps its label, values and look where the metamodel allows it", () => {
  const values = [{ id: "dock", name: "dock", type: "number", value: "4" }];
  const moved = movedRelationship(edge({ attributes: values, strokeColor: "#f00", route: { points: [] }, copyOf: "e0" }), between(relations[0]));
  assert.equal(moved.allowed, true);
  assert.deepEqual(moved.edge.data, { edgeType: "association", label: "parkedAt", relationId: "parked", attributes: values, strokeColor: "#f00", copyOf: "e0" });
  // Without a metamodel anything goes, a name of one's own included.
  assert.equal(movedRelationship(edge({ label: "leans on", relationId: undefined }), { free: true }).edge.data?.label, "leans on");
});

test("it becomes the metamodel's only relationship there, and with several or none it is said not to be allowed", () => {
  const only = movedRelationship(edge({}), between(relations[1]));
  assert.equal(only.allowed, true);
  assert.equal(only.edge.type, "aggregation");
  assert.equal(only.edge.data?.label, "storedIn");
  assert.equal(only.edge.data?.relationId, "stored");
  assert.deepEqual(only.edge.data?.attributes?.map(({ name }) => name), ["since"]);

  for (const choice of [between(relations[1], relations[2]), between()]) {
    const { edge: kept, allowed } = movedRelationship(edge({}), choice);
    assert.equal(allowed, false);
    assert.equal(kept.data?.label, "parkedAt");
    assert.equal(kept.data?.relationId, undefined);
  }
});

test("what is said names both ends, a new name, and what the metamodel has instead", () => {
  const names = { source: "B-104", target: "Hall 2", sourceType: "Bike", targetType: "Hall" };
  assert.equal(movedNotice({ before: "parkedAt", after: "parkedAt" }, true, names, []).title, '"parkedAt" now leads from B-104 to Hall 2');
  assert.match(movedNotice({ before: "parkedAt", after: "storedIn" }, true, names, []).description, /^The metamodel has "storedIn" between Bike and Hall\./);
  assert.match(movedNotice({ before: "parkedAt", after: "parkedAt" }, false, names, relations.slice(1)).description, /^From Bike to Hall it has "storedIn", "washedIn"\./);
  assert.match(movedNotice({}, false, names, []).description, /it has none\./);
});
