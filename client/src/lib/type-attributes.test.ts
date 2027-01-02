import assert from "node:assert/strict";
import test from "node:test";
import type { NodeAttribute } from "@/components/flow/types";
import {
  attributesForElementOfType,
  attributesForRelationChange,
  attributesFromRelation,
  attributesFromType,
  definitionsOwnToElement,
  isDefinedByType,
  missingRelationAttributes,
  missingTypeAttributes,
  otherValueOfType,
  relationshipAttributesOf,
} from "./type-attributes";

const attr = (id: string, name: string, extra: Partial<NodeAttribute> = {}): NodeAttribute => ({
  id,
  name,
  value: "",
  unit: "",
  type: "number",
  ...extra,
});

const cameraType = "mm:2:camera";
const NO_PARENTS = new Map<string, Set<string>>();
/** The metamodel as the diagram knows it: one type, Camera. */
const cameraOnly = () => [{ id: cameraType, data: { attributes: typeAttributes } }];
const typeAttributes = [
  attr("res", "resolution", { unit: "MP", description: "Sensor resolution", value: "12" }),
  attr("fps", "frame rate", { unit: "Hz" }),
  attr("pixels", "pixels", { type: "derived", formula: "[attr:res] * 1000000" }),
];

test("a new typed element gets copies of its type's attributes, with definition and default value", () => {
  const copies = attributesFromType(cameraType, typeAttributes);
  assert.deepEqual(copies.map((a) => a.name), ["resolution", "frame rate", "pixels"]);
  assert.equal(copies[0].unit, "MP");
  assert.equal(copies[0].description, "Sensor resolution");
  assert.equal(copies[0].value, "12");
  assert.deepEqual(copies[0].inheritedFrom, { nodeId: cameraType, attrId: "res" });
});

test("copies keep the type attribute ids, so derived formulas still find what they refer to", () => {
  const copies = attributesFromType(cameraType, typeAttributes);
  assert.equal(copies[2].formula, "[attr:res] * 1000000");
  assert.ok(copies.some((a) => a.id === "res"));
});

test("copies are independent of the type", () => {
  const typeList = [attr("opt", "mode", { type: "list", options: ["day", "night"] })];
  const [copy] = attributesFromType(cameraType, typeList);
  copy.options!.push("thermal");
  assert.deepEqual(typeList[0].options, ["day", "night"]);
});

test("unnamed or malformed type attributes are not copied", () => {
  assert.deepEqual(attributesFromType(cameraType, [attr("x", "  "), null, { name: "no id" }]), []);
  assert.deepEqual(attributesFromType(cameraType, undefined), []);
});

test("missing attributes: the ones the element has neither by id nor by name", () => {
  const element = [
    attr("res", "resolution"),
    attr("own", "Frame Rate"), // the element defined it itself, under another id
  ];
  assert.deepEqual(missingTypeAttributes(element, cameraType, cameraOnly(), NO_PARENTS).map((a) => a.name), ["pixels"]);
});

test("an attribute the element renamed is not offered again", () => {
  const element = attributesFromType(cameraType, typeAttributes).map((a) =>
    a.id === "fps" ? { ...a, id: "fps-copy", name: "fps" } : a,
  );
  assert.deepEqual(missingTypeAttributes(element, cameraType, cameraOnly(), NO_PARENTS), []);
});

// --- attributes along a Generalization --------------------------------------------

const deviceType = "mm:2:device";
const thermalType = "mm:2:thermal-camera";
const metamodel = [
  { id: deviceType, data: { attributes: [attr("mass", "mass", { unit: "g", value: "100" }), attr("res-d", "resolution", { unit: "px" })] } },
  { id: cameraType, data: { attributes: typeAttributes } },
  { id: thermalType, data: { attributes: [attr("range", "temperature range", { unit: "K" })] } },
];
// Thermal camera is a Camera, and a Camera is a Device.
const parents = new Map([
  [thermalType, new Set([cameraType])],
  [cameraType, new Set([deviceType])],
]);

test("an element also gets the attributes of the types its type specializes, nearest first", () => {
  const copies = attributesForElementOfType(thermalType, metamodel, parents);
  assert.deepEqual(copies.map((a) => a.name), ["temperature range", "resolution", "frame rate", "pixels", "mass"]);
  // Each copy says which type it came from.
  assert.deepEqual(copies.map((a) => a.inheritedFrom?.nodeId), [thermalType, cameraType, cameraType, cameraType, deviceType]);
});

test("an attribute defined closer to the type wins over one of the same name further up", () => {
  const copies = attributesForElementOfType(cameraType, metamodel, parents);
  const resolution = copies.filter((a) => a.name === "resolution");
  assert.equal(resolution.length, 1);
  assert.equal(resolution[0].unit, "MP", "Camera's own resolution, not Device's");
});

test("calculated values of a new element are worked out from its own starting values", () => {
  const copies = attributesForElementOfType(cameraType, metamodel, parents);
  assert.equal(copies.find((a) => a.name === "pixels")?.value, "12000000");
});

test("an element is offered what its type gained further up, too", () => {
  const element = attributesFromType(cameraType, typeAttributes);
  assert.deepEqual(missingTypeAttributes(element, cameraType, metamodel, parents).map((a) => a.name), ["mass"]);
});

