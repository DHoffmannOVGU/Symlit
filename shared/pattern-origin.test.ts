import assert from "node:assert/strict";
import { test } from "node:test";
import { originOf } from "./pattern-updates";

const origin = { patternId: 3, projectId: 1, elementId: "node_a", insertionId: "ins-1", fingerprint: "0badc0de" };

test("originOf reads the origin a copy carries", () => {
  assert.deepEqual(originOf({ label: "Motor", pattern: origin }), origin);
  assert.deepEqual(originOf({ pattern: { ...origin, extra: true } }), { ...origin, extra: true }, "unknown fields are kept");
});

test("originOf is null for elements that are not copies, and for broken origins", () => {
  for (const data of [undefined, null, "text", 4, [], {}, { label: "Motor" }, { pattern: null }, { pattern: "x" }, { pattern: [] }]) {
    assert.equal(originOf(data), null, JSON.stringify(data));
  }
  assert.equal(originOf({ pattern: { patternId: 3 } }), null, "an origin without its ids");
  assert.equal(originOf({ pattern: { ...origin, patternId: "3" } }), null, "a pattern id that is not a number");
});
