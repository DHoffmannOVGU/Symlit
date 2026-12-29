import assert from "node:assert/strict";
import test from "node:test";
import { issuesByName } from "./issue-names";
import type { ValidationIssue } from "./model-validation";

const graph = {
  elements: [
    { id: "a", name: "A", attributes: [{ id: "attr_1", name: "mass" }] },
    { id: "b", name: "B", attributes: [{ id: "attr_1", name: "weight" }, { id: "attr_2", name: "power" }] },
  ],
  relationships: [{ id: "e1", name: "feeds", source: "a", target: "b", relationId: "r1" }],
} as unknown as Parameters<typeof issuesByName>[1];

const said = (message: string, id = "a") => issuesByName([{ type: "node", id, message } as ValidationIssue], graph)[0].message;

test("an issue shows names in place of the ids a formula holds (#625)", () => {
  assert.equal(said('sum([attr:attr_2] of "rel:r1") > 3'), 'sum([power] of "feeds") > 3');
  // The element's own attribute first, where a copy elsewhere was renamed.
  assert.equal(said("[attr:attr_1]"), "[mass]");
  assert.equal(said("[attr:attr_1]", "b"), "[weight]");
});

test("what is not there any more, and an issue without ids, stay as they are", () => {
  assert.equal(said("[attr:gone] is empty"), "[attr:gone] is empty");
  assert.equal(said("No attribute [mass]"), "No attribute [mass]");
});
