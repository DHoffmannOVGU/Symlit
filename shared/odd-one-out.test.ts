import assert from "node:assert/strict";
import { test } from "node:test";
import { closestFact, factsOf, implications, kindsOf, modelDistance, nextThree, type Distinction, type Side } from "./odd-one-out";
import type { GraphElement } from "./related-formula";

const station = (id: string, grade: string, length: string, opened: string): GraphElement => ({
  id,
  name: id.toUpperCase(),
  type: "Station",
  attributes: [
    { id: "g", name: "grade", type: "list", value: grade },
    { id: "l", name: "length", type: "number", value: length, unit: "m" },
    { id: "o", name: "opened", type: "date", value: opened },
    { id: "s", name: "source", type: "string", value: `page of ${id}` },
  ],
});
const stations = [
  station("a", "underground", "64", "2019-09-29"),
  station("b", "underground", "64", "2019-09-29"),
  station("c", "underground", "70", "2019-09-29"),
  station("d", "elevated", "70", "2020-03-28"),
  station("e", "elevated", "80", "2024-06-22"),
  station("f", "elevated", "80", "2024-06-22"),
];
const names = new Map([["m4", "M4"], ["x", "Depot"]]);
const serves = ["d", "e", "f"].map((target) => ({ source: "m4", target, name: "serves" }));
const facts = factsOf(stations, [...serves, { source: "a", target: "x", name: "leads to" }], names);
const said = (id: string, sides: string): Distinction => ({
  id,
  name: id,
  a: `${id} yes`,
  b: `${id} no`,
  sides: Object.fromEntries(Array.from(sides).flatMap((side, index) => (side === "?" ? [] : [["abcdef"[index], (side === "-" ? "none" : side) as Side]]))),
});

test("what every element has for itself is no fact that sets them apart", () => {
  assert.deepEqual(facts.map(({ label }) => label).sort(), ["M4 serves it", "grade", "length", "opened"]);
});

test("a distinction the model already makes is recognised, whichever pole is which", () => {
  const same = closestFact(facts, said("depth", "aaabbb").sides)!;
  assert.deepEqual([same.fact.label, same.a, same.exceptions], ["grade", "grade underground", []]);
  const turned = closestFact(facts, said("depth", "bbbaaa").sides)!;
  assert.equal(turned.a, "grade not underground");
  assert.equal(turned.sideOf("d"), "a");
});

test("a threshold on a number is found, and a distinction of its own is not", () => {
  const long = closestFact(facts, said("size", "aabbbb").sides)!;
  assert.deepEqual([long.a, long.b], ["length 64 m or less", "length 70 m or more"]);
  assert.equal(closestFact(facts, said("busy", "abaabb").sides), null);
  assert.equal(closestFact(facts, said("start", "aab").sides), null, "one at a pole is too few");
});

test("the next three are ones nobody has told apart yet, and never the same three", () => {
  const distance = modelDistance(facts);
  assert.equal(distance("a", "b"), 0, "only the source and the depot differ, which nobody shares");
  const ids = stations.map(({ id }) => id);
  const three = nextThree(ids, [said("depth", "aaabbb")], [], distance, false)!;
  assert.ok(["abc", "def"].includes([...three].sort().join("")), three.join());
  const seen: string[][] = [];
  for (let next = nextThree(ids, [], seen, distance, true); next; next = nextThree(ids, [], seen, distance, true)) seen.push(next);
  assert.equal(new Set(seen.map((entry) => [...entry].sort().join(""))).size, 20);
});

test("what always comes together is said once", () => {
  const found = implications([said("water", "bbbaaa"), said("new", "bbbbaa"), said("deep", "aaabbb")]);
  assert.deepEqual(
    found.map(({ from, to, both }) => `${from} ${both ? "=" : ">"} ${to}`),
    ["water yes = deep no", "deep yes > new no", "water no > new no"],
  );
});

test("elements with the same answers are one kind", () => {
  const kinds = kindsOf(["a", "b", "c", "d"], [said("one", "aab?"), said("two", "ab--")]);
  assert.deepEqual(kinds.map(({ ids }) => ids.join("")), ["a", "b", "c", "d"]);
  assert.deepEqual(kindsOf(["a", "b", "c"], [said("one", "aab")]).map(({ ids }) => ids.join("")), ["ab", "c"]);
});
