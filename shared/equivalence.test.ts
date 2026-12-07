import assert from "node:assert/strict";
import test from "node:test";
import {
  correspondencesFrom,
  matchAttributesByName,
  readCorrespondences,
  swapCorrespondences,
} from "./equivalence";
import { getMetamodelRelationTypes, isTypeLevelRelationType, magicRelationTypeCatalog } from "./metamodel-setup";
import { normalizeRelationship, relationshipDataSchema } from "./relationships";
import { metamodelRelationsOf, type RelatedGraph } from "./related-formula";

test("Same as is a built-in relationship type without direction markers", () => {
  const sameAs = magicRelationTypeCatalog.find((relation) => relation.id === "equivalence");
  assert.equal(sameAs?.label, "Same as");
  assert.equal(sameAs?.semantics.sourceMarker, "none");
  assert.equal(sameAs?.semantics.targetMarker, "none");
  assert.equal(normalizeRelationship({ edgeType: "equivalence", data: {} }).edgeType, "equivalence");
});

test("Same as and Generalization are about types, not links between model elements", () => {
  assert.ok(isTypeLevelRelationType("equivalence"));
  assert.ok(isTypeLevelRelationType("generalization"));
  assert.ok(!isTypeLevelRelationType("association"));
});

test("every metamodel offers Same as, whatever its setup", () => {
  assert.deepEqual(getMetamodelRelationTypes(null), ["association", "aggregation", "generalization", "equivalence"]);
  assert.deepEqual(
    getMetamodelRelationTypes({ version: 1, purpose: "custom", description: "", nodeTypes: ["partdef"], relationTypes: ["association"] }),
    ["association", "equivalence"],
  );
});

test("correspondences are checked on save and read leniently", () => {
  const good = { sourceAttributeId: "a", targetAttributeId: "b", match: "similar", note: "kW vs. W" };
  assert.ok(relationshipDataSchema.safeParse({ correspondences: [good] }).success);
  assert.ok(!relationshipDataSchema.safeParse({ correspondences: [{ ...good, match: "maybe" }] }).success);
  assert.deepEqual(readCorrespondences({ correspondences: [good, { match: "same" }, "x"] }), [good]);
  assert.deepEqual(readCorrespondences(undefined), []);
});

test("pairing by name ignores case and spaces and keeps existing pairs", () => {
  const source = [
    { id: "s1", name: "Power" },
    { id: "s2", name: "mass" },
    { id: "s3", name: "cost" },
  ];
  const target = [
    { id: "t1", name: " power " },
    { id: "t2", name: "weight" },
    { id: "t3", name: "Cost" },
  ];
  const existing = [{ sourceAttributeId: "s2", targetAttributeId: "t2", match: "similar" as const }];
  assert.deepEqual(matchAttributesByName(source, target, existing), [
    ...existing,
    { sourceAttributeId: "s1", targetAttributeId: "t1", match: "same" },
    { sourceAttributeId: "s3", targetAttributeId: "t3", match: "same" },
  ]);
});

test("each end sees the pairs from its own side; reversing keeps pairs with their concept", () => {
  const edge = {
    source: "machine",
    target: "resource",
    data: { correspondences: [{ sourceAttributeId: "m-power", targetAttributeId: "r-power", match: "same" }] },
  };
  assert.deepEqual(correspondencesFrom(edge, "machine"), [{ ownAttributeId: "m-power", otherAttributeId: "r-power", match: "same" }]);
  assert.deepEqual(correspondencesFrom(edge, "resource"), [{ ownAttributeId: "r-power", otherAttributeId: "m-power", match: "same" }]);
  const reversed = { source: "resource", target: "machine", data: { correspondences: swapCorrespondences(readCorrespondences(edge.data)) } };
  assert.deepEqual(correspondencesFrom(reversed, "machine"), correspondencesFrom(edge, "machine"));
});

test("formulas and rules do not follow Same as", () => {
  const { relations, parentMap } = metamodelRelationsOf({
    elements: [],
    relationships: [
      { id: "e1", name: "", kind: "equivalence", source: "machine", target: "resource" },
      { id: "e2", name: "uses", kind: "association", source: "machine", target: "tool" },
    ],
  } as unknown as RelatedGraph);
  assert.deepEqual(relations.map((relation) => relation.id), ["e2"]);
  assert.equal(parentMap.size, 0);
});
