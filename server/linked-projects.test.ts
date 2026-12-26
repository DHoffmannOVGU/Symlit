import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import { createApp } from "./app";
import type { AppConfig } from "./config";
import type { DatabaseHandle } from "./db";
import { storage } from "./storage";
import { createTestDatabase } from "./testing/test-db";

/*
 * Linked projects (docs/decisions/linked-projects.md): a model split into
 * several projects stays one model.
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

let counter = 0;

const part = (id: string, label: string, mass: number) => ({
  id,
  type: "part",
  position: { x: 0, y: 0 },
  data: { label, type: "Part", attributes: [{ id: `${id}-mass`, name: "mass", type: "number", value: String(mass) }] },
});

const contains = (id: string, source: string, target: string) => ({ id, source, target, edgeType: "composition", data: { label: "contains" } });

const symbol = { id: "sympress", name: "Press", kind: "svg", data: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><path d="M0 0h8v8H0z"/></svg>', followColour: false };

/**
 * A machine whose total mass adds up parts drawn in two diagrams: the
 * mechanics show the frame and the shared press, the controls the press and
 * the cabinet.
 */
async function machine() {
  const n = ++counter;
  const id = (name: string) => `${name}-${n}`;
  const project = await ok("POST", "/api/projects", { name: `Machine ${n}`, projectType: "instance" });
  const mechanics = await ok("POST", `/api/projects/${project.id}/views`, { name: "Mechanics" });
  const controls = await ok("POST", `/api/projects/${project.id}/views`, { name: "Controls" });
  const total = {
    ...part(id("machine"), "Machine", 0),
    data: { label: "Machine", type: "Machine", attributes: [{ id: id("total"), name: "total", type: "related", formula: 'sum([mass] of "contains")', value: "" }] },
  };
  const press = part(id("press"), "Press", 3);
  await ok("POST", `/api/views/${mechanics.id}/sync`, {
    nodes: [total, part(id("frame"), "Frame", 2), press],
    edges: [contains(id("e-frame"), total.id, id("frame")), contains(id("e-press"), total.id, press.id)],
  });
  await ok("POST", `/api/views/${controls.id}/sync`, {
    nodes: [total, press, part(id("cabinet"), "Cabinet", 5)],
    edges: [contains(id("e-cabinet"), total.id, id("cabinet"))],
  });
  return { project, mechanics, controls, id };
}

/** Reports the elements of a type that meet the condition; named after the type. */
const heavyRule = (targetType: string, expression: string) => ({
  id: `heavy-${targetType}`,
  name: targetType,
  enabled: true,
  targetType,
  expression,
  outcome: { kind: "issue", severity: "error", message: "Too heavy" },
});

const flowOf = (viewId: number) => ok("GET", `/api/views/${viewId}/flow`);
const totalIn = (graph: Json, id: string) =>
  graph.elements.find((element: Json) => element.id === id).attributes.find((attribute: Json) => attribute.name === "total").value;
const homesIn = (flow: Json) => Object.fromEntries(flow.nodes.map((node: Json) => [node.data.label, node.projectId]));

async function split() {
  const model = await machine();
  const result = await ok("POST", `/api/projects/${model.project.id}/move-diagrams`, { viewIds: [model.controls.id], name: "Control system" });
  return { ...model, part: result.project, result };
}

