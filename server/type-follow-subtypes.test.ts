import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { createApp } from "./app";
import { LOCAL_USERNAME } from "./auth";
import type { AppConfig } from "./config";
import type { DatabaseHandle } from "./db";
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

const OLD = "[volume] * 2";
const NEW = "[volume] * 3";

/**
 * A metamodel with Tank (whose "double" is calculated) and Big tank, a
 * subtype that took Tank's attributes over; and a model with one of each.
 */
async function tanksAndSubtype(bigTankFormula: string) {
  const metamodel = (await request("POST", "/api/projects", { userId: localUserId, name: "Tanks", projectType: "metamodel" })).json as { id: number };
  const types = (await request("POST", `/api/projects/${metamodel.id}/views`, { name: "Types" })).json as { id: number };
  const prefix = `sub${metamodel.id}`;
  const tank = (formula: string) => ({
    id: `${prefix}-tank`,
    type: "partdef",
    position: { x: 0, y: 0 },
    data: {
      label: "Tank",
      type: "Object",
      attributes: [
        { id: `${prefix}-volume`, name: "volume", type: "number", value: "", unit: "" },
        { id: `${prefix}-double`, name: "double", type: "derived", formula, value: "", unit: "" },
      ],
    },
  });
  const bigTank = (formula: string) => ({
    id: `${prefix}-big`,
    type: "partdef",
    position: { x: 300, y: 0 },
    data: {
      label: "Big tank",
      type: "Object",
      typeId: `${prefix}-tank`,
      attributes: [
        { id: `${prefix}-big-volume`, name: "volume", type: "number", value: "", unit: "", inheritedFrom: { nodeId: `${prefix}-tank`, attrId: `${prefix}-volume` } },
        { id: `${prefix}-big-double`, name: "double", type: "derived", formula, value: "", unit: "", inheritedFrom: { nodeId: `${prefix}-tank`, attrId: `${prefix}-double` } },
      ],
    },
  });
  const saveTypes = async (tankFormula: string) => {
    const res = await request("POST", `/api/views/${types.id}/sync`, { nodes: [tank(tankFormula), bigTank(bigTankFormula)], edges: [] });
    assert.equal(res.status, 200, res.text);
    return res.json as { followedTypeChanges: number };
  };
  await saveTypes(OLD);

  const model = (await request("POST", "/api/projects", { userId: localUserId, name: "Plant", projectType: "instance" })).json as { id: number };
  assert.equal((await request("PATCH", `/api/projects/${model.id}`, { referencedMetamodels: [metamodel.id] })).status, 200);
  const plant = (await request("POST", `/api/projects/${model.id}/views`, { name: "Plant" })).json as { id: number };
  const element = (id: string, typeId: string, attrPrefix: string, label: string, formula: string) => {
    const nodeId = `mm:${metamodel.id}:${typeId}`;
    return {
      id: `${prefix}-${id}`,
      type: "part",
      position: { x: 0, y: 0 },
      data: {
        label,
        type: label,
        typeId: nodeId,
        attributes: [
          { id: `${prefix}-${id}-volume`, name: "volume", type: "number", value: "5", unit: "", inheritedFrom: { nodeId, attrId: `${attrPrefix}-volume` } },
          { id: `${prefix}-${id}-double`, name: "double", type: "derived", formula, value: "10", unit: "", inheritedFrom: { nodeId, attrId: `${attrPrefix}-double` } },
        ],
      },
    };
  };
  const res = await request("POST", `/api/views/${plant.id}/sync`, {
    nodes: [element("t1", `${prefix}-tank`, prefix, "Tank", OLD), element("b1", `${prefix}-big`, `${prefix}-big`, "Big tank", bigTankFormula)],
    edges: [],
  });
  assert.equal(res.status, 200, res.text);

  const formulas = async (viewId: number) => {
    const flow = (await request("GET", `/api/views/${viewId}/flow`)).json as {
      nodes: Array<{ data: { label: string; attributes: Array<{ name: string; formula?: string; value?: string }> } }>;
    };
    return Object.fromEntries(
      flow.nodes.map((node) => {
        const double = node.data.attributes.find((attribute) => attribute.name === "double")!;
        return [node.data.label, `${double.formula} = ${double.value}`];
      }),
    );
  };
  return { saveTypes, typeFormulas: () => formulas(types.id), modelFormulas: () => formulas(plant.id) };
}

test("a type's changed formula reaches its subtype and the subtype's elements", async () => {
  const tanks = await tanksAndSubtype(OLD);
  const saved = await tanks.saveTypes(NEW);
  // Two elements in the model; the subtype is a type, not an element in a model.
  assert.equal(saved.followedTypeChanges, 2);
  assert.equal((await tanks.typeFormulas())["Big tank"].split(" = ")[0], NEW);
  assert.deepEqual(await tanks.modelFormulas(), { Tank: `${NEW} = 15`, "Big tank": `${NEW} = 15` });
});

test("a subtype with a formula of its own keeps it, and so do its elements", async () => {
  const own = "[volume] * 4";
  const tanks = await tanksAndSubtype(own);
  const saved = await tanks.saveTypes(NEW);
  assert.equal(saved.followedTypeChanges, 1);
  assert.equal((await tanks.typeFormulas())["Big tank"].split(" = ")[0], own);
  assert.deepEqual(await tanks.modelFormulas(), { Tank: `${NEW} = 15`, "Big tank": `${own} = 20` });
});
