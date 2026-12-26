import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { createApp } from "./app";
import type { DatabaseHandle } from "./db";
import { createTestDatabase } from "./testing/test-db";

// Restoring a metamodel reaches the models made from it, as saving it does (#280).

let database: DatabaseHandle;
let baseUrl: string;
let closeServer: () => Promise<void>;

before(async () => {
  database = await createTestDatabase();
  const { httpServer } = await createApp(
    {
      env: "test",
      port: 0,
      host: "127.0.0.1",
      database: { driver: "pglite", dataDir: null },
      seedDemo: false,
      localUserName: "Test Engineer",
      allowedHosts: [],
      features: { ai: false },
    },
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
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  assert.ok(response.ok, `${method} ${path}: ${text}`);
  return JSON.parse(text);
}

const attributes = (formula: string) => [
  { id: "volume", name: "volume", type: "number", value: "" },
  { id: "fill", name: "fill", type: "derived", formula, value: "" },
];
const types = (formula: string, name: string) => ({
  nodes: [{ id: "hour", type: "partdef", position: { x: 0, y: 0 }, data: { label: "Hour", type: "Object", attributes: attributes(formula) } }],
  edges: [{ id: "next", source: "hour", target: "hour", edgeType: "association", sourceHandle: "right", targetHandle: "left", data: { label: name } }],
});

test("restoring a metamodel gives its models the type's formula and the relationship's name of then", async () => {
  const metamodel = await call("POST", "/api/projects", { name: "Plant types", projectType: "metamodel" });
  const typesView = await call("POST", `/api/projects/${metamodel.id}/views`, { name: "Types" });
  await call("POST", `/api/views/${typesView.id}/sync`, types("[volume] * 2", "feeds"));
  const early = (await call("GET", `/api/projects/${metamodel.id}/timeline`)).steps.at(-1).id;

  const model = await call("POST", "/api/projects", { name: "Day", projectType: "instance" });
  await call("PATCH", `/api/projects/${model.id}`, { referencedMetamodels: [metamodel.id] });
  const view = await call("POST", `/api/projects/${model.id}/views`, { name: "Day" });
  const typeId = `mm:${metamodel.id}:hour`;
  const hour = (id: string, formula: string) => ({
    id,
    type: "part",
    position: { x: 0, y: 0 },
    data: {
      label: id,
      type: "Hour",
      typeId,
      attributes: attributes(formula).map((entry) => ({
        ...entry,
        value: entry.id === "volume" ? "3" : "",
        inheritedFrom: { nodeId: typeId, attrId: entry.id },
      })),
    },
  });
  // The relationship does not record yet which one of the metamodel it is, as after an import.
  await call("POST", `/api/views/${view.id}/sync`, {
    nodes: [hour("first", "[volume] * 2"), hour("own", "[volume] + 1")],
    edges: [{ id: "link", source: "first", target: "own", edgeType: "association", sourceHandle: "right", targetHandle: "left", data: { label: "feeds" } }],
  });
  const modelNow = async () => {
    const flow = await call("GET", `/api/views/${view.id}/flow`);
    const fill = (id: string) => {
      const node = flow.nodes.find((candidate: { id: string }) => candidate.id === id);
      const { formula, value } = node.data.attributes.find((entry: { id: string }) => entry.id === "fill");
      return `${formula} = ${value}`;
    };
    return { first: fill("first"), own: fill("own"), link: flow.edges[0].data.label };
  };

  await call("POST", `/api/views/${typesView.id}/sync`, types("[volume] * 5", "supplies"));
  const late = (await call("GET", `/api/projects/${metamodel.id}/timeline`)).steps.at(-1).id;
  const changed = await modelNow();
  assert.deepEqual(changed, { first: "[volume] * 5 = 15", own: "[volume] + 1 = 4", link: "supplies" });

  const restored = await call("POST", `/api/projects/${metamodel.id}/timeline/steps/${early}/restore`);
  assert.deepEqual([restored.relabeled, restored.followedTypeChanges], [1, 1]);
  assert.deepEqual(await modelNow(), { first: "[volume] * 2 = 6", own: "[volume] + 1 = 4", link: "feeds" });

  // Undoing the restore carries the later state over again, and so does the next save.
  await call("POST", `/api/projects/${metamodel.id}/timeline/steps/${late}/restore`);
  assert.deepEqual(await modelNow(), changed);
  await call("POST", `/api/views/${typesView.id}/sync`, types("[volume] * 7", "supplies"));
  assert.equal((await modelNow()).first, "[volume] * 7 = 21");

  // A restore in the model itself reports nothing carried over.
  const inModel = await call("POST", `/api/projects/${model.id}/timeline/steps/0/restore`);
  assert.deepEqual([inModel.relabeled, inModel.followedTypeChanges], [0, 0]);
});
