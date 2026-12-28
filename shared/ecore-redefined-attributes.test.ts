import assert from "node:assert/strict";
import test from "node:test";
import { metamodelToEcore, modelToXmi, type EcoreSourceProject } from "./ecore-export";
import { xmiToProjectFile } from "./ecore-import";
import { missingTypeAttributeCopies } from "./type-attributes";

/*
 * A type can redefine an attribute of the type it specializes: with another
 * formula, another start value, or calculated where the general one is
 * entered. Ecore has the attribute once, on the general type. An element read
 * from XMI has its own type's version, as an element made in the editor has.
 */

type Attribute = Record<string, unknown> & { id: string; name: string };

const block: Attribute[] = [
  { id: "b-availability", name: "availability", type: "number", unit: "%", value: "" },
  { id: "b-downtime", name: "downtime", type: "derived", unit: "h", value: "", formula: "(100 - [availability]) * 87.6" },
  { id: "b-zone", name: "zone", type: "list", unit: "", value: "", options: ["EU west", "EU north"] },
];
const service: Attribute[] = [
  { id: "s-sla", name: "SLA", type: "number", unit: "%", value: "" },
  { id: "s-availability", name: "Availability", type: "derived", unit: "%", value: "", formula: "[SLA]" },
  { id: "s-zone", name: "zone", type: "list", unit: "", value: "EU north", options: ["EU west", "EU north"] },
];
const external: Attribute[] = [
  { id: "e-downtime", name: "downtime", type: "number", unit: "h", value: "" },
  { id: "e-availability", name: "availability", type: "number", unit: "%", value: "99", description: "As its contract says" },
];
const attributesByType = new Map<string, unknown>([["block", block], ["service", service], ["external", external]]);
const parents = new Map([["service", new Set(["block"])], ["external", new Set(["service"])]]);

const type = (id: string, label: string) => ({ id, projectId: 1, type: "partdef", position: { x: 0, y: 0 }, data: { label, type: "Object", attributes: attributesByType.get(id) } });
const metamodel = {
  project: { id: 1, name: "Availability", projectType: "metamodel", referencedMetamodels: [] },
  views: [{
    name: "Types",
    nodes: [type("block", "Block"), type("service", "Service"), type("external", "External service")],
    edges: Array.from(parents, ([source, [target]]) => ({ id: `${source}-is-a`, source, target, edgeType: "generalization", data: { edgeType: "generalization" } })),
  }],
} as EcoreSourceProject;

/** An element as the editor makes it, with the values given. */
const element = (typeId: string, label: string, values: Record<string, string>) => ({
  id: label,
  type: "part",
  position: { x: 0, y: 0 },
  data: {
    label,
    typeId: `mm:1:${typeId}`,
    attributes: missingTypeAttributeCopies([], typeId, attributesByType, parents).map((attribute) => ({ ...attribute, value: values[String(attribute.name)] ?? attribute.value })),
  },
});
const modelOf = (...nodes: Array<ReturnType<typeof element>>) =>
  ({ project: { id: 2, name: "Shop", projectType: "instance", referencedMetamodels: [1] }, views: [{ name: "Shop", nodes, edges: [] }] }) as EcoreSourceProject;

const roundTrip = (model: EcoreSourceProject) => {
  const xmi = modelToXmi(model, [metamodel]);
  const { file } = xmiToProjectFile(xmi, metamodelToEcore(metamodel), "Shop");
  const nodes = file.views![0].nodes as Array<{ id: string; data: { attributes: Attribute[] } }>;
  return { xmi, attributes: new Map(nodes.map((node) => [node.id, node.data.attributes])) };
};

const sorted = (attributes: Attribute[]) => [...attributes].sort((a, b) => a.id.localeCompare(b.id));

test("an element read from XMI has the attributes of its own type, not of the general one", () => {
  const nodes = [
    element("block", "Rack", { availability: "99.5", zone: "EU west" }),
    element("service", "Database", { SLA: "99.95", zone: "EU west" }),
  ];
  const { attributes } = roundTrip(modelOf(...nodes));
  for (const node of nodes) assert.deepEqual(sorted(attributes.get(node.id)!), sorted(node.data.attributes as Attribute[]), node.id);
  const availability = attributes.get("Database")!.filter((attribute) => attribute.name.toLowerCase() === "availability");
  assert.deepEqual(availability.map(({ type, formula, inheritedFrom }) => ({ type, formula, inheritedFrom })), [
    { type: "derived", formula: "[SLA]", inheritedFrom: { nodeId: "service", attrId: "s-availability" } },
  ]);
});

test("the nearest type's version counts when several redefine an attribute", () => {
  const { attributes } = roundTrip(modelOf(element("external", "Payment API", { SLA: "99.9", availability: "98.5" })));
  const availability = attributes.get("Payment API")!.find((attribute) => attribute.name === "availability")!;
  assert.deepEqual([availability.type, availability.value, availability.description], ["number", "98.5", "As its contract says"]);
});

test("a value entered where the general type calculates one is counted as left out", () => {
  const { xmi, attributes } = roundTrip(modelOf(element("external", "Payment API", { downtime: "12" })));
  assert.match(xmi, /<!-- 1 value\(s\) without an attribute in the metamodel \(or where it calculates one/);
  assert.equal(attributes.get("Payment API")!.find((attribute) => attribute.name === "downtime")!.value, "");
});

test("the last calculated value of a redefined attribute is not written as an entered one", () => {
  const node = element("service", "Database", { SLA: "99.95", Availability: "99.95" });
  assert.doesNotMatch(roundTrip(modelOf(node)).xmi, / availability=/);
});
