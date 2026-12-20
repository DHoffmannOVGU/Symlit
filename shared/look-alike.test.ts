import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { alikeTypes, lookAlike, patternNameOf, usualStructure, type AlikeElement, type AlikeGraph, type AlikeRelationship } from "./look-alike";

const element = (id: string, type: string, attributes: AlikeElement["attributes"] = []): AlikeElement => ({ id, name: id, type, typeId: `t:${type}`, attributes });
const relate = (source: string, name: string, target: string, kind = "association"): AlikeRelationship => ({ source, target, name, kind });

/** Four stations on one line; each has a platform of its own, one has no lift, one has a kiosk. */
function stations(): AlikeGraph {
  const elements = [element("Line 1", "Line")];
  const relationships: AlikeRelationship[] = [];
  for (const name of ["A", "B", "C", "D"]) {
    elements.push(element(name, "Station", [{ name: "opened", value: name === "D" ? "" : "2019" }, { name: "gauge", value: "1435", unit: "mm" }]));
    elements.push(element(`${name} platform`, "Platform"));
    relationships.push(relate("Line 1", "serves", name), relate(name, "has platform", `${name} platform`, "composition"));
    if (name !== "D") {
      elements.push(element(`${name} lift`, "Lift"));
      relationships.push(relate(name, "has lift", `${name} lift`, "composition"));
    }
  }
  elements.push(element("Kiosk", "Shop"));
  relationships.push(relate("A", "rents to", "Kiosk"));
  return { elements, relationships };
}

describe("lookAlike", () => {
  const graph = stations();
  const station = lookAlike(graph).find((entry) => entry.type === "Station")!;
  const column = (relationship: string) => station.columns.findIndex((entry) => entry.relationship === relationship);

  test("says what all, most and hardly any elements of a type have", () => {
    assert.equal(station.elements, 4);
    assert.equal(station.columns[column("serves")].standing, "always");
    assert.equal(station.columns[column("serves")].direction, "in");
    assert.equal(station.columns[column("has lift")].standing, "usual");
    assert.equal(station.columns[column("rents to")].standing, "rare");
  });

  test("names the odd ones out", () => {
    const missing = station.findings.find((finding) => finding.kind === "missing");
    assert.deepEqual(missing && missing.kind === "missing" ? missing.elements.map((entry) => entry.name) : null, ["D"]);
    const extra = station.findings.find((finding) => finding.kind === "extra");
    assert.deepEqual(extra && extra.kind === "extra" ? extra.elements.map((entry) => entry.name) : null, ["A"]);
    assert.equal(station.odd, 1);
    assert.deepEqual(station.shapes.map((shape) => shape.elements), [2, 1, 1]);
  });

  test("reads the entered values: the same everywhere, and missing on a few", () => {
    assert.deepEqual(station.findings.find((finding) => finding.kind === "same-value"), { kind: "same-value", attribute: "gauge", value: "1435", unit: "mm" });
    const unfilled = station.findings.find((finding) => finding.kind === "unfilled");
    assert.deepEqual(unfilled && unfilled.kind === "unfilled" ? [unfilled.attribute, unfilled.elements.map((entry) => entry.name)] : null, ["opened", ["D"]]);
  });

  test("leaves types with fewer than three elements alone", () => {
    assert.deepEqual(lookAlike(graph).map((entry) => entry.type).sort(), ["Lift", "Platform", "Station"]);
  });

  test("takes a pattern from an element with nothing odd: parts are copied, what is shared is a slot", () => {
    const structure = usualStructure(graph, station);
    assert.ok(["B", "C"].includes(structure.rootId));
    assert.deepEqual(structure.copies.sort(), [`${structure.rootId} lift`, `${structure.rootId} platform`]);
    assert.deepEqual(structure.slots, ["Line 1"]);
    assert.equal(structure.relationships.length, 3);
  });

  test("finds a split that several relationships agree on", () => {
    const elements = ["P1", "P2", "P3", "P4", "P5", "P6"].map((id) => element(id, "Pump"));
    elements.push(element("Drive", "Motor"), element("Panel", "Control"));
    const relationships = ["P1", "P2", "P3"].flatMap((id) => [relate(id, "driven by", "Drive"), relate("Panel", "controls", id)]);
    const pump = lookAlike({ elements, relationships }).find((entry) => entry.type === "Pump")!;
    const splits = pump.findings.filter((finding) => finding.kind === "split");
    assert.equal(splits.length, 1);
    assert.equal(splits[0].kind === "split" ? splits[0].columns.length : 0, 2);
  });

  test("counts the other end as the type the metamodel relationship names, and looks at a type with its kinds", () => {
    const elements = [
      { ...element("Majors", "Majors"), typeId: "majors" },
      { ...element("Minors", "Minors"), typeId: "minors" },
      { ...element("Resus", "Resus"), typeId: "resus" },
      ...["N1", "N2", "N3"].map((id) => ({ ...element(id, "Nurse team"), typeId: "nurse" })),
    ];
    const relationships = [
      { ...relate("N1", "staffs", "Majors"), relationId: "staffs" },
      { ...relate("N2", "staffs", "Minors"), relationId: "staffs" },
      { ...relate("N3", "staffs", "Resus"), relationId: "staffs" },
    ];
    const options = {
      parents: new Map([["majors", new Set(["zone"])], ["minors", new Set(["zone"])], ["resus", new Set(["zone"])]]),
      typeNames: new Map([["zone", "Zone"], ["majors", "Majors"], ["minors", "Minors"], ["resus", "Resus"], ["nurse", "Nurse team"]]),
      relationEnds: new Map([["staffs", { sourceTypeId: "nurse", targetTypeId: "zone" }]]),
    };
    const found = lookAlike({ elements, relationships }, options);
    const nurses = found.find((entry) => entry.type === "Nurse team")!;
    assert.deepEqual(nurses.columns.map((entry) => [entry.otherType, entry.standing]), [["Zone", "always"]]);
    const zones = found.find((entry) => entry.type === "Zone")!;
    assert.equal(zones.kinds, 3);
    assert.equal(zones.elements, 3);
    // Without the metamodel's word every nurse team staffs something else.
    assert.equal(lookAlike({ elements, relationships }).find((entry) => entry.type === "Nurse team")!.columns.length, 3);
  });
});

describe("alikeTypes", () => {
  test("pairs types whose elements have the same values and relationships", () => {
    const attributes = [{ name: "power", value: "5" }, { name: "mass", value: "9" }];
    const elements = [element("Hall", "Building"), element("P1", "Pump", attributes), element("B1", "Blower", attributes), element("T1", "Tank", [{ name: "volume", value: "3" }])];
    const relationships = [relate("Hall", "houses", "P1"), relate("Hall", "houses", "B1"), relate("Hall", "houses", "T1")];
    const pairs = alikeTypes({ elements, relationships });
    assert.deepEqual(pairs.map((pair) => [pair.a.type, pair.b.type, pair.likeness]), [["Pump", "Blower", 1]]);
    // A type that already specializes the other is not a finding.
    assert.equal(alikeTypes({ elements, relationships }, { parents: new Map([["t:Blower", new Set(["t:Pump"])]]) }).length, 0);
  });
});

test("patternNameOf takes the root's name out of a copied element's name", () => {
  assert.equal(patternNameOf("Orientkaj platform 1", "Orientkaj"), "{name} platform 1");
  assert.equal(patternNameOf("Platform 1", "Orientkaj"), "Platform 1");
});
