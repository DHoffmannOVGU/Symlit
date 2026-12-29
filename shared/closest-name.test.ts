import assert from "node:assert/strict";
import { test } from "node:test";
import { closestName, LOOKING_FOR_NAMES } from "./closest-name";
import { Work } from "./calculation-work";

test("the closest name: nearest first, the first of two as near, none when all are too far", () => {
  assert.equal(closestName("reliabilty", ["availability", "reliability"]), "reliability");
  assert.equal(closestName(" Pump 1x", ["Pump 10", "Pump 1", "Pump 2"]), "Pump 10");
  assert.equal(closestName("abcd", ["abxx", "abcx", "abcy"]), "abcx");
  assert.equal(closestName("mass", ["volume", "price"]), null);
  assert.equal(closestName("x", ["y"]), "y");
});

test("long names and many names: given up instead of compared letter by letter", { timeout: 10_000 }, () => {
  assert.equal(closestName("a".repeat(500_000), ["b".repeat(500_000)]), null);
  assert.equal(closestName("abc", ["b".repeat(500_000), "abd"]), "abd");

  const names = Array.from({ length: 3_000 }, (_, index) => `${"e".repeat(90)}${index}`);
  const work = new Work(LOOKING_FOR_NAMES);
  const suggested = names.map((name) => closestName(`${name}xx`, names, work));
  assert.equal(suggested[0], names[0]);
  assert.equal(suggested.at(-1), null);
});
