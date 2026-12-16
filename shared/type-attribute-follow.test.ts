import assert from "node:assert/strict";
import test from "node:test";
import { changedCalculatedAttributes, followTypeAttributeChanges } from "./type-attributes";

// #280: a formula or unit changed on a type reaches the elements that still have the type's previous one.

const fill = (formula: string, unit = "%") => ({ id: "fill", name: "fill", type: "derived", formula, unit, value: "51.7" });
const price = (unit: string) => ({ id: "price", name: "price", type: "number", value: "80", unit });
const inputs = [
  { id: "volume", name: "volume", type: "number", value: "5", unit: "m³" },
  { id: "capacity", name: "capacity", type: "number", value: "9", unit: "m³" },
];

test("a save changes a type's calculated attributes: formula and unit, by id", () => {
  const stored = { attributes: [fill("[volume] / [capacity] * 100"), price("€/MWh")] };
  const saved = { attributes: [fill("round([volume] / [capacity] * 100, 0)"), price("ct/kWh")] };
  assert.deepEqual(changedCalculatedAttributes(3, "hour", stored, saved), [
    {
      typeIds: ["hour", "mm:3:hour"],
      attrId: "fill",
      formula: { before: "[volume] / [capacity] * 100", after: "round([volume] / [capacity] * 100, 0)" },
    },
  ]);
  // An entered attribute's unit, a new attribute, or no change: nothing to follow.
  assert.deepEqual(changedCalculatedAttributes(3, "hour", stored, stored), []);
  assert.deepEqual(changedCalculatedAttributes(3, "hour", { attributes: [] }, saved), []);
  assert.deepEqual(changedCalculatedAttributes(3, "hour", stored, { attributes: [fill("[volume] / [capacity] * 100", "percent")] })[0].unit, {
    before: "%",
    after: "percent",
  });
});

test("an element's copy follows; one changed on purpose keeps its own formula", () => {
  const changes = changedCalculatedAttributes(
    3,
    "hour",
    { attributes: [fill("[volume] / [capacity] * 100")] },
    { attributes: [fill("round([volume] / [capacity] * 100, 0)", "percent")] },
  );
  const copy = (formula: string, nodeId = "mm:3:hour") => ({ ...fill(formula), inheritedFrom: { nodeId, attrId: "fill" } });
  const followed = followTypeAttributeChanges([copy("[volume] / [capacity] * 100"), price("€"), ...inputs], changes);
  assert.equal(followed?.[0].formula, "round([volume] / [capacity] * 100, 0)");
  assert.equal(followed?.[0].unit, "percent");
  assert.equal(followed?.[0].value, "51.7", "the value is recalculated afterwards, not here");
  assert.deepEqual(followed?.[1], price("€"));
  // Named by the type's own id (an imported model) it follows too.
  assert.ok(followTypeAttributeChanges([copy("[volume] / [capacity] * 100", "hour"), ...inputs], changes));
  // An own formula keeps formula; its unit still follows when it is the type's previous one.
  const own = followTypeAttributeChanges([copy("[volume] / 1000"), ...inputs], changes);
  assert.equal(own?.[0].formula, "[volume] / 1000");
  assert.equal(own?.[0].unit, "percent");
  // Another type's attribute of the same id, or an element's own attribute: untouched.
  assert.equal(followTypeAttributeChanges([copy("[volume] / [capacity] * 100", "mm:3:day")], changes), null);
  assert.equal(followTypeAttributeChanges([fill("[volume] / [capacity] * 100")], changes), null);
});

test("an element without an attribute the new formula reads keeps its formula until it has it", () => {
  const typeAttributes = (total: string) => [
    { id: "machine", name: "machine cost", type: "number", value: "" },
    { id: "energy", name: "energy cost", type: "number", value: "" },
    { id: "total", name: "total cost", type: "derived", formula: total, value: "" },
  ];
  const changes = changedCalculatedAttributes(
    1,
    "job",
    { attributes: typeAttributes("[attr:machine]") },
    { attributes: typeAttributes("[attr:machine] + [attr:energy]") },
  );
  const element = (withEnergy: boolean) =>
    typeAttributes("[attr:machine]")
      .filter((attribute) => withEnergy || attribute.id !== "energy")
      .map((attribute) => ({ ...attribute, inheritedFrom: { nodeId: "mm:1:job", attrId: attribute.id } }));
  // Made before the type had an energy cost: the new formula would read nothing there.
  assert.equal(followTypeAttributeChanges(element(false), changes), null);
  assert.equal(followTypeAttributeChanges(element(true), changes)?.[2].formula, "[attr:machine] + [attr:energy]");
});
