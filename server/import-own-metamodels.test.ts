import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { createApp } from "./app";
import type { AppConfig } from "./config";
import type { DatabaseHandle } from "./db";
import { createTestDatabase } from "./testing/test-db";

/*
 * Importing a file whose metamodels the workspace has already (#58): the
 * imported model can use them instead of bringing copies along.
 */

const config: AppConfig = {
  env: "test",
  port: 0,
  host: "127.0.0.1",
  database: { driver: "pglite", dataDir: null },
  seedDemo: false,
  localUserName: "Test Engineer",
  allowedHosts: [],
  features: { ai: false },
};

let database: DatabaseHandle;
let baseUrl: string;
let closeServer: () => Promise<void>;

before(async () => {
  database = await createTestDatabase();
  const { httpServer } = await createApp(config, { requestLogging: false });
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
  closeServer = () => new Promise((resolve) => httpServer.close(() => resolve()));
});

after(async () => {
  await closeServer();
  await database.close();
});

type Json = any;

async function request(method: string, path: string, body?: unknown) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json: Json = undefined;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = undefined;
  }
  return { status: response.status, json, text };
}

async function ok(method: string, path: string, body?: unknown) {
  const res = await request(method, path, body);
  assert.ok(res.status < 300, `${method} ${path}: ${res.status} ${res.text}`);
  return res.json;
}

/** A line's model with the metamodel "Machines" (a rule, a formula over a relationship, a pattern), which builds on "Basics". */
function machineFile(prefix: string, machine: string, change: (machines: Json) => void = () => {}) {
  const at = { x: 0, y: 0 };
  const basics = {
    project: { id: 1, name: `${prefix} Basics`, projectType: "metamodel" },
    views: [{ id: 1, name: "Types", nodes: [{ id: "thing", type: "partdef", position: at, data: { label: "Thing", attributes: [{ id: "cost", name: "cost", type: "number", value: "1" }] } }] }],
  };
  const machines = {
    project: { id: 2, name: `${prefix} Machines`, projectType: "metamodel", referencedMetamodels: [1] },
    views: [
      {
        id: 2,
        name: "Types",
        modelRules: [
          {
            id: "no-drive",
            name: "Has a drive",
            enabled: true,
            targetType: "node:unit",
            expression: 'none of "rel:has-drive"',
            outcome: { kind: "issue", severity: "warning", message: "No drive" },
          },
        ],
        nodes: [
          { id: "thing", projectId: 1, type: "partdef", position: at, data: { label: "Thing" } },
          {
            id: "unit",
            type: "partdef",
            position: at,
            data: { label: "Unit", color: "#fff", attributes: [{ id: "drives", name: "drives", type: "related", formula: 'count(of "rel:has-drive")' }] },
          },
          { id: "drive", type: "partdef", position: at, data: { label: "Drive" } },
        ],
        edges: [
          { id: "gen", source: "unit", target: "thing", edgeType: "generalization" },
          { id: "has-drive", source: "unit", target: "drive", edgeType: "composition", data: { label: "has" } },
        ],
      },
    ],
    patterns: [
      { id: 3, name: "Drive unit", nodes: [{ id: "p-drive", type: "part", position: at, data: { label: "Drive {name}", typeId: "mm:2:drive" } }] },
    ],
  };
  change(machines);
  return {
    export: { version: 1 },
    project: { id: 9, name: machine, projectType: "instance", referencedMetamodels: [2] },
    views: [
      {
        id: 9,
        name: "Main",
        nodes: [
          { id: "u1", type: "part", position: at, data: { label: "Press", typeId: "mm:2:unit", attributes: [{ id: "drives", name: "drives", type: "related", formula: 'count(of "rel:has-drive")' }] } },
          { id: "u2", type: "part", position: at, data: { label: "Nest", typeId: "mm:2:unit" } },
          { id: "d1", type: "part", position: at, data: { label: "Drive A", typeId: "mm:2:drive", pattern: { patternId: 3, projectId: 2, elementId: "p-drive", insertionId: "i", name: "A" } } },
        ],
        edges: [{ id: "e1", source: "u1", target: "d1", edgeType: "composition", data: { label: "has", relationId: "has-drive" } }],
      },
    ],
    referencedMetamodels: [machines, basics],
  };
}

