import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { createApp } from "./app";
import type { DatabaseHandle } from "./db";
import { createTestDatabase } from "./testing/test-db";

let database: DatabaseHandle;
let baseUrl: string;
let closeServer: () => Promise<void>;

before(async () => {
  database = await createTestDatabase();
  const { httpServer } = await createApp(
    { env: "test", port: 0, host: "127.0.0.1", database: { driver: "pglite", dataDir: null }, seedDemo: false, localUserName: "Test Engineer", allowedHosts: [], features: { ai: false } },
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
  fetch(`${baseUrl}${path}`, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
async function call(method: string, path: string, body?: unknown) {
  const response = await send(method, path, body);
  assert.ok(response.ok, `${method} ${path}: ${response.status} ${await response.clone().text()}`);
  // The answers are read as they are; their shapes are what the test is about.
  return response.json() as Promise<any>;
}

const gases = [{ id: "gases", name: "Gases", entries: [{ id: "hydrogen", name: "H2" }, { id: "nitrogen", name: "N2" }] }];
const streamAttributes = (inherited: boolean, values: Record<string, string>) => [
  { id: "flow", name: "flow", type: "number", unit: "kg/h", value: "", per: "gases", values, range: { max: "80" }, visibility: "public" },
  { id: "total", name: "total", type: "derived", unit: "kg/h", value: "", formula: "sum([attr:flow])", visibility: "public" },
  { id: "share", name: "share", type: "derived", unit: "", value: "", per: "gases", values: {}, formula: "[attr:flow] / [attr:total]", visibility: "public" },
].map((attribute) => (inherited ? { ...attribute, inheritedFrom: { nodeId: "mm:1:stream", attrId: attribute.id } } : attribute));

const metamodel = {
  id: 1,
  name: "Process",
  description: "",
  projectType: "metamodel",
  referencedMetamodels: [],
  metamodelSetup: null,
  valueLists: gases,
};
const modelFile = {
  export: { version: 1, kind: "instance-model" },
  project: { id: 2, name: "Plant", description: "", projectType: "instance", referencedMetamodels: [1], metamodelSetup: null },
  views: [
    {
      id: 2,
      name: "Plant",
      description: "",
      modelRules: [],
      nodes: [{ id: "feed", type: "part", position: { x: 0, y: 0 }, data: { label: "Feed", type: "Stream", typeId: "mm:1:stream", attributes: streamAttributes(true, { hydrogen: "90", nitrogen: "30" }) } }],
      edges: [],
    },
  ],
  patterns: [],
  referencedMetamodels: [
    {
      project: metamodel,
      views: [{ id: 1, name: "Types", description: "", modelRules: [], nodes: [{ id: "stream", type: "partdef", position: { x: 0, y: 0 }, data: { label: "Stream", attributes: streamAttributes(false, {}) } }], edges: [] }],
    },
  ],
};

test("a metamodel's list: imported, calculated and validated per entry in its model, and carried by the file", async () => {
  const { project } = await call("POST", "/api/projects/import", modelFile);
  const [metamodelId] = (await call("GET", `/api/projects/${project.id}`)).referencedMetamodels;
  assert.deepEqual((await call("GET", `/api/projects/${metamodelId}`)).valueLists, gases);

  const graph = await call("GET", `/api/projects/${project.id}/graph`);
  const attribute = (name: string) => graph.elements[0].attributes.find((candidate: { name: string }) => candidate.name === name);
  assert.equal(attribute("total").value, "120");
  assert.deepEqual(attribute("share").values, { hydrogen: "0.75", nitrogen: "0.25" });

  // Its range is checked for each gas, and the message says which.
  const { issues } = await call("POST", `/api/projects/${project.id}/validate`, {});
  assert.deepEqual(issues.map(({ message }: { message: string }) => message), ['"flow for H2": 90 kg/h is above its highest value, 80 kg/h.']);

  const file = await call("POST", `/api/projects/${project.id}/export`, { format: "json" });
  assert.deepEqual(file.referencedMetamodels[0].project.valueLists, gases);
  const again = await call("POST", "/api/projects/import", file);
  assert.equal((await call("GET", `/api/projects/${again.project.id}/graph`)).elements[0].attributes.find(({ name }: { name: string }) => name === "total").value, "120");
});

test("exports without lists have an attribute for each entry, with its value and readable formulas", async () => {
  const { project } = await call("POST", "/api/projects/import", modelFile);
  const [metamodelId] = (await call("GET", `/api/projects/${project.id}`)).referencedMetamodels;
  const exported = async (id: number, format: string) => {
    const response = await send("POST", `/api/projects/${id}/export`, { format });
    assert.ok(response.ok, `${format}: ${response.status}`);
    return response.text();
  };
  const cell = /"(\[\{.*\}\])"/.exec(await exported(project.id, "elements-csv"))![1].replace(/""/g, '"');
  assert.deepEqual(
    (JSON.parse(cell) as Array<{ name: string; value: string; formula?: string }>).map(({ name, value, formula }) => [name, value, formula ?? ""]),
    [
      ["flow for H2", "90", ""],
      ["flow for N2", "30", ""],
      ["total", "120", "sum([flow])"],
      ["share for H2", "0.75", "[flow] / [attr:total]"],
      ["share for N2", "0.25", "[flow] / [attr:total]"],
    ],
  );
  const ecore = await exported(metamodelId, "ecore");
  assert.match(ecore, /name="flowForH2"/);
  const xmi = await exported(project.id, "xmi");
  assert.match(xmi, /flowForH2="90"/);
  assert.match(xmi, /flowForN2="30"/);
});

test("a list is saved on the metamodel, and one that formulas could not name is refused", async () => {
  const project = await call("POST", "/api/projects", { name: "Costs", description: "", projectType: "metamodel" });
  const months = [{ id: "months", name: "Months", entries: [{ id: "january", name: "January" }] }];
  await call("PATCH", `/api/projects/${project.id}`, { valueLists: months });
  assert.deepEqual((await call("GET", `/api/projects/${project.id}`)).valueLists, months);

  const twice = [{ ...months[0], entries: [{ id: "january", name: "January" }, { id: "second", name: "january" }] }];
  const refused = await send("PATCH", `/api/projects/${project.id}`, { valueLists: twice });
  assert.equal(refused.status, 400);
  assert.deepEqual((await call("GET", `/api/projects/${project.id}`)).valueLists, months);
});
