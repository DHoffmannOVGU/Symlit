import assert from "node:assert/strict";
import test from "node:test";
import { framePaddings, labelLifts } from "./frame-layout";

const sets = (...spaces: string[]) => spaces.map((ids) => new Set(ids.split("")));

test("a space around another lies outside it, each level further out (#607)", () => {
  assert.deepEqual(framePaddings(sets("a", "b", "abc")), [26, 26, 38]);
  assert.deepEqual(framePaddings(sets("abc", "ab", "a")), [50, 38, 26]);
  // Those that only share elements are not around each other; two around the same ones do not coincide.
  assert.deepEqual(framePaddings(sets("ab", "bc")), [26, 26]);
  assert.deepEqual(framePaddings(sets("ab", "ab")), [26, 38]);
  assert.deepEqual(framePaddings([]), []);
});

test("labels that would cover each other are stacked, the lowest stays", () => {
  const label = (x: number, y: number, width = 100, height = 20) => ({ x, y, width, height });
  assert.deepEqual(labelLifts([label(0, 0), label(200, 0)], 4), [0, 0]);
  assert.deepEqual(labelLifts([label(0, 0), label(0, 0), label(50, 0)], 4), [0, 24, 48]);
  // The outer one stands higher by its padding and still meets the inner one's label.
  assert.deepEqual(labelLifts([label(-12, -12), label(0, 0)], 4), [12, 0]);
  // One lifted onto another place that is taken goes above that too.
  assert.deepEqual(labelLifts([label(0, 0), label(0, -1), label(0, -2)], 2), [0, 21, 42]);
});
