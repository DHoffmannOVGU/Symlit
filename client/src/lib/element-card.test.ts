import assert from "node:assert/strict";
import test from "node:test";
import { elementCardAppearance } from "./element-card";

test("card appearance: defaults look like before, solid fill uses the accent colour", () => {
  const plain = elementCardAppearance({}, "#22c55e");
  assert.equal(plain.borderWidth, 2);
  assert.equal(plain.borderStyle, "solid");
  assert.equal(plain.borderRadius, 12);
  assert.equal(plain.backgroundColor, undefined);
  assert.equal(plain.showTypeLabel, true);

  const solid = elementCardAppearance({ fill: "solid", shape: "square" }, "#22c55e");
  assert.equal(solid.backgroundColor, "#22c55e");
  assert.equal(solid.onSolid, true);
  assert.equal(solid.borderRadius, 4);
  assert.match(elementCardAppearance({ fill: "tint" }, "#22c55e").backgroundColor ?? "", /^color-mix\(in srgb, #22c55e var\(--element-tint-amount\)/);
});

test("an element drawn as its symbol has no card, whatever its fill", () => {
  const symbol = elementCardAppearance({ shape: "symbol", fill: "solid" }, "#22c55e");
  assert.equal(symbol.symbol, "name-below");
  assert.equal(symbol.onSolid, false);
  assert.equal(symbol.backgroundColor, undefined);
  assert.equal(elementCardAppearance({ shape: "symbol-under-name" }, "#22c55e").symbol, "name-above");
  assert.equal(elementCardAppearance({ shape: "pill" }, "#22c55e").symbol, undefined);
});
