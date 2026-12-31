import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { createApp } from "./app";
import type { DatabaseHandle } from "./db";
import { createTestDatabase } from "./testing/test-db";

/*
 * Ecore and XMI files through the API: what Symlit exports comes back whole,
 * with the metamodel of the workspace or with the one from its file, and a
 * file from another tool gets a readable diagram.
 */

let database: DatabaseHandle;
let baseUrl: string;
let closeServer: () => Promise<void>;

before(async () => {
  database = await createTestDatabase();
  const { httpServer } = await createApp(
    { env: "test", port: 0, host: "127.0.0.1", database: { driver: "pglite", dataDir: null }, localUserName: "Test Engineer", allowedHosts: [], features: { ai: false } },
    { requestLogging: false },
  );
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
  closeServer = () => new Promise((resolve) => httpServer.close(() => resolve()));
});

after(async () => {
  await closeServer();
  await database.close();
});

const send = (method: string, path: string, body?: unknown) =>
  fetch(`${baseUrl}${path}`, { method, headers: { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
async function call(method: string, path: string, body?: unknown) {
  const response = await send(method, path, body);
  // The answers are read as they are; their shapes are what the tests are about.
  const json = (await response.json()) as any;
  assert.ok(response.ok, JSON.stringify(json));
  return json;
}
const exported = async (id: number, format: string) => (await send("POST", `/api/projects/${id}/export`, { format, includePatterns: true })).text();

const gases = [{ id: "gases", name: "Gases", entries: [{ id: "hydrogen", name: "H2" }, { id: "nitrogen", name: "N2" }] }];
const position = { x: 40, y: 60 };
const flow = { id: "flow", name: "flow", type: "number", unit: "kg/h", value: "", per: "gases" };
const streamType = { id: "stream", type: "partdef", position, data: { label: "Stream", type: "Object", attributes: [flow, { id: "total", name: "total", type: "derived", unit: "kg/h", formula: "sum([flow])", value: "" }] } };
const unitType = { id: "unit", type: "partdef", position: { x: 440, y: 60 }, data: { label: "Unit", type: "Object" } };
const stream = (id: string, values: Record<string, string>, more: object = {}) => ({
  id, type: "part", position,
  data: { label: id, type: "Stream", typeId: "mm:1:stream", inheritStyle: true, attributes: [{ ...flow, values, inheritedFrom: { nodeId: "mm:1:stream", attrId: "flow" }, ...more }] },
});
const unit = (id: string, x: number) => ({ id, type: "part", position: { x, y: 300 }, data: { label: id, type: "Unit", typeId: "mm:1:unit", inheritStyle: true } });
const holds = (id: string, source: string, more: object = {}) => ({ id, source, target: "feed", edgeType: "composition", sourceHandle: "right", targetHandle: "left", data: { edgeType: "composition", label: "holds", relationId: "holds", ...more } });
const plant = {
  export: { version: 1 },
  project: { id: 2, name: "Ammonia loop", description: "One loop", projectType: "instance", referencedMetamodels: [1] },
  views: [
    { id: 2, name: "Plant", nodes: [stream("feed", { hydrogen: "90", nitrogen: "30" }, { range: { min: "1", max: "95" } }), unit("mixer", 40), unit("reactor", 440)], edges: [holds("e1", "mixer"), holds("e2", "reactor")] },
    { id: 3, name: "Reactor", description: "Close up", nodes: [stream("feed", {}), unit("reactor", 900)], edges: [holds("e3", "reactor", { copyOf: "e2" })] },
  ],
  referencedMetamodels: [
    {
      project: { id: 1, name: "Streams", projectType: "metamodel", valueLists: gases },
      views: [
        { id: 1, name: "Types", nodes: [streamType, unitType], edges: [{ id: "holds", source: "unit", target: "stream", edgeType: "composition", data: { edgeType: "composition", label: "holds" } }] },
        { id: 4, name: "Streams only", nodes: [{ ...streamType, position: { x: 7, y: 9 } }], edges: [] },
      ],
      patterns: [{ id: 5, name: "Unit with feed", nodes: [{ ...unit("p-unit", 0), data: { label: "{name}", type: "Unit", typeId: "mm:1:unit" } }], edges: [] }],
    },
  ],
};

/** A project as its own JSON export has it, without what every import makes anew. */
async function contentOf(id: number) {
  const file = JSON.parse(await exported(id, "json"));
  const labels = new Map(file.views.flatMap((view: any) => view.nodes.map((node: any) => [node.id, node.data.label])));
  return {
    description: file.project.description,
    views: file.views.map((view: any) => ({
      name: view.name,
      description: view.description || "",
      nodes: view.nodes.map((node: any) => ({ label: node.data.label, position: node.position, flow: node.data.attributes?.find((attribute: any) => attribute.name === "flow") }))
        .map(({ flow: held, ...node }: any) => ({ ...node, values: held?.values, range: held?.range, per: held?.per }))
        .sort((a: any, b: any) => a.label.localeCompare(b.label)),
      edges: view.edges.map((edge: any) => [labels.get(edge.source), edge.data.label, labels.get(edge.target), edge.sourceHandle, Boolean(edge.data.copyOf)]),
    })),
  };
}

test("a model comes back from its XMI file whole, on the workspace's metamodel and on the one of its Ecore file", async () => {
  const { project } = await call("POST", "/api/projects/import", plant);
  const [metamodelId] = (await call("GET", `/api/projects/${project.id}`)).referencedMetamodels;
  const before = await contentOf(project.id);
  assert.equal(before.views[0].edges.length, 2);
  const [xmi, ecore] = [await exported(project.id, "xmi"), await exported(metamodelId, "ecore")];

  const onOurs = await call("POST", "/api/projects/import-ecore", { xmi, name: "Ammonia loop (1)" });
  assert.deepEqual(onOurs.notes, []);
  assert.match(onOurs.project.name, /^Ammonia loop/);
  assert.deepEqual((await call("GET", `/api/projects/${onOurs.project.id}`)).referencedMetamodels, [metamodelId]);
  assert.deepEqual(await contentOf(onOurs.project.id), before);

  // Without the metamodel here, its file brings lists, patterns and diagrams along.
  await call("PATCH", `/api/projects/${metamodelId}`, { name: "Renamed" });
  const onItsOwn = await call("POST", "/api/projects/import-ecore", { xmi, ecore });
  assert.deepEqual(await contentOf(onItsOwn.project.id), before);
  const [copyId] = (await call("GET", `/api/projects/${onItsOwn.project.id}`)).referencedMetamodels;
  assert.notEqual(copyId, metamodelId);
  const copy = JSON.parse(await exported(copyId, "json"));
  assert.deepEqual(copy.project.valueLists, gases);
  assert.deepEqual(copy.views.map((view: any) => [view.name, view.nodes.length]), [["Types", 2], ["Streams only", 1]]);
  assert.deepEqual(copy.patterns.map((pattern: any) => pattern.name), ["Unit with feed"]);
  const total = (await call("GET", `/api/projects/${onItsOwn.project.id}/graph`)).elements.flatMap((element: any) => element.attributes ?? []).find((attribute: any) => attribute.name === "total");
  assert.equal(total.value, "120");
});

test("a class diagram from another tool is laid out", async () => {
  const names = ["Shop", "Order", "Line", "Item", "Person"];
  const classes = names.map((name, index) => `<eClassifiers xsi:type="ecore:EClass" name="${name}">${index ? `<eStructuralFeatures xsi:type="ecore:EReference" name="of" eType="#//${names[index - 1]}"/>` : ""}</eClassifiers>`);
  const { firstViewId } = await call("POST", "/api/projects/import-ecore", { ecore: `<ecore:EPackage name="shop" nsURI="urn:shop">${classes.join("")}</ecore:EPackage>` });
  const { edges } = await call("GET", `/api/views/${firstViewId}/flow`);
  assert.equal(edges.length, 4);
  assert.ok(edges.every((edge: any) => edge.data.route && edge.sourceHandle && edge.targetHandle), "every line has a route");
});

test("a model from another tool goes back to it under its own namespace (#655)", async () => {
  const nsURI = "http://city.example/bikes";
  const ecoreOf = (more = "") => `<ecore:EPackage xmlns:ecore="http://www.eclipse.org/emf/2002/Ecore" name="bikes" nsURI="${nsURI}" nsPrefix="b"><eClassifiers xsi:type="ecore:EClass" name="Station"><eStructuralFeatures xsi:type="ecore:EAttribute" name="name" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EString"/><eStructuralFeatures xsi:type="ecore:EAttribute" name="docks" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EInt"/>${more}</eClassifiers></ecore:EPackage>`;
  const xmi = `<b:Station xmi:version="2.0" xmlns:xmi="http://www.omg.org/XMI" xmlns:b="${nsURI}" name="Town Hall" docks="16"/>`;
  const { project } = await call("POST", "/api/projects/import-ecore", { ecore: ecoreOf(), xmi });
  const metamodelOf = async (id: number) => (await call("GET", `/api/projects/${id}`)).referencedMetamodels[0];
  const metamodelId = await metamodelOf(project.id);
  await call("PATCH", `/api/projects/${metamodelId}`, { name: "Bikes of the city" });
  const again = await exported(project.id, "xmi");
  assert.match(again, /<b:Station [^>]*name="Town Hall" docks="16"/);
  assert.ok(again.includes(`xmlns:b="${nsURI}"`));
  assert.ok((await exported(metamodelId, "ecore")).includes(`nsURI="${nsURI}"`));

  // The model alone uses the metamodel that is here, by its namespace.
  const alone = await call("POST", "/api/projects/import-ecore", { xmi: again });
  assert.equal(await metamodelOf(alone.project.id), metamodelId);
  // An Ecore file of the other tool is read: it can say more than the one imported before.
  const newer = ecoreOf('<eStructuralFeatures xsi:type="ecore:EAttribute" name="opened" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EInt"/>');
  const second = await call("POST", "/api/projects/import-ecore", { ecore: newer, xmi: xmi.replace("/>", ' opened="2014"/>') });
  assert.deepEqual(second.notes, []);
  assert.notEqual(await metamodelOf(second.project.id), metamodelId);
});
