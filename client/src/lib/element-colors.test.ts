import { test } from "node:test";
import assert from "node:assert/strict";
import { elementInk, elementTint, onSolidText, withAlpha, linePaint } from "./element-colors";

test("solid fills get dark text on light colours and white text on dark ones", () => {
  assert.equal(onSolidText("#22c55e"), "11 17 32"); // green
  assert.equal(onSolidText("#f59e0b"), "11 17 32"); // amber
  assert.equal(onSolidText("#0ea5e9"), "11 17 32"); // sky
  assert.equal(onSolidText("#6366f1"), "255 255 255"); // indigo
  assert.equal(onSolidText("#ec4899"), "255 255 255"); // pink
  assert.equal(onSolidText("#fff"), "11 17 32");
  assert.equal(onSolidText("rebeccapurple"), "255 255 255"); // unknown format: white as before
});

test("ink, tint and alpha are CSS colour-mix expressions on the theme's variables", () => {
  assert.match(elementInk("#22c55e"), /color-mix\(in srgb, #22c55e, var\(--element-ink-toward\)/);
  assert.match(elementTint("#22c55e"), /var\(--element-tint-amount\), hsl\(var\(--node\)\)/);
  assert.equal(withAlpha("#22c55e", 0.44), "color-mix(in srgb, #22c55e 44%, transparent)");
});

test("a line is painted with a colour only", () => {
  for (const color of ["#94a3b8", "#abc", "red", "rgb(1, 2, 3)", "rgba(1 2 3 / 50%)", "hsl(210deg 40% 50%)"]) {
    assert.equal(linePaint(color), color);
  }
  for (const other of ["url(#a)", 'url("https://example.org/a.svg#b")', "red url(#a)", "u\\72l(#a)", "rgb(url(#a))", "", 7, null, undefined]) {
    assert.equal(linePaint(other), undefined);
  }
});
