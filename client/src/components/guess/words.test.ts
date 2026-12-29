import assert from "node:assert/strict";
import test from "node:test";
import type { Way } from "@shared/guess-first";
import { closeness, comparedWith, needsText } from "./words";

const way = (value: number, needs: number, each = false): Way => ({ key: "k", name: "mass", of: "Frame", elementId: "f", elementIds: ["f"], value, needs, unit: "kg", share: false, each, gives: 0, starts: [], stops: [] });

test("what a number would have to be is as fine as the difference", () => {
  assert.equal(needsText(way(1361, 5861)), "1,361 → 5,900 kg");
  assert.equal(needsText(way(9.80665, 9.8287553932)), "9.80665 → 9.829 kg");
  assert.equal(needsText(way(1, 1.2, true)), "each 20 % more");
});

test("two numbers are compared in words", () => {
  assert.equal(comparedWith(120, 225), "47 % less");
  assert.equal(comparedWith(300, 100), "3 times as much");
  assert.equal(comparedWith(25, 100), "4 times less");
  assert.deepEqual([102, 80, 60, 30].map((guess) => closeness(guess, 100)), ["same", "close", "apart", "far"]);
});
