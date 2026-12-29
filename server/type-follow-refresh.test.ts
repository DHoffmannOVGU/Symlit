import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { nodeViews, nodes } from "@shared/schema";
import { createApp } from "./app";
import { LOCAL_USERNAME } from "./auth";
import type { AppConfig } from "./config";
import { db, type DatabaseHandle } from "./db";
import { storage } from "./storage";
import { createTestDatabase } from "./testing/test-db";

const config: AppConfig = {
  env: "test",
  port: 0,
  host: "127.0.0.1",
  database: { driver: "pglite", dataDir: null },
  localUserName: "Test Engineer",
  allowedHosts: [],
  features: { ai: false },
};

let database: DatabaseHandle;
let baseUrl: string;
let closeServer: () => Promise<void>;
let localUserId: number;

before(async () => {
  database = await createTestDatabase();
  const { httpServer } = await createApp(config, { requestLogging: false });
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
  closeServer = () => new Promise((resolve) => httpServer.close(() => resolve()));
  localUserId = (await storage.getOrCreateUser(LOCAL_USERNAME)).id;
});

after(async () => {
  await closeServer();
  await database.close();
});

async function request(method: string, path: string, body?: unknown) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, json: text ? JSON.parse(text) : undefined, text };
}

async function createProject(name: string, projectType: "metamodel" | "instance") {
  const res = await request("POST", "/api/projects", { userId: localUserId, name, projectType });
  assert.equal(res.status, 201, res.text);
  return res.json as { id: number };
}

async function createView(projectId: number, name: string) {
  const res = await request("POST", `/api/projects/${projectId}/views`, { name });
  assert.equal(res.status, 201, res.text);
  return res.json as { id: number };
}

const OLD = "[volume] * 2";
const NEW = "[volume] * 3";

/**
 * A metamodel with one type, Tank, whose "double" is calculated, and a way to
 * add models with one tank each.
 */
async function calculatedType() {
  const metamodel = await createProject("Tank types", "metamodel");
  const typesView = await createView(metamodel.id, "Types");
  const typeNodeId = `tt${metamodel.id}-tank`;
  const attributes = (formula: string) => [
    { id: `tt${metamodel.id}-volume`, name: "volume", type: "number", value: "", unit: "" },
    { id: `tt${metamodel.id}-double`, name: "double", type: "derived", formula, value: "", unit: "" },
  ];
  const typesFlow = (formula: string, baseRevision?: string) => ({
    nodes: [{ id: typeNodeId, type: "partdef", position: { x: 0, y: 0 }, data: { label: "Tank", type: "Object", attributes: attributes(formula) } }],
    edges: [],
    ...(baseRevision ? { baseRevision } : {}),
  });
  const first = await request("POST", `/api/views/${typesView.id}/sync`, typesFlow(OLD));
  assert.equal(first.status, 200, first.text);

  /** A model with one tank, T1, whose double is still the type's previous formula. */
  const addModel = async (name: string) => {
    const model = await createProject(name, "instance");
    await request("PATCH", `/api/projects/${model.id}`, { referencedMetamodels: [metamodel.id] });
    const view = await createView(model.id, "Farm");
    const typeId = `mm:${metamodel.id}:${typeNodeId}`;
    const elementId = `tf${model.id}-t1`;
    const saved = await request("POST", `/api/views/${view.id}/sync`, {
      nodes: [
        {
          id: elementId,
          type: "part",
          position: { x: 0, y: 0 },
          data: {
            label: "T1",
            type: "Tank",
            typeId,
            attributes: attributes(OLD).map((attribute) => ({
              ...attribute,
              value: attribute.name === "volume" ? "5" : "10",
              inheritedFrom: { nodeId: typeId, attrId: attribute.id },
            })),
          },
        },
      ],
      edges: [],
    });
    assert.equal(saved.status, 200, saved.text);
    const double = async () => {
      const flow = (await request("GET", `/api/views/${view.id}/flow`)).json;
      const attribute = flow.nodes[0].data.attributes.find((candidate: { name: string }) => candidate.name === "double");
      return { formula: attribute.formula, value: attribute.value };
    };
    return { model, elementId, double };
  };
  return { typesView, typesFlow, first, addModel };
}

test("a type change is saved and reported as saved even when a following project cannot be recalculated", async () => {
  const { typesView, typesFlow, first, addModel } = await calculatedType();
  // The first model also has a damaged diagram (an element with a broken position),
  // so its calculated values cannot be worked out. The second is fine.
  const { model, elementId } = await addModel("Damaged farm");
  const healthy = await addModel("Healthy farm");
  const damaged = await createView(model.id, "Damaged");
  await db.insert(nodes).values({ id: `${elementId}-broken`, projectId: model.id, type: "part", data: { label: "Broken" } });
  await db.insert(nodeViews).values({ nodeId: `${elementId}-broken`, viewId: damaged.id, position: { x: "not-a-number", y: 0 } });

  const changed = await request("POST", `/api/views/${typesView.id}/sync`, typesFlow(NEW, first.json.revision));
  assert.equal(changed.status, 200, changed.text);
  assert.equal(changed.json.followedTypeChanges, 2, "both tanks took the new formula");
  assert.deepEqual(await healthy.double(), { formula: NEW, value: "15" }, "the healthy model is recalculated");
  // The revision handed back is the stored one: the next save is not a conflict.
  const next = await request("POST", `/api/views/${typesView.id}/sync`, typesFlow(NEW, changed.json.revision));
  assert.equal(next.status, 200, next.text);
});
