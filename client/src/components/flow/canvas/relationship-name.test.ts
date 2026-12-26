import assert from "node:assert/strict";
import test from "node:test";
import { relationshipName } from "./relationship-name";

const names = new Map([["a", "Northgate ED"], ["b", "Majors"], ["c", undefined]]);

test("a relationship is read out by its label and the names of its ends, never by ids (#550)", () => {
  assert.equal(relationshipName({ source: "a", target: "b", data: { label: "consists of" } }, names), "Relationship consists of from Northgate ED to Majors");
  assert.equal(relationshipName({ source: "a", target: "b" }, names), "Relationship from Northgate ED to Majors");
  assert.equal(relationshipName({ source: "c", target: "gone", data: { label: " " } }, names), "Relationship from an unnamed element to an unnamed element");
});
