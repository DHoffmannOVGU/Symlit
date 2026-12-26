import assert from "node:assert/strict";
import test from "node:test";
import { operatorsFor, valueSuggestionsFor } from "./rule-row-choices";

test("a Choice attribute is compared like a choice and offers its options", () => {
  assert.deepEqual(operatorsFor("attribute", "list"), ["equals", "not-equals", "exists", "missing"]);
  assert.deepEqual(valueSuggestionsFor({ name: "Status", type: "list", options: ["draft", "released"] }), ["draft", "released"]);
});

test("a Multiselect offers contains and its options; a Yes/No offers yes and no", () => {
  assert.ok(operatorsFor("attribute", "multiselect").includes("contains"));
  assert.deepEqual(valueSuggestionsFor({ name: "Tags", type: "multiselect", options: ["a", "b"] }), ["a", "b"]);
  assert.deepEqual(operatorsFor("attribute", "boolean"), ["is-true", "is-false", "exists", "missing"]);
  assert.deepEqual(valueSuggestionsFor({ name: "Safe", type: "boolean", options: [] }), ["yes", "no"]);
});

test("numbers and formulas compare by size; text and unknown attributes get every comparison and no suggestions", () => {
  for (const type of ["number", "derived", "related"]) assert.ok(operatorsFor("attribute", type).includes("greater-than"));
  assert.ok(operatorsFor("attribute", "string").includes("contains"));
  assert.ok(operatorsFor("attribute", undefined).includes("less-than"));
  assert.deepEqual(valueSuggestionsFor({ name: "Note", type: "string", options: [] }), []);
  assert.deepEqual(valueSuggestionsFor(undefined), []);
  assert.deepEqual(operatorsFor("type", "list"), ["equals", "not-equals"]);
});
