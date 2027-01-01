import assert from "node:assert/strict";
import { test } from "node:test";
import { kindNotation, nameIsHidden, notationToStore, readLineNotation } from "./line-notation";

test("a kind of relationship has its usual line and ends", () => {
  assert.deepEqual(kindNotation("association"), { line: "solid", source: "none", target: "arrow-filled", hideName: false });
  assert.deepEqual(kindNotation("composition"), { line: "solid", source: "diamond-filled", target: "arrow-filled", hideName: false });
  assert.deepEqual(kindNotation("realization"), { line: "dashed", source: "none", target: "triangle", hideName: false });
  assert.deepEqual(kindNotation("equivalence"), { line: "dotted", source: "none", target: "none", hideName: false });
});

test("only what differs from the kind is stored", () => {
  assert.equal(notationToStore(undefined, "association"), undefined);
  assert.equal(notationToStore({ line: "solid", source: "none", target: "arrow-filled", hideName: false }, "association"), undefined);
  assert.deepEqual(notationToStore({ line: "solid", source: "none", target: "none", hideName: true }, "composition"), { source: "none", target: "none", hideName: true });
});

test("what cannot be read of a stored notation is left out", () => {
  assert.equal(readLineNotation({ lineStyle: "dotted" }), undefined, "the older settings say nothing");
  assert.equal(readLineNotation({ notation: { line: "wavy", source: 3 } }), undefined);
  assert.deepEqual(readLineNotation({ notation: { line: "dotted", target: "star", hideName: true } }), { line: "dotted", hideName: true });
});

test("a line keeps a name of its own where its relationship's name is hidden", () => {
  assert.equal(nameIsHidden({ hideName: true }, "has input", " has input "), true);
  assert.equal(nameIsHidden({ hideName: true }, "has input", "has spare input"), false);
  assert.equal(nameIsHidden({ hideName: true }, "has input", undefined), false);
  assert.equal(nameIsHidden({ target: "none" }, "has input", "has input"), false);
});
