import assert from "node:assert/strict";
import test from "node:test";
import { searchIconNames } from "./all-icons";

const names = ["Beer", "BeerOff", "CookingPot", "Cylinder", "FlaskConical", "Pot", "Wheat"];

test("icon search ignores case and spaces, and lists names that start with the query first", () => {
  assert.deepEqual(searchIconNames(names, "cooking pot", 10), ["CookingPot"]);
  assert.deepEqual(searchIconNames(names, "POT", 10), ["Pot", "CookingPot"]);
  assert.deepEqual(searchIconNames(names, "beer", 1), ["Beer"]);
  assert.deepEqual(searchIconNames(names, "  ", 10), []);
  assert.deepEqual(searchIconNames(names, "zzz", 10), []);
});
