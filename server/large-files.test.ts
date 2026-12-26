import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { backupSizeProblem } from "@shared/import-limits";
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

async function call(method: string, path: string, body?: unknown) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  // The answers are read as they are; their shapes are what the test is about.
  return { status: response.status, json: (await response.json()) as any };
}

const megabytes = (count: number) => "x".repeat(count * 1024 * 1024);
const attributes = (force: string) => [
  { id: "bore", name: "bore", type: "number", unit: "mm", value: "63" },
  { id: "supply", name: "supply needed", type: "number", unit: "bar", value: "6" },
  { id: "force", name: "force", type: "derived", unit: "N", value: force, formula: "[bore] ^ 2 * pi / 4 * [supply needed] * 0.1" },
];
const file = (description: string, force = "") => ({
  export: { version: 1, kind: "instance-model" },
  project: { id: 2, name: "Large", description: "", projectType: "instance", referencedMetamodels: [], metamodelSetup: null },
  views: [
    {
      id: 2,
      name: "Diagram",
      description: "",
      modelRules: [],
      nodes: [
        { id: "a", type: "part", position: { x: 0, y: 0 }, data: { label: "Unit", description, attributes: attributes(force) } },
        { id: "b", type: "part", position: { x: 300, y: 0 }, data: { label: "Other" } },
      ],
      edges: [{ id: "ab", source: "a", target: "b", edgeType: "association", data: { label: "drives", attributes: attributes(force) } }],
    },
  ],
  patterns: [],
  referencedMetamodels: [],
});

test("a backup of more than 10 MB is restored (#526)", async () => {
  for (let count = 0; count < 2; count += 1) assert.equal((await call("POST", "/api/projects/import", file(megabytes(6)))).status, 201);
  const backup = await call("GET", "/api/workspace/backup");
  assert.equal(backupSizeProblem(backup.json), null);
  const restored = await call("POST", "/api/projects/import", backup.json);
  assert.equal(restored.status, 201, restored.json.message);
  assert.equal(restored.json.createdProjects, 2);
});

test("a project of nearly the largest size is imported and read again", async () => {
  const large = file("");
  large.views[0].nodes = Array.from({ length: 11 }, (_, index) => ({ id: `n${index}`, type: "part", position: { x: 0, y: 0 }, data: { label: `Unit ${index}`, description: megabytes(1), attributes: [] } }));
  large.views[0].edges = [];
  const { status, json } = await call("POST", "/api/projects/import", large);
  assert.equal(status, 201, json.message);
  assert.equal((await call("GET", `/api/projects/${json.project.id}/graph`)).json.elements.length, 11);
});

test("a large file is also compared with the workspace's metamodels before its import (#58)", async () => {
  const { status, json } = await call("POST", "/api/projects/import/check", file(megabytes(11)));
  assert.equal(status, 200, json.message);
  assert.deepEqual(json.metamodels, []);
});

test("what is too large is refused with the limit, and the workspace goes on working", async () => {
  const total = await call("POST", "/api/projects/import", { text: megabytes(101) });
  assert.equal(total.status, 413);
  assert.match(total.json.message, /100 MB/);
  const tooLarge = file(megabytes(13));
  const project = await call("POST", "/api/projects/import", tooLarge);
  assert.equal(project.status, 400);
  assert.match(project.json.message, /"Large" has 14 MB; one project can have up to 12 MB/);
  assert.equal(backupSizeProblem({ projects: [tooLarge] }), project.json.message);
  const other = await call("POST", "/api/projects", { name: megabytes(11) });
  assert.equal(other.status, 413);
  assert.match(other.json.message, /10 MB/);
  assert.equal((await call("GET", "/api/projects")).status, 200);
});

test("a Derived Formula is calculated after an import, whatever value the file holds (#525)", async () => {
  for (const stored of ["9999", ""]) {
    const { json } = await call("POST", "/api/projects/import", file("", stored));
    const graph = (await call("GET", `/api/projects/${json.project.id}/graph`)).json;
    const exported = (await call("POST", `/api/projects/${json.project.id}/export`, { format: "json" })).json;
    const forceOf = (item: any) => item.attributes.find((attribute: any) => attribute.name === "force").value;
    const unit = (elements: any[], name: (element: any) => string) => elements.find((element) => name(element) === "Unit");
    assert.equal(forceOf(unit(graph.elements, (element) => element.name)), "1870.347186");
    assert.equal(forceOf(unit(exported.views[0].nodes, (node) => node.data.label).data), "1870.347186");
    assert.equal(forceOf(exported.views[0].edges[0].data), "1870.347186");
  }
});
