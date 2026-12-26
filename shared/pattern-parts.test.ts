import assert from "node:assert/strict";
import { test } from "node:test";
import { changedParts, ELEMENT_PARTS, partFingerprints, sameParts, withPatch, joinPatches } from "./pattern-parts";

const cylinder = (values: { bore?: string; force?: string; label?: string } = {}) => ({
  label: values.label ?? "Press unit",
  typeId: "mm:1:unit",
  type: "Unit",
  attributes: [
    { id: "b", name: "bore", type: "number", value: values.bore ?? "63", unit: "mm" },
    { id: "f", name: "needed force", type: "number", value: values.force ?? "2500", unit: "N" },
    { id: "a", name: "area", type: "derived", formula: "[attr:b] ^ 2 * pi / 4", value: "3117.2" },
  ],
});
const base = partFingerprints(ELEMENT_PARTS, cylinder());
const compare = (mine: unknown, theirs: unknown, from = base) => changedParts(ELEMENT_PARTS, from, mine, theirs);
const valuesOf = (data: Record<string, unknown>) =>
  Object.fromEntries((data.attributes as Array<{ name: string; value: string }>).map(({ name, value }) => [name, value]));

test("a copy adapted in one value takes over a change to another (#527)", () => {
  const mine = cylinder({ bore: "80" });
  const [change, ...others] = compare(mine, cylinder({ force: "1000" }));
  assert.equal(others.length, 0);
  assert.equal(change.clean, true);
  assert.equal(change.text, "needed force (2500 N → 1000 N)");
  assert.deepEqual(valuesOf(withPatch(mine, change.patch)), { bore: "80", "needed force": "1000", area: "3117.2" });
});

test("only a part changed on both sides is a conflict; the same change on both sides is none", () => {
  const changes = compare(cylinder({ bore: "80", label: "Big press unit" }), cylinder({ bore: "100", force: "1000" }));
  assert.deepEqual(changes.map(({ clean, text }) => [clean, text]), [
    [false, "bore (80 mm here, 100 mm in the pattern)"],
    [true, "needed force (2500 N → 1000 N)"],
  ]);
  assert.deepEqual(compare(cylinder({ bore: "80" }), cylinder({ bore: "80" })), []);
});

test("a calculated value that differs is no change; a changed formula is", () => {
  const recalculated = cylinder({ bore: "80" });
  recalculated.attributes[2].value = "5026.5";
  assert.deepEqual(compare(recalculated, cylinder()), []);
  assert.equal(sameParts(base, partFingerprints(ELEMENT_PARTS, { ...cylinder(), attributes: cylinder().attributes.map((a) => (a.id === "a" ? { ...a, value: "1" } : a)) })), true);
  const theirs = cylinder();
  theirs.attributes[2].formula = "[attr:b] ^ 2 * pi / 4 * 2";
  const [change] = compare(recalculated, theirs);
  assert.equal(change.clean, true);
  assert.equal(change.text, "area");
});

test("attributes added, removed and renamed in the pattern", () => {
  const theirs = cylinder();
  theirs.attributes = [
    { ...theirs.attributes[1], name: "press force" },
    theirs.attributes[2],
    { id: "s", name: "stroke", type: "number", value: "25", unit: "mm" },
  ];
  const changes = compare(cylinder(), theirs);
  assert.deepEqual(changes.map(({ clean, text }) => [clean, text]), [[true, "press force"], [true, "stroke (new)"], [true, "bore (removed)"]]);
  assert.deepEqual(Object.keys(valuesOf(withPatch(cylinder(), joinPatches(changes.map((c) => c.patch))))), ["press force", "area", "stroke"]);
  // The copy's own bore is not taken away unasked.
  assert.equal(compare(cylinder({ bore: "80" }), theirs).find((c) => c.text === "bore (removed)")!.clean, false);
});

test("an attribute removed from the copy comes back only when ticked, and the copy's own attributes stay", () => {
  const mine = cylinder();
  mine.attributes = [mine.attributes[0], { id: "x", name: "supplier", type: "string", value: "A" } as never];
  assert.deepEqual(compare(mine, cylinder()), []);
  const [change] = compare(mine, cylinder({ force: "1000" }));
  assert.equal(change.clean, false);
  assert.deepEqual(valuesOf(withPatch(mine, change.patch)), { bore: "63", supplier: "A", "needed force": "1000" });
});

test("attributes without ids are the same by name", () => {
  const plain = (bore: string, force: string) => ({ label: "Unit", attributes: [{ name: "bore", value: bore }, { name: "force", value: force }] });
  const [change, ...others] = compare(plain("80", "1"), plain("63", "2"), partFingerprints(ELEMENT_PARTS, plain("63", "1")));
  assert.equal(others.length, 0);
  assert.deepEqual(valuesOf(withPatch(plain("80", "1"), change.patch)), { bore: "80", force: "2" });
});
