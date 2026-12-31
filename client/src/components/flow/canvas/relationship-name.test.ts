import assert from "node:assert/strict";
import test from "node:test";
import { relationshipName, theRelationship } from "./relationship-name";

const names = new Map([["a", "Northgate ED"], ["b", "Majors"], ["c", undefined]]);

test("a relationship is read out by its label and the names of its ends, never by ids (#550)", () => {
  assert.equal(relationshipName({ source: "a", target: "b", data: { label: "consists of" } }, names), "Relationship consists of from Northgate ED to Majors");
  assert.equal(relationshipName({ source: "a", target: "b" }, names), "Relationship from Northgate ED to Majors");
  assert.equal(relationshipName({ source: "c", target: "gone", data: { label: " " } }, names), "Relationship from an unnamed element to an unnamed element");
});

test("the question before deleting says which of several relationships of a name it is (#658)", () => {
  const nodes = [{ id: "a", data: { label: "B-104" } }, { id: "b", data: { label: "University Library" } }];
  assert.equal(theRelationship({ source: "a", target: "b", data: { label: "parkedAt" } }, nodes), "the relationship parkedAt from B-104 to University Library");
});