const check = async (file: Json) => (await ok("POST", "/api/projects/import/check", file)).metamodels as Json[];
const importFile = (file: Json, own = true) => ok("POST", `/api/projects/import${own ? "?useOwnMetamodels=true" : ""}`, file);
const flowOf = async (projectId: number) => {
  const [view] = await ok("GET", `/api/projects/${projectId}/views`);
  return { view, ...(await ok("GET", `/api/views/${view.id}/flow`)) } as Json;
};

/** Changes a stored diagram through the editor's way of saving. */
async function edit(projectId: number, change: (flow: Json) => void) {
  const { view, ...flow } = await flowOf(projectId);
  change(flow);
  await ok("POST", `/api/views/${view.id}/sync`, { nodes: flow.nodes, edges: flow.edges });
}

describe("importing with the metamodels of the workspace (#58)", () => {
  test("a second machine uses the metamodels the first one brought, and works as with its own", async () => {
    const file = machineFile("Shared", "Press 1");
    assert.deepEqual((await check(file)).map((entry) => Object.keys(entry)), [["name"], ["name"]], "nothing to compare with yet");
    const first = await importFile(file);
    assert.equal(first.createdProjects, 3);
    assert.deepEqual(first.usedMetamodels, []);

    const compared = await check(machineFile("Shared", "Press 2"));
    const [machines] = first.project.referencedMetamodels;
    assert.deepEqual(compared.find((entry) => entry.name === "Shared Machines").existing, { id: machines, name: "Shared Machines" });
    const second = await importFile(machineFile("Shared", "Press 2"));
    assert.equal(second.createdProjects, 1);
    assert.deepEqual([...second.usedMetamodels].sort(), ["Shared Basics", "Shared Machines"]);
    assert.deepEqual(second.project.referencedMetamodels, [machines]);

    const [a, b] = [await flowOf(first.project.id), await flowOf(second.project.id)];
    for (const [index, node] of a.nodes.entries()) {
      const other = b.nodes.find((candidate: Json) => candidate.data.label === node.data.label);
      assert.notEqual(other.id, node.id, String(index));
      assert.deepEqual(other.data, node.data, "types, formulas and the pattern it came from are the same");
    }
    assert.match(b.nodes.find((n: Json) => n.data.label === "Press").data.typeId, new RegExp(`^mm:${machines}:`));
    assert.equal(b.edges[0].data.relationId, a.edges[0].data.relationId);
    // The type's attribute reaches an element that came without it (#52).
    assert.ok(b.nodes.find((n: Json) => n.data.label === "Nest").data.attributes.some((attribute: Json) => attribute.name === "drives"));

    const { issues } = await ok("POST", `/api/projects/${second.project.id}/validate`);
    assert.equal(issues.filter((issue: Json) => issue.message.includes("No drive")).length, 1, "the shared rule finds the Nest");
    const patterns = await ok("GET", `/api/projects/${second.project.id}/patterns`);
    assert.equal(patterns.filter((pattern: Json) => pattern.name === "Drive unit").length, 1);
  });

  test("without asking for it, and for a backup, the file's own metamodels are created", async () => {
    const file = machineFile("Copies", "Press");
    await importFile(file);
    const copy = await importFile(file, false);
    assert.equal(copy.createdProjects, 3);
    const { referencedMetamodels, ...main } = file;
    const backup = { export: { version: 1, kind: "workspace" }, projects: [main, ...referencedMetamodels] };
    assert.deepEqual(await check(backup), []);
    assert.equal((await importFile(backup)).createdProjects, 3);
    // Of several that are the same, the one with the file's very name is used.
    assert.equal((await check(file)).find((entry) => entry.name === "Copies Machines").existing.name, "Copies Machines");
  });

  test("a metamodel that was extended or restyled since is still used, and gives its new attributes", async () => {
    const first = await importFile(machineFile("Grown", "Press 1"));
    await edit(first.project.referencedMetamodels[0], (flow) => {
      const unit = flow.nodes.find((node: Json) => node.data.label === "Unit");
      Object.assign(unit.data, { color: "#123456", description: "A unit" });
      unit.data.attributes.push({ id: "stroke", name: "stroke", type: "number", value: "25" });
      flow.nodes.push({ id: "grown-sensor", type: "partdef", position: { x: 0, y: 0 }, data: { label: "Sensor" } });
    });
    const second = await importFile(machineFile("Grown", "Press 2"));
    assert.equal(second.createdProjects, 1);
    const press = (await flowOf(second.project.id)).nodes.find((node: Json) => node.data.label === "Press");
    const stroke = press.data.attributes.find((attribute: Json) => attribute.name === "stroke");
    assert.equal(stroke.value, "25");
    assert.equal(stroke.inheritedFrom.nodeId, press.data.typeId);
  });

  test("a metamodel that defines something else is not used, and the check says what differs", async () => {
    await importFile(machineFile("Strict", "Press"));
    const unitOf = (machines: Json) => machines.views[0].nodes[1].data;
    const cases: Array<[(machines: Json) => void, string]> = [
      [(m) => (unitOf(m).attributes[0].formula = 'count(of "rel:has-drive") * 2'), 'the attribute "drives" of "Unit" is defined differently'],
      [(m) => unitOf(m).attributes.push({ id: "bore", name: "bore", type: "number" }), '"Unit" has no attribute "bore"'],
      [(m) => m.views[0].nodes.push({ id: "x", type: "partdef", position: { x: 0, y: 0 }, data: { label: "Sensor" } }), 'it has no "Sensor"'],
      [(m) => (m.views[0].edges[1].data.label = "contains"), 'it does not have the relationship "contains" from "Unit" to "Drive"'],
      [(m) => (m.views[0].modelRules[0].expression = 'count(of "rel:has-drive") > 1'), 'it does not have the rule "Has a drive" as the file does'],
      [(m) => (m.patterns[0].name = "Motor unit"), 'it does not have the pattern "Motor unit"'],
      [(m) => m.views[0].nodes.push({ ...m.views[0].nodes[2], id: "drive-2" }), 'there are several "Drive"'],
    ];
    for (const [change, difference] of cases) {
      const file = machineFile("Strict", "Press 2", change);
      const compared = await check(file);
      assert.deepEqual(compared.find((entry) => entry.name === "Strict Machines"), { name: "Strict Machines", difference });
      assert.ok(compared.find((entry) => entry.name === "Strict Basics").existing);
    }
    // Only the metamodel that differs is added; it builds on the one there is.
    const mixed = await importFile(machineFile("Strict", "Press 2", cases[1][0]));
    assert.equal(mixed.createdProjects, 2);
    assert.deepEqual(mixed.usedMetamodels, ["Strict Basics"]);
    const { issues } = await ok("POST", `/api/projects/${mixed.project.id}/validate`);
    assert.equal(issues.filter((issue: Json) => issue.message.includes("No drive")).length, 1);
  });

  test("every metamodel Symlit comes with is recognised when its file is imported again", async () => {
    const templates = join(process.cwd(), "server", "templates");
    const files = readdirSync(templates, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".json"));
    assert.ok(files.length > 5);
    for (const name of files) {
      const file = JSON.parse(readFileSync(join(templates, name), "utf8"));
      await importFile(file, false);
      for (const entry of await check(file)) assert.ok(entry.existing, `${name}: ${entry.difference}`);
    }
  });
});
