import assert from "node:assert/strict";
import test from "node:test";
import { modelToXmi, type EcoreSourceProject } from "./ecore-export";
import { parseXml, type XmlElement } from "./xml";

/*
 * How the XMI export nests parts in their wholes: each part once, under the
 * whole's reference for it, in the order the compositions are drawn; a second
 * whole, and a composition that closes a cycle, are left out and counted.
 */

const metamodel: EcoreSourceProject = {
  project: { id: 1, name: "Plant", projectType: "metamodel", referencedMetamodels: [] },
  views: [
    {
      name: "Types",
      nodes: [
        { id: "unit", projectId: 1, type: "partdef", position: { x: 0, y: 0 }, data: { label: "Unit", type: "Object" } },
        { id: "pump", projectId: 1, type: "partdef", position: { x: 0, y: 0 }, data: { label: "Pump", type: "Object" } },
      ],
      edges: [
        { id: "units", source: "unit", target: "unit", edgeType: "composition", data: { edgeType: "composition", label: "units" } },
        { id: "pumps", source: "unit", target: "pump", edgeType: "composition", data: { edgeType: "composition", label: "pumps" } },
        { id: "feeds", source: "pump", target: "unit", edgeType: "association", data: { edgeType: "association", label: "feeds" } },
      ],
    },
  ],
};

const element = (id: string, type: "unit" | "pump") => ({
  id,
  type: "part",
  position: { x: 0, y: 0 },
  data: { label: id, type: type === "unit" ? "Unit" : "Pump", typeId: `mm:1:${type}` },
});
const edge = (relation: "units" | "pumps" | "feeds", source: string, target: string) => ({
  id: `${source}-${relation}-${target}`,
  source,
  target,
  edgeType: relation === "feeds" ? "association" : "composition",
  data: { edgeType: relation === "feeds" ? "association" : "composition", label: relation, relationId: relation },
});

const model: EcoreSourceProject = {
  project: { id: 2, name: "Works", projectType: "instance", referencedMetamodels: [1] },
  views: [
    {
      name: "Works",
      nodes: [
        element("site", "unit"),
        element("p1", "pump"),
        element("hall", "unit"),
        element("p2", "pump"),
        element("p3", "pump"),
        element("loopA", "unit"),
        element("loopB", "unit"),
      ],
      edges: [
        edge("pumps", "site", "p1"),
        edge("units", "site", "hall"),
        edge("pumps", "site", "p2"),
        edge("pumps", "hall", "p3"),
        // A second whole for p3: only in the annotations.
        edge("pumps", "site", "p3"),
        edge("feeds", "p1", "hall"),
        edge("feeds", "p1", "loopA"),
        // loopA and loopB contain each other: one of the two is only in the annotations.
        edge("units", "loopA", "loopB"),
        edge("units", "loopB", "loopA"),
      ],
    },
  ],
};

const outline = (node: XmlElement): string => {
  const inside = node.children.filter((child) => child.attributes["xmi:id"]).map(outline);
  return `${node.name}#${node.attributes["xmi:id"]}${inside.length ? `(${inside.join(" ")})` : ""}`;
};

test("parts are written inside their whole, grouped by reference in the order drawn", () => {
  const xmi = modelToXmi(model, [metamodel]);
  const root = parseXml(xmi);
  assert.deepEqual(root.children.filter((child) => child.name !== "ecore:EAnnotation").map(outline), [
    "plant:Unit#site(pumps#p1 pumps#p2 units#hall(pumps#p3))",
    "plant:Unit#loopB(units#loopA)",
  ]);
  const p1 = root.children[0].children[0];
  assert.equal(p1.attributes.feeds, "hall loopA");
  assert.match(xmi, /2 composition\(s\) are in the annotations at the end/);
});
