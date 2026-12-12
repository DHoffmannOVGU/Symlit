import assert from "node:assert/strict";
import { test } from "node:test";
import { sameNodeContent } from "./node-content";

test("moving or selecting elements does not change their content, editing data does", () => {
  const data = { label: "Pump" };
  const before = [{ id: "a", type: "part", data, position: { x: 0, y: 0 } }];
  assert.equal(sameNodeContent(before, [{ ...before[0], position: { x: 5, y: 9 }, selected: true } as never]), true);
  assert.equal(sameNodeContent(before, [{ ...before[0], data: { label: "Pump" } }]), false);
  assert.equal(sameNodeContent(before, [{ ...before[0], type: "partdef" }]), false);
  assert.equal(sameNodeContent(before, [{ ...before[0], parentId: "b" }]), false);
  assert.equal(sameNodeContent(before, []), false);
  assert.equal(sameNodeContent(before, [{ ...before[0], id: "b" }]), false);
});