describe("splitting a model", () => {
  test("a diagram moves with the elements only it shows; shared ones keep their home", async () => {
    const { project, mechanics, controls, part: controlSystem, result } = await split();
    assert.deepEqual([result.movedDiagrams, result.movedElements, result.sharedElements], [1, 1, 2]);
    assert.equal(controlSystem.name, "Control system");
    const [before, after] = [await ok("GET", `/api/projects/${project.id}`), await ok("GET", `/api/projects/${controlSystem.id}`)];
    assert.ok(before.linkGroup);
    assert.equal(after.linkGroup, before.linkGroup);
    assert.deepEqual((await ok("GET", `/api/projects/${project.id}/views`)).map((view: Json) => view.id), [mechanics.id]);
    assert.deepEqual((await ok("GET", `/api/projects/${controlSystem.id}/views`)).map((view: Json) => view.id), [controls.id]);
    assert.deepEqual(homesIn(await flowOf(controls.id)), { Machine: project.id, Press: project.id, Cabinet: controlSystem.id });
  });

  test("formulas give the same value in every part", async () => {
    const { project, part: controlSystem, id } = await split();
    for (const projectId of [project.id, controlSystem.id]) {
      const graph = await ok("GET", `/api/projects/${projectId}/graph`);
      assert.equal(totalIn(graph, id("machine")), "10");
      assert.equal(graph.relationships.length, 3);
    }
  });

  test("a rule applies in every part, whichever it was written in, and Validate reports on the project's own diagrams", async () => {
    const { project, mechanics, part: controlSystem, id } = await split();
    await ok("PATCH", `/api/projects/${project.id}/model-rules`, { viewId: mechanics.id, rules: [heavyRule("Machine", "[total] >= 10"), heavyRule("Part", "[mass] >= 5")], removed: [] });
    const issues = async (projectId: number) =>
      (await ok("POST", `/api/projects/${projectId}/validate`)).issues.filter((issue: Json) => issue.message.includes("Too heavy")).map((issue: Json) => issue.id).sort();
    assert.deepEqual(await issues(project.id), [id("machine")]);
    assert.deepEqual(await issues(controlSystem.id), [id("cabinet"), id("machine")]);
  });

  test("a rule is changed and taken out from any part, where it is stored", async () => {
    const { project, mechanics, controls, part: controlSystem } = await split();
    const rule = heavyRule("Machine", "[total] >= 10");
    const storedIn = async (viewId: number) => (await ok("GET", `/api/views/${viewId}`)).modelRules ?? [];
    await ok("PATCH", `/api/projects/${project.id}/model-rules`, { viewId: mechanics.id, rules: [rule], removed: [] });
    const own = heavyRule("Part", "[mass] >= 5");
    const all = await ok("PATCH", `/api/projects/${controlSystem.id}/model-rules`, { viewId: controls.id, rules: [{ ...rule, name: "Renamed" }, own], removed: [] });
    assert.deepEqual(all.map((entry: Json) => entry.name).sort(), ["Part", "Renamed"]);
    assert.deepEqual((await storedIn(mechanics.id)).map((entry: Json) => entry.name), ["Renamed"]);
    assert.deepEqual((await storedIn(controls.id)).map((entry: Json) => entry.name), ["Part"]);
    await ok("PATCH", `/api/projects/${controlSystem.id}/model-rules`, { viewId: controls.id, rules: [], removed: [rule.id] });
    assert.deepEqual(await storedIn(mechanics.id), []);
  });

  test("a rule stays with the model when its part is deleted, and goes along with a copy of another part", async () => {
    const { project, mechanics, controls, part: controlSystem } = await split();
    await ok("PATCH", `/api/projects/${project.id}/model-rules`, { viewId: mechanics.id, rules: [heavyRule("Part", "[mass] >= 5")], removed: [] });
    const duplicate = await ok("POST", `/api/projects/${controlSystem.id}/duplicate`, {});
    const [copied] = await ok("GET", `/api/projects/${duplicate.project.id}/views`);
    assert.deepEqual(copied.modelRules.map((rule: Json) => rule.name), ["Part"]);
    await ok("DELETE", `/api/projects/${project.id}`);
    assert.deepEqual((await ok("GET", `/api/views/${controls.id}`)).modelRules.map((rule: Json) => rule.name), ["Part"]);
  });

  test("a sheet is offered in every part and lists the elements of all", async () => {
    const { project, part: controlSystem } = await split();
    const sheet = { id: "parts", name: "Parts", levels: [{ type: "Part", columns: [{ header: "Mass", value: "[mass]" }] }] };
    await ok("PATCH", `/api/projects/${project.id}`, { sheets: [sheet] });
    const [offered] = await ok("GET", `/api/projects/${controlSystem.id}/sheets`);
    assert.deepEqual([offered.id, offered.projectId, offered.own], ["parts", project.id, false]);
    const table = await ok("GET", `/api/projects/${controlSystem.id}/sheets/parts`);
    assert.deepEqual(table.rows.map((row: Json) => row[0].text).sort(), ["2", "3", "5"]);
  });

  test("a third part is linked to both others, and diagrams can move back", async () => {
    const { project, mechanics, controls, part: controlSystem, id } = await split();
    const drives = await ok("POST", `/api/projects/${controlSystem.id}/views`, { name: "Drives" });
    await ok("POST", `/api/views/${drives.id}/sync`, { nodes: [part(id("motor"), "Motor", 7)], edges: [] });
    const third = await ok("POST", `/api/projects/${controlSystem.id}/move-diagrams`, { viewIds: [drives.id], name: "Drives" });
    assert.equal((await ok("GET", `/api/projects/${project.id}/graph`)).elements.length, 5);

    await ok("POST", `/api/projects/${third.project.id}/move-diagrams`, { viewIds: [drives.id], toProjectId: project.id });
    await ok("POST", `/api/projects/${controlSystem.id}/move-diagrams`, { viewIds: [controls.id], toProjectId: project.id });
    assert.deepEqual((await ok("GET", `/api/projects/${project.id}/views`)).map((view: Json) => view.id).sort(), [mechanics.id, controls.id, drives.id].sort());
    assert.deepEqual(new Set(Object.values(homesIn(await flowOf(controls.id)))), new Set([project.id]));
  });

  test("what cannot be split is refused and changes nothing", async () => {
    const { project, mechanics, controls } = await machine();
    const other = await machine();
    const move = (body: Json) => request("POST", `/api/projects/${project.id}/move-diagrams`, body);
    assert.equal((await move({ viewIds: [mechanics.id, controls.id], name: "All" })).status, 400);
    assert.equal((await move({ viewIds: [other.controls.id], name: "Foreign" })).status, 404);
    assert.equal((await move({ viewIds: [controls.id], toProjectId: other.project.id })).status, 400);
    assert.equal((await move({ viewIds: [controls.id] })).status, 400);
    assert.equal((await move({ viewIds: [], name: "Nothing" })).status, 400);
    const metamodel = await ok("POST", "/api/projects", { name: "Types", projectType: "metamodel" });
    const types = await ok("POST", `/api/projects/${metamodel.id}/views`, { name: "Types" });
    assert.equal((await request("POST", `/api/projects/${metamodel.id}/move-diagrams`, { viewIds: [types.id], name: "Half" })).status, 400);
    assert.equal((await ok("GET", `/api/projects/${project.id}`)).linkGroup, null);
  });

  test("a balance space goes along when all its elements do", async () => {
    const { project, controls, id } = await machine();
    const space = (name: string, members: string[]) => ({ id: `space${name}`, name, members, quantities: [{ attribute: "mass" }] });
    await ok("PATCH", `/api/projects/${project.id}`, { balanceSpaces: [space("cabinet", [id("cabinet")]), space("both", [id("cabinet"), id("frame")])] });
    const { project: controlSystem } = await ok("POST", `/api/projects/${project.id}/move-diagrams`, { viewIds: [controls.id], name: "Control system" });
    assert.deepEqual((await ok("GET", `/api/projects/${project.id}`)).balanceSpaces.map((entry: Json) => entry.name), ["both"]);
    assert.deepEqual((await ok("GET", `/api/projects/${controlSystem.id}`)).balanceSpaces.map((entry: Json) => entry.name), ["cabinet"]);
  });
});

