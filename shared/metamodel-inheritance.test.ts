import test from "node:test";
import assert from "node:assert/strict";
import { getTypeAncestors, typeParentMap } from "./metamodel-inheritance";

test("the parent map takes Generalizations and a type's own typeId together", () => {
  const parentMap = typeParentMap(
    [
      { edgeType: "generalization", sourceTypeId: "pump", targetTypeId: "machine" },
      { edgeType: "association", sourceTypeId: "pump", targetTypeId: "valve" },
      { edgeType: "generalization", sourceTypeId: "pump", targetTypeId: "asset" },
      { edgeType: "generalization", targetTypeId: "asset" },
    ],
    [
      { id: "pump", data: { typeId: "rotating" } },
      { id: "machine", data: { typeId: "asset" } },
      { id: "asset", data: { typeId: "asset" } },
      { id: "valve", data: null },
    ],
  );
  assert.deepEqual(Array.from(parentMap.get("pump") ?? []), ["machine", "asset", "rotating"]);
  assert.deepEqual(Array.from(parentMap.get("machine") ?? []), ["asset"]);
  assert.equal(parentMap.has("asset"), false);
  assert.equal(parentMap.has("valve"), false);
  assert.deepEqual(Array.from(getTypeAncestors("pump", parentMap)).sort(), ["asset", "machine", "pump", "rotating"]);
});

test("a cycle of specializations ends", () => {
  const parentMap = typeParentMap([
    { edgeType: "generalization", sourceTypeId: "a", targetTypeId: "b" },
    { edgeType: "generalization", sourceTypeId: "b", targetTypeId: "a" },
  ]);
  assert.deepEqual(Array.from(getTypeAncestors("a", parentMap)).sort(), ["a", "b"]);
});
