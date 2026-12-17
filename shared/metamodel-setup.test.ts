import { test } from "node:test";
import assert from "node:assert/strict";
import { magicNodeTypeNamed } from "./metamodel-setup";

test("a built-in kind is found by its name, also by its old name", () => {
  assert.equal(magicNodeTypeNamed("Object"), "partdef");
  assert.equal(magicNodeTypeNamed("Behavior"), "actiondef");
  assert.equal(magicNodeTypeNamed("Measure"), "measuredef");
  assert.equal(magicNodeTypeNamed("Part"), "partdef");
  assert.equal(magicNodeTypeNamed("Action"), "actiondef");
  assert.equal(magicNodeTypeNamed("Agent"), "agentdef");
  assert.equal(magicNodeTypeNamed("Requirement"), "requirementdef");
});

test("any other name is no built-in kind", () => {
  assert.equal(magicNodeTypeNamed("Pump"), undefined);
  assert.equal(magicNodeTypeNamed("event"), undefined);
  assert.equal(magicNodeTypeNamed("constructor"), undefined);
  assert.equal(magicNodeTypeNamed(undefined), undefined);
});