test("a type that specializes nothing gives only its own attributes", () => {
  assert.deepEqual(
    attributesForElementOfType(deviceType, metamodel, parents).map((a) => a.name),
    ["mass", "resolution"],
  );
  assert.deepEqual(attributesForElementOfType("mm:2:unknown", metamodel, parents), []);
});

// Relationships: a model relationship gets the attributes of the metamodel relationship it is made from.
const comesFrom = {
  id: "mm:1:10:comes-from",
  attributes: [
    attr("cost", "cost", { unit: "EUR", value: "1" }),
    attr("share", "share"),
    attr("total", "total", { type: "derived", formula: "[attr:cost] * 2" }),
  ],
};

test("a relationship made from a metamodel relationship gets copies of its attributes, ids kept", () => {
  const copied = attributesFromRelation(comesFrom);
  assert.deepEqual(copied.map((a) => a.id), ["cost", "share", "total"]);
  assert.deepEqual(copied[0].inheritedFrom, { nodeId: comesFrom.id, attrId: "cost" });
  assert.equal(copied[0].value, "1", "the default value comes along");
  assert.equal(copied[2].value, "2", "a Derived Formula is calculated for the copy");
  assert.deepEqual(attributesFromRelation({ id: "plain" }), []);
  assert.deepEqual(attributesFromRelation(undefined), []);
});

test("the attributes a relationship is missing from its metamodel relationship are offered", () => {
  const [cost] = attributesFromRelation(comesFrom);
  assert.deepEqual(missingRelationAttributes([cost, attr("own", "Share")], comesFrom).map((a) => a.name), ["total"]);
  assert.deepEqual(missingRelationAttributes([], undefined), []);
});

test("choosing another metamodel relationship swaps the copied attributes and keeps entered values", () => {
  const before = [{ ...attributesFromRelation(comesFrom)[0], value: "7" }, attr("note", "note", { type: "string", value: "x" })];
  const next = attributesForRelationChange(before, {
    id: "mm:1:10:goes-to",
    attributes: [attr("cost", "cost", { value: "0" }), attr("distance", "distance")],
  });
  assert.deepEqual(next?.map((a) => [a.name, a.value]), [["cost", "7"], ["distance", ""], ["note", "x"]]);
  // No metamodel relationship any more: only its own attributes stay.
  assert.deepEqual(attributesForRelationChange(before, undefined)?.map((a) => a.name), ["note"]);
  assert.equal(attributesForRelationChange(attributesFromRelation(comesFrom), undefined), undefined);
});

test("a relationship's attributes are read from its stored data", () => {
  assert.equal(relationshipAttributesOf(undefined), undefined);
  assert.equal(relationshipAttributesOf({ attributes: [] }), undefined);
  assert.deepEqual(relationshipAttributesOf({ attributes: [{ name: "no id" }, attr("a", "a")] })?.map((a) => a.id), ["a"]);
});

test("what the type defines is its to change; an attribute that differs already is the element's (#640)", () => {
  const copies = attributesFromType(cameraType, typeAttributes);
  const own = attr("own", "mount");
  const cases: Array<[NodeAttribute, boolean, string?]> = [
    [copies[0], true],
    // By name, as in a file that does not say where it comes from.
    [attr("x", "Resolution "), true],
    [own, false],
    [{ ...copies[0], name: "sharpness" }, false, "name"],
    [{ ...copies[0], type: "string" }, false, "kind"],
    // Calculated here though the type leaves it open, and entered though it calculates: still the type's.
    [{ ...copies[0], type: "derived", formula: "3 * 4" }, true, "kind"],
    [{ ...copies[2], type: "number", value: "9" }, true, "kind"],
  ];
  for (const [attribute, defined, differs] of cases) {
    assert.equal(isDefinedByType(attribute, copies), defined, attribute.name);
    assert.equal(definitionsOwnToElement([attribute], copies)[0]?.differs, differs, attribute.name);
  }
  const mode = attr("mode", "mode", { type: "list", options: ["day", "night"] });
  assert.equal(definitionsOwnToElement([{ ...mode, options: ["day"] }], [mode])[0].differs, "options");
  assert.equal(isDefinedByType(copies[0], []), false, "without a type, everything is the element's");
});

test("a value other than the type's is marked, where the type gives one (#317)", () => {
  const [clock] = attributesFromType(cameraType, [attr("clock", "clock", { value: "3.1", unit: "GHz" })]);
  const marked = (own: Partial<NodeAttribute>, type: Partial<NodeAttribute> = {}) => !!otherValueOfType({ ...clock, ...own }, [{ ...clock, ...type }]);
  assert.equal(marked({}), false);
  assert.equal(marked({ value: "3.4" }), true);
  assert.equal(marked({ value: "" }), true);
  assert.equal(marked({ unit: "MHz" }), true);
  assert.equal(marked({ value: "3.4" }, { value: "" }), false, "a value the type leaves open is the element's to give");
  assert.equal(marked({ value: "[]", type: "multiselect" }, { value: "[]", type: "multiselect" }), false);
  const perEntry = { per: "gases", value: "", values: { hydrogen: "1" } };
  assert.equal(marked({ ...perEntry }, perEntry), false);
  assert.equal(marked({ ...perEntry, values: { hydrogen: "2" } }, perEntry), true);
  assert.equal(otherValueOfType(attr("own", "own", { value: "3" }), [clock]), undefined);
});
