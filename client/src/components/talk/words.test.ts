import assert from "node:assert/strict";
import { test } from "node:test";
import { asI, changedText, names, ofMe } from "./words";

test("a relationship's name is said in the first person", () => {
  assert.deepEqual(["is part of", "consists of", "has tank", "followed by", "must meet", "carries", "uses", "launches"].map(asI), [
    "am part of",
    "consist of",
    "have tank",
    "am followed by",
    "must meet",
    "carry",
    "use",
    "launch",
  ]);
  assert.deepEqual(["then", "subject", "Bus", "besteht aus", ""].map(asI), [null, null, null, null, null]);
  assert.deepEqual([ofMe("followed by", false), ofMe("consists of", false), ofMe("consists of", true), ofMe("must meet", false)], ["is followed by", "consists of", "consist of", "must meet"]);
});

test("two values are told apart", () => {
  assert.deepEqual(changedText({ before: "225.3581", after: "225.3611", unit: "min" }), { after: "225.361 min", before: "225.358", by: "+0.0013 %", way: "up" });
  assert.deepEqual(changedText({ before: "2026-07-23", after: "2026-08-05", unit: "" }), { after: "5 Aug 2026", before: "23 Jul 2026", by: "13 days later", way: "up" });
  assert.equal(changedText({ before: "-8.9", after: "-23.5", unit: "m/s" }).by, "");
});

test("long lists of names are cut", () => {
  assert.deepEqual(names(["a", "b"]), ["", { id: "a" }, " and ", { id: "b" }]);
  assert.equal(names(["a", "b", "c", "d", "e", "f"])[8], " and 2 more");
});
