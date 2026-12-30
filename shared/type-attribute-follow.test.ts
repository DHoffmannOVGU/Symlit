import assert from "node:assert/strict";
import test from "node:test";
import { changedTypeAttributes, followTypeAttributeChanges, linkedToTypeAttributes } from "./type-attributes";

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
  assert.deepEqual(changedTypeAttributes(3, "hour", stored, saved), [
    {
      typeIds: ["hour", "mm:3:hour"],
      attrId: "fill",
      formula: { before: "[volume] / [capacity] * 100", after: "round([volume] / [capacity] * 100, 0)" },
    },
  ]);
  // An entered attribute's unit, a new attribute, or no change: nothing to follow.
  assert.deepEqual(changedTypeAttributes(3, "hour", stored, stored), []);
  assert.deepEqual(changedTypeAttributes(3, "hour", { attributes: [] }, saved), []);
  assert.deepEqual(changedTypeAttributes(3, "hour", stored, { attributes: [fill("[volume] / [capacity] * 100", "percent")] })[0].unit, {
    before: "%",
    after: "percent",
  });
});

test("an element's copy follows; one changed on purpose keeps its own formula", () => {
  const changes = changedTypeAttributes(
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
  const changes = changedTypeAttributes(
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

test("a type's new range reaches an element in another unit with its unit (#621)", () => {
  const suction = (unit: string, range?: object) => ({ id: "s", name: "suction", type: "number", unit, value: "", ...(range ? { range } : {}) });
  const element = (unit: string, range: object) => ({ ...suction(unit, range), inheritedFrom: { nodeId: "mm:3:pump", attrId: "s" } });
  const changes = changedTypeAttributes(3, "pump", { attributes: [suction("mmHg", { max: "125" })] }, { attributes: [suction("mmHg", { max: "150" })] });
  assert.deepEqual(followTypeAttributeChanges([element("kPa", { max: "125", unit: "mmHg" })], changes)?.[0].range, { max: "150", unit: "mmHg" });
  assert.deepEqual(followTypeAttributeChanges([element("mmHg", { max: "125" })], changes)?.[0].range, { max: "150" });
  assert.equal(followTypeAttributeChanges([element("kPa", { max: "16" })], changes), null);
  // The type's unit changes and its limit stays 125 mmHg: nothing changes for its elements.
  assert.deepEqual(changedTypeAttributes(3, "pump", { attributes: [suction("mmHg", { max: "125" })] }, { attributes: [suction("kPa", { max: "125", unit: "mmHg" })] }), []);
  // The limit is given in the new unit: its elements still in mmHg take it with that unit.
  const inKpa = changedTypeAttributes(3, "pump", { attributes: [suction("mmHg", { max: "125" })] }, { attributes: [suction("kPa", { max: "17" })] });
  assert.deepEqual(followTypeAttributeChanges([element("mmHg", { max: "125" })], inKpa)?.[0].range, { max: "17", unit: "kPa" });
});

test("an attribute from a file takes its type's range with the unit when its own is another (#621)", () => {
  const types = new Map<string, unknown>([["mm:3:pump", [{ id: "s", name: "suction", type: "number", unit: "mmHg", range: { max: "125" } }]]]);
  const [linked] = linkedToTypeAttributes([{ id: "own", name: "suction", type: "number", unit: "kPa", value: "18" }], "mm:3:pump", types, new Map()) as Array<{ range?: unknown }>;
  assert.deepEqual(linked.range, { max: "125", unit: "mmHg" });
});

test("changed options and descriptions reach the elements; a chosen option that is gone stays (#640)", () => {
  const type = (options: string[], description: string) => ({ attributes: [{ id: "mode", name: "mode", type: "list", value: "", options, description }] });
  const element = (value: string, options = ["day", "night"], kind = "list") => [
    { id: "mode", name: "mode", type: kind, value, options, description: "When", inheritedFrom: { nodeId: "mm:3:cam", attrId: "mode" } },
  ];
  const more = changedTypeAttributes(3, "cam", type(["day", "night"], "When"), type(["day", "night", "dusk"], "When it runs"));
  assert.deepEqual(followTypeAttributeChanges(element("day"), more)?.[0].options, ["day", "night", "dusk"]);
  assert.equal(followTypeAttributeChanges(element("day"), more)?.[0].description, "When it runs");
  assert.deepEqual(followTypeAttributeChanges(element("day", ["day"]), more)?.[0].options, ["day"], "options of its own stay");

  const fewer = changedTypeAttributes(3, "cam", type(["day", "night"], "When"), type(["day"], "When"));
  assert.deepEqual(followTypeAttributeChanges(element("day"), fewer)?.[0].options, ["day"]);
  assert.equal(followTypeAttributeChanges(element("night"), fewer), null);
  assert.equal(followTypeAttributeChanges(element('["day","night"]', ["day", "night"], "multiselect"), fewer), null);
  assert.deepEqual(changedTypeAttributes(3, "cam", type(["day"], "When"), type(["day"], "When ")), []);
});
