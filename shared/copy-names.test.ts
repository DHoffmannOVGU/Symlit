import assert from "node:assert/strict";
import { test } from "node:test";
import { labelLikeTheOthers, labelsWithPlaceholder, ownLabel, partsWithoutCopyName, textWithPlaceholder, wordsInEveryLabel } from "./copy-names";

test("a name that stands nowhere yet goes behind every label", () => {
  assert.deepEqual(labelsWithPlaceholder(["Freezer", "Fuse box "], "Lido"), ["Freezer {name}", "Fuse box {name}"]);
  assert.deepEqual(labelsWithPlaceholder(["Freezer", ""], "Lido"), ["Freezer {name}", ""], "an element without a name stays without one");
  assert.deepEqual(labelsWithPlaceholder(["Freezer"], "  "), ["Freezer"]);
});

test("where the name stands already, the placeholder takes its place", () => {
  assert.deepEqual(labelsWithPlaceholder(["Lido Freezer", "Lido Fuse box"], "lido"), ["{name} Freezer", "{name} Fuse box"]);
  assert.deepEqual(labelsWithPlaceholder(["Lido Freezer", "Fuse box"], "Lido"), ["{name} Freezer", "{name} Fuse box"], "on the same side");
  assert.deepEqual(labelsWithPlaceholder(["Lido", "Freezer"], "Lido"), ["{name}", "Freezer {name}"], "an element that is the copy itself");
  assert.deepEqual(labelsWithPlaceholder(["Eastern pump, East"], "East"), ["Eastern pump, {name}"], "whole words only");
  assert.deepEqual(labelsWithPlaceholder(["Pump (A+B)"], "(A+B)"), ["Pump {name}"], "no regular expression");
});

test("labels that have the placeholder already say where it goes", () => {
  assert.deepEqual(labelsWithPlaceholder(["Pump {name}", "Grid"], "North"), ["Pump {name}", "Grid"]);
});

test("the drawn element takes the name, unless it has it", () => {
  assert.equal(ownLabel("Freezer", "Freezer {name}", " Lido "), "Freezer Lido");
  assert.equal(ownLabel("LIDO Freezer", "{name} Freezer", "Lido"), "LIDO Freezer");
  assert.equal(ownLabel("Pump {name}", "Pump {name}", "$& North"), "Pump $& North");
  assert.equal(textWithPlaceholder("Beside the Lido till", "Lido"), "Beside the {name} till");
});

test("words in every label are found at the front or at the end", () => {
  assert.equal(wordsInEveryLabel(["Lido Freezer", "Lido Fuse box"]), "Lido");
  assert.equal(wordsInEveryLabel(["Freezer Rose Park", "Fuse box Rose Park"]), "Rose Park");
  assert.equal(wordsInEveryLabel(["Freezer", "Fuse box"]), null);
  assert.equal(wordsInEveryLabel(["Lido Freezer"]), null, "one part says nothing");
  assert.equal(wordsInEveryLabel(["Lido", "Lido Freezer"]), null);
  assert.equal(wordsInEveryLabel([]), null);
});

test("a later part without the name is found, and named like the others", () => {
  const node = (label: string, more: object = {}) => ({ data: { label, ...more } });
  const named = [node("{name} Freezer"), node("{name} Fuse box")];
  const alarm = node("Alarm");
  assert.deepEqual(partsWithoutCopyName([...named, alarm]), [alarm]);
  assert.deepEqual(partsWithoutCopyName([...named, node("New Object 4")]), [], "not while it is being drawn");
  assert.deepEqual(partsWithoutCopyName([...named, node("Grid", { slot: {} }), node("Law", { shared: true }), node("Big", { feature: { link: "optional" } })]), []);
  assert.deepEqual(partsWithoutCopyName([named[0], alarm]), [], "a pattern that names only some parts means it");
  assert.deepEqual(partsWithoutCopyName([alarm]), []);
  assert.equal(labelLikeTheOthers("Alarm", ["{name} Freezer", "{name} Fuse box", "Alarm"]), "{name} Alarm");
  assert.equal(labelLikeTheOthers("Alarm", ["Freezer {name}"]), "Alarm {name}");
});