describe("working in linked projects", () => {
  test("another project's element can be placed and related, but not changed", async () => {
    const { project, part: controlSystem, controls, id } = await split();
    await ok("POST", `/api/views/${controls.id}/nodes/${id("frame")}/insert`, { position: { x: 9, y: 9 } });
    const flow = await flowOf(controls.id);
    const nodes = flow.nodes.map((node: Json) => (node.id === id("frame") ? { ...node, data: { ...node.data, label: "Changed" } } : node));
    await ok("POST", `/api/views/${controls.id}/sync`, { nodes, edges: [...flow.edges, contains(id("e-mount"), id("cabinet"), id("frame"))] });
    const after = await flowOf(controls.id);
    assert.equal(homesIn(after).Frame, project.id);
    assert.equal(after.edges.length, 2);
    assert.ok(controlSystem.id);
    const stranger = await machine();
    assert.equal((await request("POST", `/api/views/${controls.id}/nodes/${stranger.id("frame")}/insert`, { position: { x: 0, y: 0 } })).status, 400);
  });

  test("a relationship shown in both is one: a change reaches the other project", async () => {
    const { mechanics, controls, id, project } = await split();
    const { relationships } = await ok("GET", `/api/views/${controls.id}/hidden-relationships`);
    assert.deepEqual(relationships.map((entry: Json) => entry.key), [id("e-press")]);
    const flow = await flowOf(controls.id);
    await ok("POST", `/api/views/${controls.id}/sync`, { nodes: flow.nodes, edges: [...flow.edges, relationships[0].copy] });
    assert.equal(totalIn(await ok("GET", `/api/projects/${project.id}/graph`), id("machine")), "10");
    const shown = await flowOf(mechanics.id);
    await ok("POST", `/api/views/${mechanics.id}/sync`, {
      nodes: shown.nodes,
      edges: shown.edges.map((edge: Json) => (edge.id === id("e-press") ? { ...edge, data: { ...edge.data, description: "bolted" } } : edge)),
    });
    const copy = (await flowOf(controls.id)).edges.find((edge: Json) => edge.data.copyOf === id("e-press"));
    assert.equal(copy.data.description, "bolted");
  });

  test("an element taken off its home's last diagram gets its home where it is still shown", async () => {
    const { mechanics, controls, part: controlSystem, id, project } = await split();
    const flow = await flowOf(mechanics.id);
    await ok("POST", `/api/views/${mechanics.id}/sync`, {
      nodes: flow.nodes.filter((node: Json) => node.id !== id("press")),
      edges: flow.edges.filter((edge: Json) => edge.target !== id("press")),
    });
    assert.equal(homesIn(await flowOf(controls.id)).Press, controlSystem.id);
    // Going back shows it here again, and it stays where it is.
    const { steps } = await ok("GET", `/api/projects/${project.id}/timeline`);
    await ok("POST", `/api/projects/${project.id}/timeline/steps/${steps.at(-2).id}/restore`);
    assert.equal(homesIn(await flowOf(mechanics.id)).Press, controlSystem.id);
  });

  test("restoring to before an element was made leaves it to the project that shows it", async () => {
    const { mechanics, controls, part: controlSystem, project } = await split();
    await ok("POST", `/api/projects/${project.id}/timeline/steps/0/restore`);
    assert.deepEqual(new Set(Object.values(homesIn(await flowOf(controls.id)))), new Set([controlSystem.id]));
    assert.equal((await request("GET", `/api/views/${mechanics.id}`)).status, 404);
  });

  test("looking back calculates with the linked project's elements", async () => {
    const { mechanics, project, id } = await split();
    const { steps } = await ok("GET", `/api/projects/${project.id}/timeline`);
    assert.equal(steps.at(-1).title, 'Moved the diagram "Controls" to "Control system"');
    const flow = await ok("GET", `/api/projects/${project.id}/timeline/steps/${steps.at(-1).id}/views/${mechanics.id}/flow`);
    assert.equal(flow.calculated[id("machine")][id("total")], "10");
  });

  test("the metamodels are the same in every part", async () => {
    const { project, part: controlSystem } = await split();
    const metamodel = await ok("POST", "/api/projects", { name: "Shared types", projectType: "metamodel" });
    await ok("PATCH", `/api/projects/${controlSystem.id}`, { referencedMetamodels: [metamodel.id] });
    assert.deepEqual((await ok("GET", `/api/projects/${project.id}`)).referencedMetamodels, [metamodel.id]);
  });

  test("a pattern of one part can be inserted in the other", async () => {
    const { project, part: controlSystem, controls } = await split();
    await ok("POST", `/api/projects/${project.id}/patterns`, { name: "Guard", nodes: [{ nodeId: "guard", type: "part", position: { x: 0, y: 0 }, data: { label: "Guard", type: "Part" } }], edges: [] });
    const [pattern] = await ok("GET", `/api/projects/${controlSystem.id}/patterns`);
    assert.deepEqual([pattern.name, pattern.ownedByProject, pattern.projectName], ["Guard", false, project.name]);
    const inserted = await ok("POST", `/api/views/${controls.id}/patterns/${pattern.id}/instantiate`, { position: { x: 0, y: 0 } });
    assert.equal(inserted.nodes.length, 1);
  });

  test("deleting one part keeps what the others show, with its symbols", async () => {
    const { project, part: controlSystem, controls, mechanics, id } = await split();
    await storage.updateProject(project.id, { symbols: [symbol as never] });
    const flow = await flowOf(mechanics.id);
    await ok("POST", `/api/views/${mechanics.id}/sync`, {
      nodes: flow.nodes.map((node: Json) => (node.id === id("press") ? { ...node, data: { ...node.data, icon: `symbol:${symbol.id}` } } : node)),
      edges: flow.edges,
    });
    await request("DELETE", `/api/projects/${project.id}`);
    const left = await flowOf(controls.id);
    assert.deepEqual(homesIn(left), { Machine: controlSystem.id, Press: controlSystem.id, Cabinet: controlSystem.id });
    assert.equal(left.edges.length, 1);
    assert.deepEqual((await ok("GET", `/api/projects/${controlSystem.id}`)).symbols.map((entry: Json) => entry.id), [symbol.id]);
  });
});

