import assert from "node:assert/strict";
import test from "node:test";
import { marksOf, questionsOf } from "./marks";

test("an element gets one mark, the worst thing first, and how much more there is", () => {
  const number = { elementId: "a", element: "A", attribute: "mass", unit: "kg", before: 10, now: 4 };
  const marks = marksOf({
    reaction: "objects",
    came: [{ elementId: "a", text: "Too light (A (first))" }],
    went: [],
    lost: [],
    moved: [number, { ...number, elementId: "b" }],
    cutOff: ["b", "c"],
  });
  assert.deepEqual(marks, [
    { elementId: "a", tone: "issue", text: "Too light +1", short: "issue" },
    { elementId: "b", tone: "moved", text: "mass 10 → 4 kg", short: "10 → 4 kg" },
    { elementId: "c", tone: "cut", text: "cut off", short: "cut off" },
  ]);
});

test("what nobody notices becomes a list of questions", () => {
  assert.match(questionsOf("Wind farm", [{ name: "Grid", type: "Connection" }]), /What would stop working[^]*- Grid \(Connection\)/);
});
