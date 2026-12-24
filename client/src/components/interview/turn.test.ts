import assert from "node:assert/strict";
import { test } from "node:test";
import { readNumber } from "./turn";

test("a number is read the ways people type it", () => {
  assert.equal(readNumber("450"), "450");
  assert.equal(readNumber("1 200"), "1200");
  assert.equal(readNumber("12,5"), "12.5");
  assert.equal(readNumber("1,200"), "1200");
  assert.equal(readNumber("-3.25"), "-3.25");
  assert.equal(readNumber("5e-6"), "0.000005");
  for (const text of ["", "about 5", "1.2.3", "-"]) assert.equal(readNumber(text), null, text);
});