describe("linked projects in files", () => {
  const exported = (projectId: number, options: Json = {}) => ok("POST", `/api/projects/${projectId}/export`, { format: "json", ...options });

  test("a project file brings the linked projects along, linked to each other only", async () => {
    const { part: controlSystem } = await split();
    const file = await exported(controlSystem.id);
    assert.equal(file.linkedProjects.length, 1);
    const { project, createdProjects } = await ok("POST", "/api/projects/import", file);
    assert.equal(createdProjects, 2);
    const copy = await ok("GET", `/api/projects/${project.id}`);
    assert.ok(copy.linkGroup && copy.linkGroup !== controlSystem.linkGroup);
    const graph = await ok("GET", `/api/projects/${project.id}/graph`);
    assert.equal(graph.elements.length, 4);
    assert.equal(totalIn(graph, graph.elements.find((element: Json) => element.name === "Machine").id), "10");
    const [view] = await ok("GET", `/api/projects/${project.id}/views`);
    assert.equal(new Set(Object.values(homesIn(await flowOf(view.id)))).size, 2);
  });

  test("linked projects of a file use the metamodel the workspace has already, all of them", async () => {
    const metamodel = await ok("POST", "/api/projects", { name: "Machine types", projectType: "metamodel" });
    const { project, part: controlSystem, id } = await split();
    await ok("PATCH", `/api/projects/${project.id}`, { referencedMetamodels: [metamodel.id] });
    const file = await exported(controlSystem.id);
    const imported = await ok("POST", "/api/projects/import?useOwnMetamodels=true", file);
    const group = (await ok("GET", "/api/projects")).filter((entry: Json) => entry.linkGroup && entry.linkGroup === imported.project.linkGroup);
    assert.deepEqual(group.map((entry: Json) => entry.referencedMetamodels), [[metamodel.id], [metamodel.id]]);
    const machine = (await ok("GET", `/api/projects/${imported.project.id}/graph`)).elements.find((element: Json) => element.name === "Machine");
    assert.equal(machine.attributes[0].value, "10");
    assert.notEqual(machine.id, id("machine"));
  });

  test("a file without them, and a duplicate, are a model by themselves", async () => {
    const { part: controlSystem } = await split();
    const file = await exported(controlSystem.id, { includeLinkedProjects: false });
    assert.equal(file.linkedProjects, undefined);
    const imported = await ok("POST", "/api/projects/import", file);
    assert.equal(imported.createdProjects, 1);
    const duplicate = await ok("POST", `/api/projects/${controlSystem.id}/duplicate`, {});
    for (const { project } of [imported, duplicate]) {
      assert.equal((await ok("GET", `/api/projects/${project.id}`)).linkGroup, null);
      const [view] = await ok("GET", `/api/projects/${project.id}/views`);
      assert.deepEqual(homesIn(await flowOf(view.id)), { Machine: project.id, Press: project.id, Cabinet: project.id });
    }
  });

  test("a workspace backup restores the links", async () => {
    const { part: controlSystem } = await split();
    const backup = await ok("GET", "/api/workspace/backup");
    const groups = new Set(backup.projects.map((entry: Json) => entry.project.linkGroup).filter(Boolean));
    const known = new Set((await ok("GET", "/api/projects")).map((project: Json) => project.id));
    await ok("POST", "/api/projects/import", backup);
    const restored = (await ok("GET", "/api/projects")).filter((project: Json) => !known.has(project.id));
    const parts = restored.filter((project: Json) => project.linkGroup);
    assert.ok(parts.length >= 2 && groups.has(controlSystem.linkGroup));
    for (const project of parts) assert.ok(!groups.has(project.linkGroup));
  });
});
