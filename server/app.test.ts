import assert from "node:assert/strict";
import { recordRelationshipLinks } from "./services/relationship-links";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import { createApp } from "./app";
import type { AppConfig } from "./config";
import type { DatabaseHandle } from "./db";
import { projectContent, storedProject } from "./testing/project-content";
import { createTestDatabase } from "./testing/test-db";
import { seedDemoProject } from "./seed";
import { storage } from "./storage";
import { metamodelToEcore, modelToXmi } from "@shared/ecore-export";
import { baseMetamodel, metamodel as ecoreMetamodel, model as ecoreModel } from "@shared/ecore-export.fixture";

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
let localUserId: number;

before(async () => {
  database = await createTestDatabase();
  const { httpServer, auth } = await createApp(config, { requestLogging: false });
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
  closeServer = () => new Promise((resolve) => httpServer.close(() => resolve()));
  localUserId = (await auth.resolveSeedOwner!()).id;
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
  let json: any = undefined;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = undefined;
  }
  return { status: response.status, json, text, headers: response.headers };
}

async function createProject(overrides: Record<string, unknown> = {}) {
  const res = await request("POST", "/api/projects", {
    userId: localUserId,
    name: "Drone",
    description: "Quadcopter",
    projectType: "instance",
    ...overrides,
  });
  assert.equal(res.status, 201, res.text);
  return res.json as { id: number; userId: number; projectType: string };
}

async function createView(projectId: number, name = "Context") {
  const res = await request("POST", `/api/projects/${projectId}/views`, { name });
  assert.equal(res.status, 201, res.text);
  return res.json as { id: number; projectId: number };
}

const sampleFlow = (prefix: string) => ({
  nodes: [
    { id: `${prefix}-a`, type: "part", position: { x: 0, y: 0 }, data: { label: "Frame", type: "Object" } },
    { id: `${prefix}-b`, type: "part", position: { x: 200, y: 50 }, data: { label: "Motor", type: "Object" } },
  ],
  edges: [
    {
      id: `${prefix}-ab`,
      source: `${prefix}-a`,
      target: `${prefix}-b`,
      edgeType: "association",
      sourceHandle: null,
      targetHandle: null,
    },
  ],
});

/**
 * A diagram with what a copy, an import or a backup has to keep: a description,
 * a style and a size, attributes with value, unit, formula and metadata, an
 * element nested in another, and a relationship with a name, a multiplicity,
 * handles and an attribute of its own. `relationId` is the relationship type in
 * the metamodel that the relationship is one of, so that the formula that adds
 * up over it has something to add.
 */
const richFlow = (prefix: string, relationId: string) => ({
  nodes: [
    {
      id: `${prefix}-a`,
      type: "part",
      position: { x: 0, y: 0 },
      data: {
        label: "Frame",
        type: "Object",
        description: "Carries the drive",
        color: "#0369a1",
        icon: "Box",
        _nodeStyle: { width: 420, height: 260 },
        attributes: [
          { id: "mass", name: "mass", type: "number", value: "4.2", unit: "kg", metadata: [{ key: "Source", value: "CAD" }] },
          { id: "double", name: "double", type: "derived", formula: "[attr:mass] * 2", value: "8.4", unit: "kg" },
          { id: "total", name: "total", type: "related", formula: `[attr:mass] + sum([mass] of "rel:${relationId}")`, value: "5.7", unit: "kg" },
        ],
      },
    },
    {
      id: `${prefix}-b`,
      type: "part",
      position: { x: 40, y: 80 },
      parentId: `${prefix}-a`,
      data: { label: "Motor", type: "Object", attributes: [{ id: "mass", name: "mass", type: "number", value: "1.5", unit: "kg" }] },
    },
  ],
  edges: [
    {
      id: `${prefix}-ab`,
      source: `${prefix}-a`,
      target: `${prefix}-b`,
      edgeType: "composition",
      sourceHandle: "right",
      targetHandle: "left",
      data: {
        edgeType: "composition",
        label: "consists of",
        relationId,
        multiplicity: "1..2",
        attributes: [{ id: "q", name: "quantity", type: "number", value: "2" }],
      },
    },
  ],
});
const richRule = {
  id: "light",
  name: "Light parts",
  enabled: true,
  targetType: "all",
  expression: "[mass] < 2",
  outcome: { kind: "tag", label: "Light", color: "#16a34a" },
};
/** The project as it is stored, with the metamodels it uses, without ids and dates. */
const contentOf = async (projectId: number) =>
  projectContent(await storedProject(async (path) => (await request("GET", path)).json, projectId, { withMetamodels: true }));

describe("configuration and identity", () => {
  test("GET /api/config exposes the local edition and its features", async () => {
    const res = await request("GET", "/api/config");
    assert.equal(res.status, 200);
    assert.equal(res.json.edition, "local");
    assert.deepEqual(res.json.features, { ai: false });
    assert.equal(typeof res.json.version, "string");
  });

  test("GET /api/auth/me resolves the implicit local owner", async () => {
    const res = await request("GET", "/api/auth/me");
    assert.equal(res.status, 200);
    assert.equal(res.json.authKind, "local");
    assert.equal(res.json.role, "admin");
    assert.equal(res.json.user.id, localUserId);
    assert.equal(res.json.user.displayName, "Test Engineer");
    assert.equal(res.json.capabilities.canEditMetamodels, true);
  });

  test("share links are part of the hosted edition only", async () => {
    const project = await createProject({ name: "Private", projectType: "metamodel" });
    const res = await request("PUT", `/api/projects/${project.id}/share`);
    assert.equal(res.status, 403);
  });

  test("hosted-only endpoints are not part of the local API", async () => {
    // An existing project, so that "no such project" cannot stand in for "no such route".
    const project = await createProject({ name: "Local only" });
    for (const [method, path] of [
      ["POST", "/api/auth/login"],
      ["POST", "/api/auth/guest"],
      ["GET", `/api/projects/${project.id}/members`],
    ] as const) {
      const res = await request(method, path, method === "POST" ? {} : undefined);
      assert.equal(res.status, 404, `${method} ${path} -> ${res.status}`);
      assert.deepEqual(res.json, { message: "Not Found", path, method });
    }
    // Share links answer locally too, but nothing is shared there (#234).
    const share = await request("GET", "/api/shares/abc");
    assert.equal(share.status, 404);
  });
});

describe("projects", () => {
  test("custom symbols are saved with the project and checked", async () => {
    const project = await createProject({ name: "Brewery", projectType: "metamodel" });
    const tank = {
      id: "tank01",
      name: "Tank",
      kind: "svg",
      data: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24"/></svg>',
      followColour: true,
    };
    const saved = await request("PATCH", `/api/projects/${project.id}`, { symbols: [tank] });
    assert.equal(saved.status, 200, saved.text);
    assert.deepEqual(saved.json.symbols, [tank]);
    assert.equal(saved.json.name, "Brewery", "nothing else changes");

    const refused = await request("PATCH", `/api/projects/${project.id}`, { symbols: [{ ...tank, data: "<script>alert(1)</script>" }] });
    assert.equal(refused.status, 400);
    assert.match(refused.json.message, /not an SVG/);
    assert.deepEqual((await request("GET", `/api/projects/${project.id}`)).json.symbols, [tank]);
  });

  test("create, list, get, update and delete", async () => {
    const project = await createProject({ name: "Rover" });
    assert.equal(project.userId, localUserId);

    const list = await request("GET", "/api/projects");
    assert.equal(list.status, 200);
    assert.ok(list.json.some((p: { id: number }) => p.id === project.id));

    const updated = await request("PATCH", `/api/projects/${project.id}`, { name: "Rover v2" });
    assert.equal(updated.status, 200);
    assert.equal(updated.json.name, "Rover v2");

    const fetched = await request("GET", `/api/projects/${project.id}`);
    assert.equal(fetched.json.name, "Rover v2");
    assert.deepEqual(fetched.json.symbols, [], "a project starts without custom symbols");

    const deleted = await request("DELETE", `/api/projects/${project.id}`);
    assert.equal(deleted.status, 204);
    const gone = await request("GET", `/api/projects/${project.id}`);
    assert.equal(gone.status, 404);
  });

  test("rejects invalid input with 400", async () => {
    const res = await request("POST", "/api/projects", { userId: localUserId });
    assert.equal(res.status, 400);
  });

  test("the session user owns new projects regardless of the submitted userId", async () => {
    const project = await createProject({ userId: 999_999 });
    assert.equal(project.userId, localUserId);
  });

  test("instance projects keep referenced metamodels", async () => {
    const metamodel = await createProject({ name: "Vocabulary", projectType: "metamodel" });
    const instance = await createProject({ name: "Fleet" });
    const res = await request("PATCH", `/api/projects/${instance.id}`, {
      referencedMetamodels: [metamodel.id],
    });
    assert.equal(res.status, 200);
    assert.deepEqual(res.json.referencedMetamodels, [metamodel.id]);
  });
});

describe("authorization", () => {
  test("projects owned by another user are not accessible", async () => {
    const stranger = await storage.getOrCreateUser("someone-else");
    const foreign = await storage.createProject({
      userId: stranger.id,
      name: "Not mine",
      projectType: "instance",
    });
    const foreignView = await storage.createView({ projectId: foreign.id, name: "Hidden" });

    assert.equal((await request("GET", `/api/projects/${foreign.id}`)).status, 403);
    assert.equal((await request("DELETE", `/api/projects/${foreign.id}`)).status, 403);
    assert.equal((await request("GET", `/api/projects/${foreign.id}/views`)).status, 403);
    assert.equal((await request("GET", `/api/views/${foreignView.id}`)).status, 403);
    assert.equal((await request("GET", `/api/views/${foreignView.id}/flow`)).status, 403);
    assert.equal(
      (await request("POST", `/api/views/${foreignView.id}/sync`, sampleFlow("x"))).status,
      403,
    );
    const mine = (await request("GET", "/api/projects")).json as Array<{ id: number }>;
    assert.ok(!mine.some((p) => p.id === foreign.id), "foreign projects are not listed");
    assert.ok(await storage.getProject(foreign.id), "foreign project must survive");
  });

  test("unknown views and nodes return 404", async () => {
    assert.equal((await request("GET", "/api/views/987654")).status, 404);
    assert.equal((await request("GET", "/api/nodes/does-not-exist")).status, 404);
  });
});

describe("views and diagrams", () => {
  test("flow sync round-trips nodes, positions and edges", async () => {
    const project = await createProject();
    const view = await createView(project.id);
    const flow = sampleFlow(`p${project.id}`);

    const sync = await request("POST", `/api/views/${view.id}/sync`, flow);
    assert.ok(sync.status >= 200 && sync.status < 300, sync.text);

    const loaded = await request("GET", `/api/views/${view.id}/flow`);
    assert.equal(loaded.status, 200);
    assert.deepEqual(
      loaded.json.nodes.map((n: any) => [n.id, n.position]).sort(),
      flow.nodes.map((n) => [n.id, n.position]).sort(),
    );
    assert.equal(loaded.json.edges.length, 1);
    assert.equal(loaded.json.edges[0].source, flow.nodes[0].id);
  });

  test("a node can be placed in a second view of the same project", async () => {
    const project = await createProject();
    const first = await createView(project.id, "First");
    const second = await createView(project.id, "Second");
    const flow = sampleFlow(`shared${project.id}`);
    await request("POST", `/api/views/${first.id}/sync`, flow);

    const insert = await request(
      "POST",
      `/api/views/${second.id}/nodes/${flow.nodes[0].id}/insert`,
      { position: { x: 42, y: 24 } },
    );
    assert.ok(insert.status >= 200 && insert.status < 300, insert.text);

    const loaded = await request("GET", `/api/views/${second.id}/flow`);
    assert.deepEqual(loaded.json.nodes.map((n: any) => n.id), [flow.nodes[0].id]);
    assert.deepEqual(loaded.json.nodes[0].position, { x: 42, y: 24 });
  });

  test("inserting an unknown element answers 404, one of an unrelated project 400", async () => {
    const project = await createProject();
    const view = await createView(project.id);
    const missing = await request("POST", `/api/views/${view.id}/nodes/no-such-element/insert`, { position: { x: 0, y: 0 } });
    assert.equal(missing.status, 404, missing.text);
    assert.equal(missing.json.message, "Node not found");

    const stranger = await createProject({ name: "Stranger" });
    const strangerView = await createView(stranger.id);
    const flow = sampleFlow(`foreign${stranger.id}`);
    await request("POST", `/api/views/${strangerView.id}/sync`, flow);
    const foreign = await request("POST", `/api/views/${view.id}/nodes/${flow.nodes[0].id}/insert`, { position: { x: 0, y: 0 } });
    assert.equal(foreign.status, 400, foreign.text);
    assert.equal(foreign.json.message, "Node does not belong to this project, a referenced metamodel or a linked project");

    // Saving a diagram that shows it is refused the same way, and changes nothing.
    const save = await request("POST", `/api/views/${view.id}/sync`, { nodes: [flow.nodes[0]], edges: [] });
    assert.equal(save.status, 400, save.text);
    assert.equal(save.json.message, "The diagram contains an element of a project this one does not reference.");
    assert.deepEqual((await request("GET", `/api/views/${view.id}/flow`)).json.nodes, []);
  });

  test("inserting an element says how the diagram's revision changed, so the next save is not a conflict", async () => {
    const project = await createProject();
    const first = await createView(project.id, "First");
    const second = await createView(project.id, "Second");
    const flow = sampleFlow(`rev${project.id}`);
    await request("POST", `/api/views/${first.id}/sync`, flow);
    const opened = (await request("GET", `/api/views/${second.id}/flow`)).json.revision;

    const insert = await request("POST", `/api/views/${second.id}/nodes/${flow.nodes[0].id}/insert`, {
      position: { x: 10, y: 10 },
    });
    assert.equal(insert.json.revisionBefore, opened);
    const now = (await request("GET", `/api/views/${second.id}/flow`)).json;
    assert.equal(insert.json.revision, now.revision);
    assert.notEqual(insert.json.revision, opened);

    // Based on the old revision the save is refused; on the new one it goes through.
    const nodes = now.nodes.map((node: any) => ({ id: node.id, type: node.type, position: { x: 20, y: 20 }, data: node.data }));
    const stale = await request("POST", `/api/views/${second.id}/sync`, { nodes, edges: [], baseRevision: opened });
    assert.equal(stale.status, 409, stale.text);
    const current = await request("POST", `/api/views/${second.id}/sync`, { nodes, edges: [], baseRevision: insert.json.revision });
    assert.equal(current.status, 200, current.text);
  });

  test("the project graph lists every element once and the relationships of all diagrams", async () => {
    const project = await createProject({ projectType: "instance" });
    const first = await createView(project.id, "First");
    const second = await createView(project.id, "Second");
    const flow = sampleFlow(`graph${project.id}`);
    flow.edges[0] = { ...flow.edges[0], data: { label: "drives" } } as typeof flow.edges[0];
    await request("POST", `/api/views/${first.id}/sync`, flow);
    await request("POST", `/api/views/${second.id}/sync`, {
      nodes: [flow.nodes[0]],
      edges: [],
    });
    const graph = (await request("GET", `/api/projects/${project.id}/graph`)).json;
    assert.deepEqual(graph.elements.map((element: { name: string }) => element.name).sort(), ["Frame", "Motor"]);
    assert.deepEqual(graph.relationships, [
      {
        id: flow.edges[0].id,
        key: flow.edges[0].id,
        source: flow.nodes[0].id,
        target: flow.nodes[1].id,
        name: "drives",
        kind: "association",
        viewId: first.id,
      },
    ]);
  });

  test("a relationship shown in a second diagram is one relationship: offered, linked, kept in step and counted once (#130)", async () => {
    const project = await createProject({ projectType: "instance" });
    const first = await createView(project.id, "Overview");
    const second = await createView(project.id, "Owners");
    const flow = sampleFlow(`copies${project.id}`);
    const share = { id: "share", name: "share", type: "number", value: "50" };
    flow.edges[0] = { ...flow.edges[0], data: { label: "owns", attributes: [share], strokeColor: "#f00" } } as typeof flow.edges[0];
    assert.equal((await request("POST", `/api/views/${first.id}/sync`, flow)).status, 200);
    // Both elements are shown in the second diagram, without the relationship.
    assert.equal((await request("POST", `/api/views/${second.id}/sync`, { nodes: flow.nodes, edges: [] })).status, 200);

    // The second diagram is offered the relationship, as a linked copy.
    const hidden = await request("GET", `/api/views/${second.id}/hidden-relationships`);
    assert.equal(hidden.status, 200, hidden.text);
    assert.equal(hidden.json.relationships.length, 1);
    const offered = hidden.json.relationships[0];
    assert.equal(offered.key, flow.edges[0].id);
    assert.deepEqual(offered.viewIds, [first.id]);
    assert.notEqual(offered.copy.id, flow.edges[0].id);
    assert.equal(offered.copy.data.copyOf, flow.edges[0].id);
    assert.deepEqual(offered.copy.data.attributes, [share]);
    assert.equal(offered.copy.data.strokeColor, undefined, "how it is drawn stays the first diagram's");
    const forOther = await request("GET", `/api/views/${second.id}/hidden-relationships?nodeId=nobody`);
    assert.equal(forOther.json.relationships.length, 0);

    // Shown with a value changed there: the first diagram's copy follows, keeping its colour.
    const copy = { ...offered.copy, data: { ...offered.copy.data, attributes: [{ ...share, value: "60" }] } };
    assert.equal((await request("POST", `/api/views/${second.id}/sync`, { nodes: flow.nodes, edges: [copy] })).status, 200);
    const firstEdge = (await request("GET", `/api/views/${first.id}/flow`)).json.edges[0];
    assert.equal(firstEdge.data.attributes[0].value, "60");
    assert.equal(firstEdge.data.strokeColor, "#f00");
    assert.equal(firstEdge.data.copyOf, undefined);
    assert.equal((await request("GET", `/api/views/${second.id}/hidden-relationships`)).json.relationships.length, 0);

    // And back: a change in the first diagram reaches the copy.
    const renamed = { ...flow, edges: [{ ...firstEdge, data: { ...firstEdge.data, label: "holds" } }] };
    assert.equal((await request("POST", `/api/views/${first.id}/sync`, renamed)).status, 200);
    const secondEdge = (await request("GET", `/api/views/${second.id}/flow`)).json.edges[0];
    assert.equal(secondEdge.data.label, "holds");
    assert.equal(secondEdge.data.copyOf, flow.edges[0].id);

    // Formulas, rules and exports count it once.
    const graph = (await request("GET", `/api/projects/${project.id}/graph`)).json;
    assert.equal(graph.relationships.length, 1);
    const csv = await request("POST", `/api/projects/${project.id}/export`, { format: "relationships-csv" });
    assert.equal(csv.status, 200, csv.text);
    assert.equal(csv.text.trim().split("\n").length, 2, csv.text);

    // A copy of the project keeps the copies linked.
    const exported = await request("POST", `/api/projects/${project.id}/export`, { format: "json" });
    const imported = await request("POST", "/api/projects/import", JSON.parse(exported.text));
    assert.equal(imported.status, 201, imported.text);
    const importedGraph = (await request("GET", `/api/projects/${imported.json.project.id}/graph`)).json;
    assert.equal(importedGraph.relationships.length, 1);
  });

  test("a relationship keeps its attributes, and the graph gives them to formulas and rules", async () => {
    const project = await createProject({ projectType: "instance" });
    const view = await createView(project.id, "Links");
    const flow = sampleFlow(`linkattr${project.id}`);
    const cost = { id: "cost", name: "cost", type: "number", value: "4", unit: "EUR" };
    flow.edges[0] = { ...flow.edges[0], data: { label: "comesFrom", attributes: [cost] } } as typeof flow.edges[0];
    const saved = await request("POST", `/api/views/${view.id}/sync`, flow);
    assert.equal(saved.status, 200, saved.text);

    const loaded = (await request("GET", `/api/views/${view.id}/flow`)).json;
    assert.deepEqual(loaded.edges[0].data.attributes, [cost]);
    const graph = (await request("GET", `/api/projects/${project.id}/graph`)).json;
    assert.deepEqual(graph.relationships[0].attributes, [cost]);

    // An attribute without an id is refused, as other malformed relationship data is.
    const broken = { ...flow, edges: [{ ...flow.edges[0], data: { label: "comesFrom", attributes: [{ name: "cost" }] } }] };
    assert.equal((await request("POST", `/api/views/${view.id}/sync`, broken)).status, 400);
  });

  test("a calculated value is not a change: saving one does not make the other diagram's save a conflict", async () => {
    const project = await createProject({ projectType: "instance" });
    const first = await createView(project.id, "First");
    const second = await createView(project.id, "Second");
    const total = { id: "total", name: "total", type: "related", formula: 'count(of all)', value: "1", unit: "" };
    const flow = sampleFlow(`calc${project.id}`);
    flow.nodes[0] = { ...flow.nodes[0], data: { ...flow.nodes[0].data, attributes: [total] } } as typeof flow.nodes[0];
    await request("POST", `/api/views/${first.id}/sync`, flow);
    await request("POST", `/api/views/${second.id}/sync`, { nodes: [flow.nodes[0]], edges: [] });
    const opened = (await request("GET", `/api/views/${second.id}/flow`)).json.revision;
    // The first diagram is saved with a recalculated value of the shared element.
    const recalculated = { ...flow, nodes: [{ ...flow.nodes[0], data: { ...flow.nodes[0].data, attributes: [{ ...total, value: "5" }] } }, flow.nodes[1]] };
    assert.equal((await request("POST", `/api/views/${first.id}/sync`, recalculated)).status, 200);
    assert.equal((await request("GET", `/api/views/${second.id}/flow`)).json.revision, opened);
  });

  test("an older relationship gets its metamodel relationship recorded, and a Related Formula follows it after a rename", async () => {
    const metamodel = await createProject({ name: "Linked types", projectType: "metamodel" });
    const typesView = await createView(metamodel.id, "Types");
    const types = {
      nodes: [
        { id: `lt${metamodel.id}-machine`, type: "partdef", position: { x: 0, y: 0 }, data: { label: "Machine", type: "Object" } },
        { id: `lt${metamodel.id}-part`, type: "partdef", position: { x: 300, y: 0 }, data: { label: "Part", type: "Object" } },
      ],
      edges: [
        {
          id: `lt${metamodel.id}-consists`,
          source: `lt${metamodel.id}-machine`,
          target: `lt${metamodel.id}-part`,
          edgeType: "composition",
          sourceHandle: null,
          targetHandle: null,
          data: { label: "consists of", edgeType: "composition" },
        },
      ],
    };
    assert.equal((await request("POST", `/api/views/${typesView.id}/sync`, types)).status, 200);
    const typeId = (node: string) => `mm:${metamodel.id}:lt${metamodel.id}-${node}`;
    const relationId = `lt${metamodel.id}-consists`;

    const model = await createProject({ name: "Linked model", projectType: "instance" });
    await request("PATCH", `/api/projects/${model.id}`, { referencedMetamodels: [metamodel.id] });
    const view = await createView(model.id, "Structure");
    const parts = {
      id: "parts",
      name: "parts mass",
      type: "related",
      formula: `sum([attr:mass] of "rel:${relationId}")`,
      value: "",
      unit: "",
    };
    const element = (id: string, type: string, attributes: unknown[]) => ({
      id: `lm${model.id}-${id}`,
      type: "part",
      position: { x: 0, y: 0 },
      data: { label: id, type, typeId: typeId(type.toLowerCase()), attributes },
    });
    const saved = await request("POST", `/api/views/${view.id}/sync`, {
      nodes: [
        element("E1", "Machine", [parts]),
        element("P1", "Part", [{ id: "mass", name: "mass", type: "number", value: "2", unit: "" }]),
      ],
      edges: [
        // Drawn before relationships recorded their metamodel relationship.
        {
          id: `lm${model.id}-e`,
          source: `lm${model.id}-E1`,
          target: `lm${model.id}-P1`,
          edgeType: "composition",
          sourceHandle: null,
          targetHandle: null,
          data: { label: "consists of", edgeType: "composition" },
        },
      ],
    });
    assert.equal(saved.status, 200, saved.text);

    assert.ok((await recordRelationshipLinks()) >= 1);
    const flow = (await request("GET", `/api/views/${view.id}/flow`)).json;
    assert.equal(flow.edges[0].data.relationId, relationId);
    // Once recorded, nothing is left to do for it.
    assert.equal(await recordRelationshipLinks(), 0);
    assert.equal((await request("GET", `/api/views/${view.id}/flow`)).json.edges[0].data.relationId, relationId);

    // Since the server started, a relationship was added that does not record its metamodel
    // relationship yet (as an import would), and one with a name of its own.
    const current = (await request("GET", `/api/views/${view.id}/flow`)).json;
    const part = (id: string) => element(id, "Part", [{ id: "mass", name: "mass", type: "number", value: "1", unit: "" }]);
    const relationship = (id: string, target: string, label: string) => ({
      id: `lm${model.id}-${id}`,
      source: `lm${model.id}-E1`,
      target: `lm${model.id}-${target}`,
      edgeType: "composition",
      sourceHandle: null,
      targetHandle: null,
      data: { label, edgeType: "composition" },
    });
    const resaved = await request("POST", `/api/views/${view.id}/sync`, {
      nodes: [...current.nodes, part("P2"), part("P3")],
      edges: [...current.edges, relationship("e2", "P2", "consists of"), relationship("e3", "P3", "holds")],
    });
    assert.equal(resaved.status, 200, resaved.text);
    assert.equal(resaved.json.relabeled, 0, "saving a model renames nothing");

    // The metamodel relationship is renamed: the model's relationships made from it take the new
    // name, the one added since included; the one with a name of its own keeps it.
    types.edges[0].data.label = "contains";
    const renamed = await request("POST", `/api/views/${typesView.id}/sync`, types);
    assert.equal(renamed.status, 200, renamed.text);
    assert.equal(renamed.json.relabeled, 2);
    const labels = Object.fromEntries(
      (await request("GET", `/api/views/${view.id}/flow`)).json.edges.map((edge: { id: string; data: { label: string } }) => [
        edge.id.replace(`lm${model.id}-`, ""),
        edge.data.label,
      ]),
    );
    assert.deepEqual(labels, { e: "contains", e2: "contains", e3: "holds" });
    // Saving the metamodel again without a rename relabels nothing.
    assert.equal((await request("POST", `/api/views/${typesView.id}/sync`, types)).json.relabeled, 0);
    const exported = (await request("POST", `/api/projects/${model.id}/export`, { format: "json" })).json;
    const machine = exported.views[0].nodes.find((node: { data: { label: string } }) => node.data.label === "E1");
    // P1 and P2: the relationship named "holds" is not the metamodel's.
    assert.equal(machine.data.attributes[0].value, "3");
    // Validation finds the renamed relationships valid; only the one named "holds" is reported.
    const validated = await request("POST", `/api/views/${view.id}/validate`);
    assert.equal(validated.status, 200, validated.text);
    assert.deepEqual(
      validated.json.issues.map((issue: { id: string }) => issue.id),
      [`lm${model.id}-e3`],
    );
  });

  test("rejects edges whose endpoints are missing", async () => {
    const project = await createProject();
    const view = await createView(project.id);
    const flow = sampleFlow(`bad${project.id}`);
    flow.edges[0].target = "missing-node";
    const res = await request("POST", `/api/views/${view.id}/sync`, flow);
    assert.equal(res.status, 400, res.text);
  });

  test("deleting a project removes its views and diagram content", async () => {
    const project = await createProject();
    const view = await createView(project.id);
    const flow = sampleFlow(`del${project.id}`);
    await request("POST", `/api/views/${view.id}/sync`, flow);

    assert.equal((await request("DELETE", `/api/projects/${project.id}`)).status, 204);
    assert.equal(await storage.getView(view.id), undefined);
    assert.equal(await storage.getNodeById(flow.nodes[0].id), undefined);
  });
});

describe("export", () => {
  test("exports JSON and CSV", async () => {
    const project = await createProject({ name: "Export me" });
    const view = await createView(project.id);
    await request("POST", `/api/views/${view.id}/sync`, sampleFlow(`exp${project.id}`));

    const json = await request("POST", `/api/projects/${project.id}/export`, { format: "json" });
    assert.equal(json.status, 200, json.text);
    assert.match(json.text, /Frame/);

    const csv = await request("POST", `/api/projects/${project.id}/export`, {
      format: "elements-csv",
    });
    assert.equal(csv.status, 200);
    assert.match(csv.headers.get("content-type") ?? "", /text\/csv/);
    assert.match(csv.text, /Motor/);
  });
});

describe("optional features", () => {
  test("the AI assistant reports 503 when no API key is configured", async () => {
    const project = await createProject({ projectType: "metamodel" });
    const view = await createView(project.id);
    const res = await request("POST", `/api/projects/${project.id}/views/${view.id}/ai/metamodel`, {
      messages: [{ role: "user", content: "Model a drone" }],
    });
    assert.equal(res.status, 503);
  });
});

describe("API routing", () => {
  test("unknown API paths return JSON 404 and wrong methods 405", async () => {
    const missing = await request("GET", "/api/definitely-not-a-route");
    assert.equal(missing.status, 404);
    assert.equal(missing.json.message, "Not Found");

    const wrongMethod = await request("PUT", "/api/config");
    assert.equal(wrongMethod.status, 405);
    assert.match(wrongMethod.headers.get("allow") ?? "", /GET/);
  });
});

describe("demo seed", () => {
  test("creates the demo project once for an empty workspace", async () => {
    const owner = await storage.getOrCreateUser("seed-owner");
    assert.equal(await seedDemoProject(owner.id), true);
    assert.equal(await seedDemoProject(owner.id), false);
    const projects = await storage.getProjectsByUser(owner.id);
    assert.equal(projects.length, 1);
    const [view] = await storage.getViews(projects[0].id);
    const flow = await storage.getFlow(view.id);
    assert.equal(flow.nodes.length, 2);
    assert.equal(flow.edges.length, 1);
  });

  test("seeding two workspaces does not collide on node ids", async () => {
    const other = await storage.getOrCreateUser("seed-owner-2");
    assert.equal(await seedDemoProject(other.id), true);
    // Each workspace has its own two elements and their relationship: the second seed took none of the first's.
    const seeded = [];
    for (const username of ["seed-owner", "seed-owner-2"]) {
      const [project] = await storage.getProjectsByUser((await storage.getOrCreateUser(username)).id);
      const [view] = await storage.getViews(project.id);
      const flow = await storage.getFlow(view.id);
      assert.deepEqual(flow.nodes.map((node) => (node.data as { label: string }).label).sort(), ["External Entity", "System"]);
      assert.equal(flow.edges.length, 1);
      seeded.push(...flow.nodes.map((node) => node.id));
    }
    assert.equal(new Set(seeded).size, 4);
  });
});

describe("element identity and lifecycle", () => {
  test("an element is deleted once it is removed from its last diagram", async () => {
    const project = await createProject();
    const first = await createView(project.id, "First");
    const second = await createView(project.id, "Second");
    const flow = sampleFlow(`life${project.id}`);
    const [a, b] = flow.nodes;
    await request("POST", `/api/views/${first.id}/sync`, flow);
    await request("POST", `/api/views/${second.id}/nodes/${a.id}/insert`, { position: { x: 0, y: 0 } });

    // Remove both elements from the first diagram: A is still in the second one.
    const cleared = await request("POST", `/api/views/${first.id}/sync`, { nodes: [], edges: [] });
    assert.ok(cleared.status < 300, cleared.text);
    assert.ok(await storage.getNodeById(a.id), "A is still placed in the second diagram");
    assert.equal(await storage.getNodeById(b.id), undefined, "B was in no other diagram");

    // Deleting the last diagram that contains A deletes A.
    assert.equal((await request("DELETE", `/api/views/${second.id}`)).status, 204);
    assert.equal(await storage.getNodeById(a.id), undefined);
  });

  test("removing a referenced metamodel element from an instance diagram keeps it", async () => {
    const metamodel = await createProject({ name: "MM", projectType: "metamodel" });
    const mmView = await createView(metamodel.id, "Types");
    const typeNode = {
      id: `mm-type-${metamodel.id}`,
      type: "partdef",
      position: { x: 0, y: 0 },
      data: { label: "Sensor" },
    };
    await request("POST", `/api/views/${mmView.id}/sync`, { nodes: [typeNode], edges: [] });

    const instance = await createProject({ name: "Inst" });
    await request("PATCH", `/api/projects/${instance.id}`, { referencedMetamodels: [metamodel.id] });
    const instView = await createView(instance.id);
    const placed = await request("POST", `/api/views/${instView.id}/sync`, { nodes: [typeNode], edges: [] });
    assert.ok(placed.status < 300, placed.text);
    await request("POST", `/api/views/${instView.id}/sync`, { nodes: [], edges: [] });

    assert.ok(await storage.getNodeById(typeNode.id), "metamodel element survives");
  });
});

describe("project integrity", () => {
  test("only accessible metamodel projects can be referenced", async () => {
    const instance = await createProject({ name: "Refs" });
    const otherInstance = await createProject({ name: "Not a metamodel" });
    const stranger = await storage.getOrCreateUser("reference-stranger");
    const foreignMetamodel = await storage.createProject({
      userId: stranger.id,
      name: "Foreign MM",
      projectType: "metamodel",
    });

    for (const [ids, message] of [
      [[otherInstance.id], /not a metamodel/],
      [[foreignMetamodel.id], /not found/],
      [[987654], /not found/],
      [[instance.id], /itself/],
    ] as const) {
      const res = await request("PATCH", `/api/projects/${instance.id}`, {
        referencedMetamodels: ids,
      });
      assert.equal(res.status, 400, `${ids} -> ${res.text}`);
      assert.match(res.json.message, message);
    }

    const created = await request("POST", "/api/projects", {
      name: "Sneaky",
      projectType: "instance",
      referencedMetamodels: [foreignMetamodel.id],
    });
    assert.equal(created.status, 400);
  });

  test("a metamodel can build on another, but not on one that builds on it (#100)", async () => {
    const base = await createProject({ name: "Base", projectType: "metamodel" });
    const middle = await createProject({ name: "Middle", projectType: "metamodel" });
    const top = await createProject({ name: "Top", projectType: "metamodel" });
    assert.equal((await request("PATCH", `/api/projects/${middle.id}`, { referencedMetamodels: [base.id] })).status, 200);
    assert.equal((await request("PATCH", `/api/projects/${top.id}`, { referencedMetamodels: [middle.id] })).status, 200);
    for (const [id, refs] of [
      [base.id, [middle.id]],
      [base.id, [top.id]],
      [middle.id, [base.id, top.id]],
    ] as const) {
      const res = await request("PATCH", `/api/projects/${id}`, { referencedMetamodels: refs });
      assert.equal(res.status, 400, res.text);
      assert.match(res.json.message, /already builds on this metamodel/);
    }
    assert.deepEqual((await storage.getProject(base.id))?.referencedMetamodels, []);
  });

  test("a reference to a since-deleted metamodel does not block other edits", async () => {
    const metamodel = await createProject({ name: "Short-lived", projectType: "metamodel" });
    const instance = await createProject({ name: "Survivor" });
    await request("PATCH", `/api/projects/${instance.id}`, { referencedMetamodels: [metamodel.id] });
    await request("DELETE", `/api/projects/${metamodel.id}`);

    const renamed = await request("PATCH", `/api/projects/${instance.id}`, {
      name: "Survivor 2",
      referencedMetamodels: [metamodel.id],
    });
    assert.equal(renamed.status, 200, renamed.text);
    const cleared = await request("PATCH", `/api/projects/${instance.id}`, { referencedMetamodels: [] });
    assert.deepEqual(cleared.json.referencedMetamodels, []);
  });

  test("the owner of a project cannot be changed through an update", async () => {
    const project = await createProject();
    const other = await storage.getOrCreateUser("would-be-owner");
    const res = await request("PATCH", `/api/projects/${project.id}`, { userId: other.id, name: "Mine" });
    assert.equal(res.status, 200);
    assert.equal(res.json.userId, localUserId);
  });
});

describe("element data validation", () => {
  test("rejects element data with the wrong structure and keeps open-ended fields", async () => {
    const project = await createProject();
    const view = await createView(project.id);
    const node = (id: string, data: unknown) => ({ id: `${id}-${project.id}`, type: "part", position: { x: 0, y: 0 }, data });

    for (const data of ["just text", null, [1, 2], { label: 42 }, { attributes: "none" }]) {
      const res = await request("POST", `/api/views/${view.id}/sync`, { nodes: [node("bad", data)], edges: [] });
      assert.equal(res.status, 400, `${JSON.stringify(data)} -> ${res.status}`);
    }

    const rich = { label: "Pump", attributes: [{ id: "a1", name: "flow", value: "3", unit: "l/s", type: "number" }], color: "#fff", _nodeStyle: { width: 300 } };
    const ok = await request("POST", `/api/views/${view.id}/sync`, { nodes: [node("good", rich)], edges: [] });
    assert.ok(ok.status < 300, ok.text);
    const loaded = (await request("GET", `/api/views/${view.id}/flow`)).json;
    assert.deepEqual(loaded.nodes[0].data, rich);
  });
});

describe("guided tutorial", () => {
  test("creates a metamodel and an instance model typed by it", async () => {
    const res = await request("POST", "/api/tutorial");
    assert.equal(res.status, 201, res.text);
    const { metamodel, instance, metamodelViewId, instanceViewId } = res.json;
    assert.equal(metamodel.templateId, "tutorial");
    assert.equal(metamodel.projectType, "metamodel");
    assert.equal(instance.templateId, "tutorial");
    assert.deepEqual(instance.referencedMetamodels, [metamodel.id]);

    const types = (await request("GET", `/api/views/${metamodelViewId}/flow`)).json;
    const typeIds = new Set(types.nodes.map((node: { id: string }) => `mm:${metamodel.id}:${node.id}`));
    assert.ok(types.nodes.length >= 3);
    assert.ok(types.edges.length >= 2);

    const model = (await request("GET", `/api/views/${instanceViewId}/flow`)).json;
    assert.ok(model.nodes.length >= 3);
    for (const node of model.nodes) {
      assert.ok(typeIds.has(node.data.typeId), `${node.data.label} is typed by a metamodel element`);
      assert.equal(node.data.inheritStyle, true);
    }
    // Side-by-side elements connect right to left, stacked ones bottom to top.
    const handles = model.edges.map((edge: { sourceHandle: string | null; targetHandle: string | null }) => `${edge.sourceHandle}->${edge.targetHandle}`).sort();
    assert.deepEqual(handles, ["bottom->top", "right->left", "right->left"]);
  });

  test("the model starts with one gap and the rule that finds it", async () => {
    const { metamodel, metamodelViewId, instanceViewId } = (await request("POST", "/api/tutorial")).json;
    const types = (await request("GET", `/api/views/${metamodelViewId}/flow`)).json;
    const battery = types.nodes.find((node: { data: { label: string } }) => node.data.label === "Battery");
    const batteryTypeId = `mm:${metamodel.id}:${battery.id}`;

    // The rule points at the Battery type of this run, not the one in the template file.
    const view = (await request("GET", `/api/views/${instanceViewId}`)).json;
    assert.equal(view.modelRules.length, 1);
    assert.equal(view.modelRules[0].targetType, batteryTypeId);
    assert.equal(view.modelRules[0].outcome.kind, "issue");

    const model = (await request("GET", `/api/views/${instanceViewId}/flow`)).json;
    type Element = { data: { label: string; typeId: string; attributes?: Array<{ name: string; value: string }> } };
    const withoutCapacity = model.nodes
      .filter((node: Element) => node.data.typeId === batteryTypeId)
      .filter((node: Element) => !node.data.attributes?.find((attr) => attr.name === "capacity")?.value)
      .map((node: Element) => node.data.label);
    assert.deepEqual(withoutCapacity, ["Pack B"]);

    // Apart from that gap, which the rule reports, the model follows its metamodel.
    const { issues } = (await request("POST", `/api/views/${instanceViewId}/validate`)).json;
    assert.deepEqual(
      issues.map((issue: { message: string }) => issue.message),
      ["Instance rule · Every battery needs a capacity: Pack B: No capacity entered."],
    );
    await request("DELETE", "/api/tutorial");
  });

  test("the PPR tutorial brings its metamodel, a model with gaps and the rule that finds one", async () => {
    const res = await request("POST", "/api/tutorial/ppr");
    assert.equal(res.status, 201, res.text);
    const { metamodel, instance, metamodelViewId, instanceViewId } = res.json;
    assert.equal(metamodel.templateId, "tutorial-ppr");
    assert.equal(instance.templateId, "tutorial-ppr");
    assert.deepEqual(instance.referencedMetamodels, [metamodel.id]);

    // Product, process and resource are PPR elements and relate the PPR way.
    type TypeNode = { id: string; data: { label: string } };
    type Relationship = { source: string; target: string; edgeType: string; data: { label?: string } };
    const types = (await request("GET", `/api/views/${metamodelViewId}/flow`)).json;
    const idOf = (label: string) => types.nodes.find((node: TypeNode) => node.data.label === label).id;
    const relationships = types.edges
      .map((edge: Relationship) => {
        const label = (id: string) => types.nodes.find((node: TypeNode) => node.id === id).data.label;
        return `${label(edge.source)} ${edge.edgeType === "generalization" ? "is a" : edge.data.label} ${label(edge.target)}`;
      })
      .sort();
    assert.deepEqual(relationships, [
      "Process is a PPR element",
      "Process produces Product",
      "Product goes into Process",
      "Product is a PPR element",
      "Resource executes Process",
      "Resource is a PPR element",
    ]);

    // The rule points at the Requirement type of this run.
    const view = (await request("GET", `/api/views/${instanceViewId}`)).json;
    assert.equal(view.modelRules.length, 1);
    assert.equal(view.modelRules[0].targetType, `mm:${metamodel.id}:${idOf("Requirement")}`);

    // The model follows its metamodel; what is missing is for the learner to find:
    // nothing produces the Bracket, and no requirement is traced yet (which the rule reports).
    const { issues } = (await request("POST", `/api/views/${instanceViewId}/validate`)).json;
    assert.deepEqual(issues.map((issue: { message: string }) => issue.message).sort(), [
      "Instance rule · Every requirement is satisfied: Carries 5 kg: Nothing satisfies this requirement yet.",
      "Instance rule · Every requirement is satisfied: Corrosion protection: Nothing satisfies this requirement yet.",
    ]);
    const model = (await request("GET", `/api/views/${instanceViewId}/flow`)).json;
    type Element = { id: string; data: { label: string; type: string } };
    const bracket = model.nodes.find((node: Element) => node.data.label === "Bracket");
    assert.ok(!model.edges.some((edge: Relationship) => edge.target === bracket.id));
    const requirements = model.nodes.filter((node: Element) => node.data.type === "Requirement");
    assert.deepEqual(requirements.map((node: Element) => node.data.label).sort(), ["Carries 5 kg", "Corrosion protection"]);
    assert.ok(!model.edges.some((edge: Relationship) => requirements.some((node: Element) => node.id === edge.target)));
  });

  test("every tutorial's template creates a metamodel and a model that follows it", async () => {
    const { TUTORIALS } = await import("@shared/tutorial");
    for (const tutorial of TUTORIALS) {
      const res = await request("POST", `/api/tutorial/${tutorial.id}`);
      assert.equal(res.status, 201, `${tutorial.id}: ${res.text}`);
      const { metamodel, instance, metamodelViewId, instanceViewId } = res.json;
      assert.equal(metamodel.templateId, tutorial.templateId, tutorial.id);
      assert.equal(instance.templateId, tutorial.templateId, tutorial.id);
      assert.ok(instance.referencedMetamodels.includes(metamodel.id), tutorial.id);
      assert.ok(metamodelViewId && instanceViewId, tutorial.id);
      // Whatever the model is meant to lack (which its rules may report), it is typed by its
      // metamodel, uses only relationships the metamodel allows, and has its types' attributes.
      const { issues } = (await request("POST", `/api/views/${instanceViewId}/validate`)).json;
      const structural = (issues as Array<{ message: string }>).filter((issue) => !/^(Instance|Meta) rule · /.test(issue.message));
      assert.deepEqual(structural, [], `${tutorial.id}: ${JSON.stringify(structural)}`);
      const removed = await request("DELETE", `/api/tutorial/${tutorial.id}`);
      assert.ok(removed.json.deletedProjects >= 2, tutorial.id);
    }
  });

  test("a tutorial's extra projects are marked and removed with it", async () => {
    const { metamodel, instance } = (await request("POST", "/api/tutorial/reuse")).json;
    const projects = (await request("GET", "/api/projects")).json as Array<{
      id: number;
      name: string;
      templateId: string | null;
      referencedMetamodels: number[];
    }>;
    const extras = projects.filter((project) => project.templateId === "tutorial-reuse+extra");
    assert.deepEqual(extras.map((project) => project.name), ["Tutorial · Radio modules"]);
    // The second metamodel builds on the first.
    assert.deepEqual(extras[0].referencedMetamodels, [metamodel.id]);
    // A copy of the model made by the learner goes with the tutorial too.
    const copy = await request("POST", `/api/projects/${instance.id}/duplicate`, {});
    assert.equal(copy.status, 201, copy.text);
    const removed = await request("DELETE", "/api/tutorial/reuse");
    assert.equal(removed.json.deletedProjects, 4);
    const left = (await request("GET", "/api/projects")).json as Array<{ id: number }>;
    assert.ok(!left.some((project) => [metamodel.id, instance.id, extras[0].id, copy.json.project.id].includes(project.id)));
  });

  test("tutorials are created and removed one at a time; an unknown one is a 404", async () => {
    await request("DELETE", "/api/tutorial");
    await request("POST", "/api/tutorial/basics");
    await request("POST", "/api/tutorial/ppr");
    assert.equal((await request("POST", "/api/tutorial/nonsense")).status, 404);
    assert.equal((await request("DELETE", "/api/tutorial/nonsense")).status, 404);

    const removed = await request("DELETE", "/api/tutorial/ppr");
    assert.equal(removed.json.deletedProjects, 2);
    const left = (await request("GET", "/api/projects")).json as Array<{ templateId: string | null }>;
    assert.deepEqual(left.map((project) => project.templateId).filter((id) => id?.startsWith("tutorial")), ["tutorial", "tutorial"]);
    await request("DELETE", "/api/tutorial");
  });

  test("a second tutorial gets its own elements, and removing deletes all tutorial projects", async () => {
    const first = (await request("POST", "/api/tutorial")).json;
    const second = (await request("POST", "/api/tutorial")).json;
    assert.notEqual(first.metamodel.id, second.metamodel.id);
    const keep = await createProject({ name: "Mine" });

    const removed = await request("DELETE", "/api/tutorial");
    assert.equal(removed.status, 200);
    assert.ok(removed.json.deletedProjects >= 4);
    const remaining = (await request("GET", "/api/projects")).json as Array<{ id: number; templateId: string | null }>;
    assert.ok(remaining.every((project) => !project.templateId?.startsWith("tutorial")));
    assert.ok(remaining.some((project) => project.id === keep.id), "own projects are kept");
  });
});

describe("export of nested metamodel references", () => {
  test("includes metamodels referenced by referenced metamodels, once each", async () => {
    const base = await createProject({ name: "Base vocabulary", projectType: "metamodel" });
    const derived = await createProject({ name: "Derived vocabulary", projectType: "metamodel" });
    assert.equal((await request("PATCH", `/api/projects/${derived.id}`, { referencedMetamodels: [base.id] })).status, 200);
    const model = await createProject({ name: "Model" });
    await request("PATCH", `/api/projects/${model.id}`, { referencedMetamodels: [derived.id, base.id] });

    const res = await request("POST", `/api/projects/${model.id}/export`, {
      format: "json",
      includeReferencedMetamodels: true,
    });
    assert.equal(res.status, 200, res.text);
    const names = JSON.parse(res.text).referencedMetamodels.map((entry: { project: { name: string } }) => entry.project.name);
    assert.deepEqual(names.sort(), ["Base vocabulary", "Derived vocabulary"]);
  });
});

describe("demo seed connection points", () => {
  test("the demo relationship connects side handles", async () => {
    const owner = await storage.getOrCreateUser("seed-handles");
    await seedDemoProject(owner.id);
    const [project] = await storage.getProjectsByUser(owner.id);
    const [view] = await storage.getViews(project.id);
    const flow = await storage.getFlow(view.id);
    assert.equal(flow.edges[0].sourceHandle, "right");
    assert.equal(flow.edges[0].targetHandle, "left");
  });
});

describe("relationship data", () => {
  test("rejects relationships with an unknown type, handle or wrongly typed data", async () => {
    const project = await createProject();
    const view = await createView(project.id);
    const flow = sampleFlow(`rel${project.id}`);
    const withEdge = (patch: Record<string, unknown>) => ({ ...flow, edges: [{ ...flow.edges[0], ...patch }] });

    for (const patch of [
      { edgeType: "flows-into" },
      { sourceHandle: "middle" },
      { data: "just text" },
      { data: [1, 2] },
      { data: { label: 42 } },
      { data: { lineStyle: "wavy" } },
      { data: { strokeWidth: -1 } },
      { data: { sourceAnchor: { side: "top", offset: 2 } } },
    ]) {
      const res = await request("POST", `/api/views/${view.id}/sync`, withEdge(patch));
      assert.equal(res.status, 400, `${JSON.stringify(patch)} -> ${res.status}`);
    }
  });

  test("stores relationships in canonical form and keeps open-ended fields", async () => {
    const project = await createProject();
    const view = await createView(project.id);
    const flow = sampleFlow(`canon${project.id}`);
    const res = await request("POST", `/api/views/${view.id}/sync`, {
      ...flow,
      edges: [
        { ...flow.edges[0], edgeType: "composition", sourceHandle: "top-source", targetHandle: null, data: { label: "has", custom: { x: 1 } } },
      ],
    });
    assert.ok(res.status < 300, res.text);
    const [edge] = (await request("GET", `/api/views/${view.id}/flow`)).json.edges;
    assert.equal(edge.edgeType, "composition");
    assert.deepEqual([edge.sourceHandle, edge.targetHandle], ["top", "top"]);
    assert.deepEqual(edge.data, { label: "has", custom: { x: 1 }, edgeType: "composition" });
  });
});

describe("server-controlled project fields", () => {
  test("clients cannot set templateId or change a project's kind", async () => {
    const created = await request("POST", "/api/projects", {
      name: "Not a tutorial",
      projectType: "metamodel",
      templateId: "tutorial",
    });
    assert.equal(created.status, 201, created.text);
    assert.equal(created.json.templateId, null, "templateId is ignored on create");

    const patched = await request("PATCH", `/api/projects/${created.json.id}`, {
      name: "Renamed",
      projectType: "instance",
      templateId: "tutorial",
    });
    assert.equal(patched.status, 200, patched.text);
    assert.equal(patched.json.name, "Renamed");
    assert.equal(patched.json.projectType, "metamodel", "the kind is fixed at creation");
    assert.equal(patched.json.templateId, null);

    // Removing the tutorial therefore never touches this project.
    await request("DELETE", "/api/tutorial");
    assert.equal((await request("GET", `/api/projects/${created.json.id}`)).status, 200);
  });
});

describe("malformed requests", () => {
  test("ids that cannot exist answer 404 and the server keeps running", async () => {
    for (const path of [
      "/api/projects/abc",
      "/api/projects/99999999999999",
      "/api/projects/1.5",
      "/api/views/abc",
      "/api/views/abc/flow",
      "/api/views/99999999999999/flow",
      "/api/projects/abc/views",
    ]) {
      assert.equal((await request("GET", path)).status, 404, path);
    }
    assert.equal((await request("PATCH", "/api/projects/abc", { name: "x" })).status, 404);
    assert.equal((await request("DELETE", "/api/views/0")).status, 404);
    assert.equal((await request("GET", "/api/config")).status, 200);
  });
});

describe("requests from other websites", () => {
  const raw = (method: string, path: string, headers: Record<string, string>, body?: string) =>
    fetch(`${baseUrl}${path}`, { method, headers, body });

  test("form posts and cross-origin writes are refused", async () => {
    const before = (await request("GET", "/api/projects")).json.length;
    const form = await raw(
      "POST",
      "/api/projects",
      { "Content-Type": "application/x-www-form-urlencoded", Origin: "https://evil.example" },
      "name=pwned&projectType=metamodel",
    );
    assert.equal(form.status, 403);
    const json = await raw(
      "POST",
      "/api/projects",
      { "Content-Type": "application/json", Origin: "https://evil.example" },
      JSON.stringify({ name: "pwned", projectType: "metamodel" }),
    );
    assert.equal(json.status, 403);
    const noBody = await raw("POST", "/api/tutorial", { "Sec-Fetch-Site": "cross-site" });
    assert.equal(noBody.status, 403);
    // Without an Origin, a form body is simply not read.
    const plainForm = await raw(
      "POST",
      "/api/projects",
      { "Content-Type": "application/x-www-form-urlencoded" },
      "name=pwned&projectType=metamodel",
    );
    assert.equal(plainForm.status, 400);
    assert.equal((await request("GET", "/api/projects")).json.length, before);
  });

  test("the app's own origin may write", async () => {
    const res = await raw(
      "POST",
      "/api/projects",
      { "Content-Type": "application/json", Origin: baseUrl },
      JSON.stringify({ name: "Same origin", projectType: "metamodel" }),
    );
    assert.equal(res.status, 201);
  });
});

describe("Ecore and XMI import", () => {
  /** Ids are new after an import: they are numbered in order of appearance on both sides. */
  const normalize = (xml: string) => {
    const ids = new Map<string, string>();
    const number = (id: string) => {
      if (!ids.has(id)) ids.set(id, `#${ids.size + 1}`);
      return ids.get(id)!;
    };
    return xml
      .replace(/^\s*<details key="(id|project|relationship|definedIn|correspondences)" value="[^"]*"\/>\n/gm, "")
      .replace(/^\s*<eAnnotations source="urn:symlit:same-as"[\s\S]*?<\/eAnnotations>\n/gm, "")
      .replace(/<!--.*-->\n/g, "")
      .replace(/xmi:id="([^"]+)"/g, (_match, id: string) => `xmi:id="${number(id)}"`)
      .replace(/ (\w+)="([^"]+)"/g, (match, name: string, value: string) =>
        value.split(" ").every((token) => ids.has(token)) ? ` ${name}="${value.split(" ").map(number).join(" ")}"` : match,
      );
  };

  test("an exported metamodel and model import and export again the same", async () => {
    const ecore = metamodelToEcore(ecoreMetamodel, [baseMetamodel]);
    const metamodelImport = await request("POST", "/api/projects/import-ecore", { ecore });
    assert.equal(metamodelImport.status, 201, metamodelImport.text);
    assert.equal(metamodelImport.json.createdProjects, 2);
    const again = await request("POST", `/api/projects/${metamodelImport.json.project.id}/export`, { format: "ecore" });
    assert.equal(again.status, 200, again.text);
    assert.equal(normalize(again.text), normalize(ecore));

    const xmi = modelToXmi(ecoreModel, [ecoreMetamodel, baseMetamodel]);
    const modelImport = await request("POST", "/api/projects/import-ecore", { ecore, xmi, name: "Line from XMI" });
    assert.equal(modelImport.status, 201, modelImport.text);
    assert.equal(modelImport.json.project.name, "Line from XMI");
    assert.equal(modelImport.json.project.projectType, "instance");
    // The workspace has the metamodel the XMI names: the model uses it, no copy is made.
    assert.equal(modelImport.json.createdProjects, 1);
    assert.deepEqual(modelImport.json.project.referencedMetamodels, [metamodelImport.json.project.id]);
    // Without the Ecore file too.
    const xmiOnly = await request("POST", "/api/projects/import-ecore", { xmi });
    assert.equal(xmiOnly.status, 201, xmiOnly.text);
    assert.equal(xmiOnly.json.createdProjects, 1);
    const modelAgain = await request("POST", `/api/projects/${modelImport.json.project.id}/export`, { format: "xmi" });
    assert.equal(modelAgain.status, 200, modelAgain.text);
    assert.equal(normalize(modelAgain.text), normalize(xmi));
  });

  test("a file that is not Ecore is refused, saving nothing", async () => {
    const before = (await request("GET", "/api/projects")).json.length;
    const res = await request("POST", "/api/projects/import-ecore", { ecore: "<html></html>" });
    assert.equal(res.status, 400);
    assert.match(res.json.message, /Not an Ecore model/);
    // An XMI file whose metamodel is not here, without its Ecore file.
    const orphan = await request("POST", "/api/projects/import-ecore", {
      xmi: '<xmi:XMI xmlns:xmi="http://www.omg.org/XMI" xmlns:x="urn:elsewhere"><x:Thing xmi:id="a"/></xmi:XMI>',
    });
    assert.equal(orphan.status, 400);
    assert.match(orphan.json.message, /Choose its Ecore file/);
    assert.equal((await request("GET", "/api/projects")).json.length, before);
  });
});

describe("project import", () => {
  test("a JSON export imports as a new project with the same content", async () => {
    const metamodel = await createProject({ name: "Import types", projectType: "metamodel" });
    const metaView = await createView(metamodel.id);
    await request("POST", `/api/views/${metaView.id}/sync`, sampleFlow(`impmeta${metamodel.id}`));
    const project = await createProject({
      name: "Import me",
      projectType: "instance",
      referencedMetamodels: [metamodel.id],
    });
    const view = await createView(project.id);
    assert.equal((await request("POST", `/api/views/${view.id}/sync`, richFlow(`imp${project.id}`, `impmeta${metamodel.id}-ab`))).status, 200);
    assert.equal((await request("PATCH", `/api/views/${view.id}`, { description: "What the drive is made of", modelRules: [richRule] })).status, 200);
    const pattern = await request("POST", `/api/projects/${project.id}/patterns`, {
      name: "Drive unit",
      nodes: [{ nodeId: "p1", type: "part", position: { x: 0, y: 0 }, data: { label: "Drive {name}", type: "Object", slot: { label: "Drive" } } }],
      edges: [],
    });
    assert.equal(pattern.status, 201, pattern.text);

    const exported = await request("POST", `/api/projects/${project.id}/export`, {
      format: "json",
      includeReferencedMetamodels: true,
      includePatterns: true,
    });
    assert.equal(exported.status, 200, exported.text);

    const imported = await request("POST", "/api/projects/import", exported.json);
    assert.equal(imported.status, 201, imported.text);
    assert.equal(imported.json.createdProjects, 2);
    assert.notEqual(imported.json.project.id, project.id);
    // Imported next to the projects it came from: both are marked, so the two pairs can be told apart.
    assert.equal(imported.json.project.name, "Import me (imported)");
    const names = ((await request("GET", "/api/projects")).json as Array<{ name: string }>).map((p) => p.name);
    assert.ok(names.includes("Import types (imported)"));
    assert.ok(names.includes("Import me") && names.includes("Import types"), "the originals keep their names");
    assert.equal(imported.json.project.referencedMetamodels.length, 1);
    assert.notEqual(imported.json.project.referencedMetamodels[0], metamodel.id);

    // The same content: every element with its values, units, style and nesting, the relationship with
    // its data, the rule, the pattern, and the metamodel that came along. Only ids and dates differ.
    assert.deepEqual(await contentOf(imported.json.project.id), await contentOf(project.id));

    // Imported once more, the copies get a mark of their own.
    const twice = await request("POST", "/api/projects/import", exported.json);
    assert.equal(twice.status, 201, twice.text);
    assert.equal(twice.json.project.name, "Import me (imported 2)");

    // Where the name is free, it is kept.
    const exportedAgain = await request("POST", `/api/projects/${project.id}/export`, {
      format: "json",
      includeReferencedMetamodels: true,
    });
    const again = await request("POST", "/api/projects/import", {
      ...exportedAgain.json,
      project: { ...exportedAgain.json.project, name: "A free name" },
    });
    assert.equal(again.status, 201, again.text);
    assert.equal(again.json.project.name, "A free name");
  });

  test("a workspace backup holds every project once and imports them all as new projects (#84)", async () => {
    const base = await createProject({ name: "Backup base", projectType: "metamodel" });
    const metamodel = await createProject({ name: "Backup types", projectType: "metamodel", referencedMetamodels: [base.id] });
    const metaView = await createView(metamodel.id);
    await request("POST", `/api/views/${metaView.id}/sync`, sampleFlow(`bkmeta${metamodel.id}`));
    // The metamodel's pattern library is part of the workspace too.
    const library = await request("POST", `/api/projects/${metamodel.id}/patterns`, {
      name: "Backup kit",
      nodes: [{ nodeId: "k1", type: "part", position: { x: 0, y: 0 }, data: { label: "Kit part", type: "Object" } }],
      edges: [],
    });
    assert.equal(library.status, 201, library.text);
    // Two models on one metamodel: it is in the backup once.
    const models = [];
    for (const name of ["Backup me", "Backup me too"]) {
      const project = await createProject({ name, projectType: "instance", referencedMetamodels: [metamodel.id] });
      const view = await createView(project.id);
      assert.equal((await request("POST", `/api/views/${view.id}/sync`, richFlow(`bk${project.id}`, `bkmeta${metamodel.id}-ab`))).status, 200);
      assert.equal((await request("PATCH", `/api/views/${view.id}`, { description: "What the drive is made of", modelRules: [richRule] })).status, 200);
      const own = await request("POST", `/api/projects/${project.id}/patterns`, {
        name: `Pattern of ${name}`,
        nodes: [{ nodeId: "p1", type: "part", position: { x: 0, y: 0 }, data: { label: "Pattern part", type: "Object" } }],
        edges: [],
      });
      assert.equal(own.status, 201, own.text);
      models.push({ project, view });
    }

    const backup = await request("GET", "/api/workspace/backup");
    assert.equal(backup.status, 200, backup.text);
    assert.equal(backup.json.export.kind, "workspace");
    const ids = (backup.json.projects as Array<{ project: { id: number } }>).map((entry) => entry.project.id);
    assert.equal(new Set(ids).size, ids.length, "each project once");
    for (const id of [base.id, metamodel.id, ...models.map((model) => model.project.id)]) assert.ok(ids.includes(id), `project ${id}`);
    const all = (await request("GET", "/api/projects")).json as Array<{ id: number }>;
    assert.equal(ids.length, all.length, "every project of the workspace");

    const imported = await request("POST", "/api/projects/import", backup.json);
    assert.equal(imported.status, 201, imported.text);
    assert.equal(imported.json.createdProjects, ids.length);
    const after = (await request("GET", "/api/projects")).json as Array<{ id: number; name: string; referencedMetamodels: number[] }>;
    const named = (name: string) => after.find((project) => project.name === name)!;
    const copyTypes = named("Backup types (imported)");
    const copyBase = named("Backup base (imported)");
    assert.deepEqual(copyTypes.referencedMetamodels, [copyBase.id]);
    for (const { project } of models) {
      const copy = named(`${(after.find((candidate) => candidate.id === project.id) as { name: string }).name} (imported)`);
      assert.deepEqual(copy.referencedMetamodels, [copyTypes.id]);
      // Restored with the same content, its metamodels and their pattern library included.
      assert.deepEqual(await contentOf(copy.id), await contentOf(project.id));
    }

    // A backup that is not one says so, and saves nothing.
    const count = after.length;
    const broken = await request("POST", "/api/projects/import", { export: { version: 1, kind: "workspace" }, projects: [] });
    assert.equal(broken.status, 400);
    assert.match(broken.json.message, /Not a valid workspace backup/);
    assert.equal((await request("GET", "/api/projects")).json.length, count);
  });

  test("rejects files that are not project files, saving nothing", async () => {
    const before = (await request("GET", "/api/projects")).json.length;
    for (const body of [{}, { hello: "world" }, [1, 2, 3]]) {
      const res = await request("POST", "/api/projects/import", body);
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.match(res.json.message, /Not a valid project file/);
    }
    assert.equal((await request("GET", "/api/projects")).json.length, before);
  });
  test("an imported copy keeps naming the same relationships and types: ids follow the copy", async () => {
    const metamodel = await createProject({ name: "Ids types", projectType: "metamodel" });
    const typesView = await createView(metamodel.id, "Types");
    const node = (suffix: string) => `ids${metamodel.id}-${suffix}`;
    await request("POST", `/api/views/${typesView.id}/sync`, {
      nodes: [
        { id: node("drone"), type: "partdef", position: { x: 0, y: 0 }, data: { label: "Drone", type: "Object" } },
        { id: node("battery"), type: "partdef", position: { x: 300, y: 0 }, data: { label: "Battery", type: "Object" } },
      ],
      edges: [
        {
          id: node("has"),
          source: node("drone"),
          target: node("battery"),
          edgeType: "association",
          sourceHandle: null,
          targetHandle: null,
          data: { label: "has", edgeType: "association" },
        },
      ],
    });
    const typeId = (suffix: string) => `mm:${metamodel.id}:${node(suffix)}`;
    const relationId = node("has");
    const model = await createProject({ name: "Ids model", projectType: "instance", referencedMetamodels: [metamodel.id] });
    const view = await createView(model.id, "Fleet");
    const element = (id: string, type: string, attributes: unknown[] = []) => ({
      id: `ids${model.id}-${id}`,
      type: "part",
      position: { x: 0, y: 0 },
      data: { label: id, type, typeId: typeId(type.toLowerCase()), attributes },
    });
    const batteries = { id: "batteries", name: "batteries", type: "related", formula: `count(of "rel:${relationId}")`, value: "" };
    await request("POST", `/api/views/${view.id}/sync`, {
      nodes: [element("D1", "Drone", [batteries]), element("B1", "Battery")],
      edges: [
        {
          id: `ids${model.id}-h1`,
          source: `ids${model.id}-D1`,
          target: `ids${model.id}-B1`,
          edgeType: "association",
          sourceHandle: null,
          targetHandle: null,
          data: { label: "has", edgeType: "association", relationId },
        },
      ],
    });
    const rule = {
      id: "rule-battery",
      name: "Every drone has a battery",
      enabled: true,
      targetType: typeId("drone"),
      expression: `none of "rel:${relationId}" where type = "type:${typeId("battery")}"`,
      outcome: { kind: "issue", severity: "warning" },
    };
    assert.equal((await request("PATCH", `/api/views/${view.id}`, { modelRules: [rule] })).status, 200);

    const exported = await request("POST", `/api/projects/${model.id}/export`, { format: "json", includeReferencedMetamodels: true });
    const imported = await request("POST", "/api/projects/import", exported.json);
    assert.equal(imported.status, 201, imported.text);
    const newMetamodel = imported.json.project.referencedMetamodels[0] as number;
    const newTypes = (
      await request("GET", `/api/views/${((await request("GET", `/api/projects/${newMetamodel}/views`)).json as Array<{ id: number }>)[0].id}/flow`)
    ).json as { nodes: Array<{ id: string; data: { label: string } }>; edges: Array<{ id: string }> };
    const newRelationId = newTypes.edges[0].id;
    assert.notEqual(newRelationId, relationId);
    const newTypeId = (label: string) => `mm:${newMetamodel}:${newTypes.nodes.find((type) => type.data.label === label)!.id}`;

    const copy = (await request("GET", `/api/views/${imported.json.firstViewId}/flow`)).json as {
      nodes: Array<{ data: { label: string; attributes?: Array<{ formula?: string }> } }>;
      edges: Array<{ data: { relationId?: string } }>;
    };
    assert.equal(copy.edges[0].data.relationId, newRelationId);
    assert.equal(copy.nodes.find((item) => item.data.label === "D1")!.data.attributes![0].formula, `count(of "rel:${newRelationId}")`);
    const copiedRule = ((await request("GET", `/api/projects/${imported.json.project.id}/views`)).json as Array<{ modelRules: Array<typeof rule> }>)[0]
      .modelRules[0];
    assert.equal(copiedRule.targetType, newTypeId("Drone"));
    assert.equal(copiedRule.expression, `none of "rel:${newRelationId}" where type = "type:${newTypeId("Battery")}"`);
  });
});

describe("saving over changes made elsewhere", () => {
  test("a save based on an outdated revision is refused; overwriting is explicit", async () => {
    const project = await createProject({ name: "Conflicts" });
    const view = await createView(project.id);
    const flow = sampleFlow(`rev${project.id}`);
    const first = await request("POST", `/api/views/${view.id}/sync`, flow);
    assert.equal(first.status, 200, first.text);
    const loaded = await request("GET", `/api/views/${view.id}/flow`);
    assert.equal(loaded.json.revision, first.json.revision);

    // Saving what was loaded, twice: each save hands out the next revision.
    const second = await request("POST", `/api/views/${view.id}/sync`, {
      ...flow,
      baseRevision: loaded.json.revision,
    });
    assert.equal(second.status, 200, second.text);
    assert.equal(second.json.revision, loaded.json.revision, "unchanged content keeps its revision");

    // "Another tab" renames an element.
    const renamed = structuredClone(flow);
    renamed.nodes[0].data.label = "Renamed elsewhere";
    const other = await request("POST", `/api/views/${view.id}/sync`, {
      ...renamed,
      baseRevision: loaded.json.revision,
    });
    assert.equal(other.status, 200, other.text);
    assert.notEqual(other.json.revision, loaded.json.revision);

    const stale = await request("POST", `/api/views/${view.id}/sync`, {
      ...flow,
      baseRevision: loaded.json.revision,
    });
    assert.equal(stale.status, 409, stale.text);
    const stored = await request("GET", `/api/views/${view.id}/flow`);
    assert.ok(stored.json.nodes.some((node: any) => node.data.label === "Renamed elsewhere"));

    const overwrite = await request("POST", `/api/views/${view.id}/sync`, flow);
    assert.equal(overwrite.status, 200, "a save without a revision overwrites");
  });

  test("an element edited in another diagram makes this diagram's save conflict", async () => {
    const project = await createProject({ name: "Shared element" });
    const viewA = await createView(project.id);
    const viewB = await createView(project.id);
    const flow = sampleFlow(`shared${project.id}`);
    await request("POST", `/api/views/${viewA.id}/sync`, flow);
    await request("POST", `/api/views/${viewB.id}/sync`, { nodes: [flow.nodes[0]], edges: [] });
    const loadedB = await request("GET", `/api/views/${viewB.id}/flow`);

    const renamed = structuredClone(flow);
    renamed.nodes[0].data.label = "Renamed in A";
    assert.equal((await request("POST", `/api/views/${viewA.id}/sync`, renamed)).status, 200);

    const staleB = await request("POST", `/api/views/${viewB.id}/sync`, {
      nodes: [{ ...flow.nodes[0], position: { x: 500, y: 500 } }],
      edges: [],
      baseRevision: loadedB.json.revision,
    });
    assert.equal(staleB.status, 409, "saving B would have reverted the rename");
  });
});

describe("last edited", () => {
  test("saving a diagram moves its project to the top of the list", async () => {
    const older = await createProject({ name: "Edited later" });
    const newer = await createProject({ name: "Created later" });
    const ids = async () =>
      ((await request("GET", "/api/projects")).json as Array<{ id: number }>)
        .map((project) => project.id)
        .filter((id) => id === older.id || id === newer.id);
    assert.deepEqual(await ids(), [newer.id, older.id]);

    const before = (await request("GET", `/api/projects/${older.id}`)).json.updatedAt;
    await new Promise((resolve) => setTimeout(resolve, 5));
    const view = await createView(older.id);
    await request("POST", `/api/views/${view.id}/sync`, sampleFlow(`edited${older.id}`));
    const after = (await request("GET", `/api/projects/${older.id}`)).json.updatedAt;
    assert.ok(new Date(after) > new Date(before));
    assert.deepEqual(await ids(), [older.id, newer.id]);
  });
});

describe("relationship ids", () => {
  test("an id used in another diagram is refused with a clear message, not a database error", async () => {
    const project = await createProject({ name: "Shared relationship id" });
    const viewA = await createView(project.id);
    const viewB = await createView(project.id);
    const flow = sampleFlow(`relid${project.id}`);
    assert.equal((await request("POST", `/api/views/${viewA.id}/sync`, flow)).status, 200);

    const res = await request("POST", `/api/views/${viewB.id}/sync`, flow);
    assert.equal(res.status, 400, res.text);
    assert.match(res.json.message, /same id as one in another diagram/);
    assert.doesNotMatch(res.text, /constraint|edges_pkey/);
    // Saving the diagram that owns the id still works.
    assert.equal((await request("POST", `/api/views/${viewA.id}/sync`, flow)).status, 200);
  });

  test("diagrams are listed in the order they were created", async () => {
    const project = await createProject({ name: "Diagram order" });
    const first = await createView(project.id, "First");
    const second = await createView(project.id, "Second");
    await request("PATCH", `/api/views/${first.id}`, { name: "First, renamed" });
    const listed = (await request("GET", `/api/projects/${project.id}/views`)).json as Array<{ id: number }>;
    assert.deepEqual(listed.map((view) => view.id), [first.id, second.id]);
  });
});

describe("modeling timeline", () => {
  const timelineOf = async (projectId: number) => {
    const res = await request("GET", `/api/projects/${projectId}/timeline`);
    assert.equal(res.status, 200, res.text);
    return res.json as {
      steps: Array<{ id: number; kind: string; title: string; viewId: number | null; sessionId: number; domainId: number | null }>;
      totalSteps: number;
      sessions: Array<{ id: number; name: string; endedAt: string | null; parentId: number | null }>;
      sessionGroups: Array<{ id: number; name: string; kind: string }>;
      domains: Array<{ id: number; name: string; color: string | null; endedAt: string | null }>;
      currentDomainId: number | null;
    };
  };

  /** A project with one diagram that was saved twice: two elements and a relationship, then a third element. */
  async function modelled(name: string) {
    const project = await createProject({ name });
    const view = await createView(project.id, "Concept");
    const flow = sampleFlow(`tl${project.id}`);
    assert.equal((await request("POST", `/api/views/${view.id}/sync`, flow)).status, 200);
    const more = {
      nodes: [...flow.nodes, { id: `tl${project.id}-c`, type: "part", position: { x: 400, y: 0 }, data: { label: "Rotor", type: "Object" } }],
      edges: flow.edges,
    };
    assert.equal((await request("POST", `/api/views/${view.id}/sync`, more)).status, 200);
    return { project, view, flow, more };
  }

  test("a project starts with an empty timeline", async () => {
    const project = await createProject({ name: "No history yet" });
    assert.deepEqual(await timelineOf(project.id), { steps: [], totalSteps: 0, sessions: [], sessionGroups: [], domains: [], currentDomainId: null });
  });

  test("creating a diagram and saving it show up as steps of one session", async () => {
    const { project, view } = await modelled("Timeline steps");
    const timeline = await timelineOf(project.id);
    assert.deepEqual(
      timeline.steps.map((step) => [step.kind, step.title]),
      [
        ["diagram-created", 'Created the diagram "Concept"'],
        ["element-added", 'Added "Frame"'],
        ["element-added", 'Added "Motor"'],
        ["relationship-added", 'Connected "Frame" → "Motor"'],
        ["element-added", 'Added "Rotor"'],
      ],
    );
    assert.equal(timeline.totalSteps, 5);
    assert.ok(timeline.steps.every((step) => step.viewId === view.id));
    assert.deepEqual(timeline.sessions.map((session) => session.name), ["Session 1"]);
    assert.ok(timeline.steps.every((step) => step.sessionId === timeline.sessions[0].id && step.domainId === null));
    // The operations stay on the server: the list is what the timeline draws.
    assert.ok(timeline.steps.every((step) => !("ops" in step)));
  });

  test("a refused save adds no step", async () => {
    const { project, view, flow } = await modelled("Timeline refused saves");
    const before = await timelineOf(project.id);
    const conflict = await request("POST", `/api/views/${view.id}/sync`, { ...flow, baseRevision: "0000000000000000" });
    assert.equal(conflict.status, 409, conflict.text);
    const invalid = await request("POST", `/api/views/${view.id}/sync`, {
      nodes: flow.nodes,
      edges: [{ ...flow.edges[0], target: "not-in-the-diagram" }],
    });
    assert.equal(invalid.status, 400, invalid.text);
    assert.deepEqual(await timelineOf(project.id), before);
  });

  test("a diagram can be looked at as it was after each step", async () => {
    const { project, view, flow, more } = await modelled("Timeline look back");
    const { steps } = await timelineOf(project.id);
    const at = (step: number) => request("GET", `/api/projects/${project.id}/timeline/steps/${step}/views/${view.id}/flow`);

    const start = await at(0);
    assert.equal(start.status, 200, start.text);
    assert.deepEqual(start.json, { exists: false, nodes: [], edges: [] });

    const empty = await at(steps[0].id);
    assert.deepEqual(empty.json, { exists: true, nodes: [], edges: [] });

    const oneElement = await at(steps[1].id);
    assert.deepEqual(oneElement.json.nodes.map((node: any) => node.id), [flow.nodes[0].id]);
    assert.deepEqual(oneElement.json.edges, []);

    const firstSave = await at(steps[3].id);
    assert.deepEqual(firstSave.json.nodes.map((node: any) => node.id).sort(), flow.nodes.map((node) => node.id).sort());
    assert.deepEqual(firstSave.json.edges.map((edge: any) => [edge.id, edge.source, edge.target]), [[flow.edges[0].id, flow.nodes[0].id, flow.nodes[1].id]]);
    assert.deepEqual(firstSave.json.nodes.find((node: any) => node.id === flow.nodes[1].id).position, flow.nodes[1].position);

    const latest = await at(steps[4].id);
    const stored = await request("GET", `/api/views/${view.id}/flow`);
    assert.deepEqual(
      latest.json.nodes.map((node: any) => [node.id, node.data, node.position]).sort(),
      stored.json.nodes.map((node: any) => [node.id, node.data, node.position]).sort(),
    );
    assert.equal(latest.json.nodes.length, more.nodes.length);
  });

  test("restoring undoes the later steps as a new step, and that step can be undone", async () => {
    const { project, view, flow, more } = await modelled("Timeline restore");
    const before = await timelineOf(project.id);
    const revisionBefore = (await request("GET", `/api/views/${view.id}/flow`)).json.revision;

    const restore = await request("POST", `/api/projects/${project.id}/timeline/steps/${before.steps[2].id}/restore`);
    assert.equal(restore.status, 200, restore.text);
    assert.equal(restore.json.undoneSteps, 2);
    assert.equal(restore.json.step.kind, "restore");
    assert.equal(restore.json.step.title, 'Restored the state after: Added "Motor"');

    const restored = await request("GET", `/api/views/${view.id}/flow`);
    assert.deepEqual(restored.json.nodes.map((node: any) => node.id).sort(), flow.nodes.map((node) => node.id).sort());
    assert.deepEqual(restored.json.edges, []);
    assert.notEqual(restored.json.revision, revisionBefore, "the diagram's revision moves on, so an open editor notices");

    const after = await timelineOf(project.id);
    assert.equal(after.steps.length, before.steps.length + 1);
    assert.deepEqual(after.steps.slice(0, -1), before.steps);

    const undo = await request("POST", `/api/projects/${project.id}/timeline/steps/${before.steps.at(-1)!.id}/restore`);
    assert.equal(undo.status, 200, undo.text);
    assert.equal(undo.json.undoneSteps, 1);
    const again = await request("GET", `/api/views/${view.id}/flow`);
    assert.deepEqual(again.json.nodes.map((node: any) => node.id).sort(), more.nodes.map((node) => node.id).sort());
    assert.equal(again.json.edges.length, 1);
    assert.equal(again.json.revision, revisionBefore, "exactly the diagram it was");
  });

  test("a deleted diagram is brought back by restoring to before its deletion", async () => {
    const { project, view, more } = await modelled("Timeline deleted diagram");
    const before = await timelineOf(project.id);
    assert.equal((await request("DELETE", `/api/views/${view.id}`)).status, 204);
    assert.equal((await request("GET", `/api/views/${view.id}`)).status, 404);
    assert.equal((await timelineOf(project.id)).steps.at(-1)!.title, 'Deleted the diagram "Concept"');

    const restore = await request("POST", `/api/projects/${project.id}/timeline/steps/${before.steps.at(-1)!.id}/restore`);
    assert.equal(restore.status, 200, restore.text);
    const back = await request("GET", `/api/views/${view.id}`);
    assert.equal(back.status, 200);
    assert.equal(back.json.name, "Concept");
    const flow = await request("GET", `/api/views/${view.id}/flow`);
    assert.equal(flow.json.nodes.length, more.nodes.length);
    assert.equal(flow.json.edges.length, 1);
    assert.deepEqual((await request("GET", `/api/projects/${project.id}/views`)).json.map((entry: any) => entry.id), [view.id]);
  });

  test("restoring to before the first step leaves an empty project", async () => {
    const { project, view } = await modelled("Timeline back to the start");
    const restore = await request("POST", `/api/projects/${project.id}/timeline/steps/0/restore`);
    assert.equal(restore.status, 200, restore.text);
    assert.equal(restore.json.step.title, "Restored the state before the first step");
    assert.deepEqual((await request("GET", `/api/projects/${project.id}/views`)).json, []);
    assert.equal((await request("GET", `/api/views/${view.id}/flow`)).status, 404);
    assert.deepEqual((await request("GET", `/api/projects/${project.id}/graph`)).json, { elements: [], relationships: [], linkedSpaces: [] });
  });

  test("restoring where there is nothing to restore is a conflict, not an error", async () => {
    const { project } = await modelled("Timeline nothing to restore");
    const before = await timelineOf(project.id);
    const latest = await request("POST", `/api/projects/${project.id}/timeline/steps/${before.steps.at(-1)!.id}/restore`);
    assert.equal(latest.status, 409, latest.text);
    assert.match(latest.json.message, /nothing to restore/);
    const empty = await createProject({ name: "Timeline without steps" });
    assert.equal((await request("POST", `/api/projects/${empty.id}/timeline/steps/0/restore`)).status, 409);
    assert.deepEqual(await timelineOf(project.id), before);
  });

  test("steps that do not exist, belong to another project or are no ids answer 404", async () => {
    const { project, view } = await modelled("Timeline unknown steps");
    const other = await modelled("Timeline other project");
    const foreignStep = (await timelineOf(other.project.id)).steps[1].id;
    const before = await timelineOf(project.id);

    for (const step of [foreignStep, 987654321, "abc", "-1", "1.5", "01", "99999999999999", "0x10", "%20"]) {
      const flow = await request("GET", `/api/projects/${project.id}/timeline/steps/${step}/views/${view.id}/flow`);
      assert.equal(flow.status, 404, `flow at step ${step}: ${flow.text}`);
      const restore = await request("POST", `/api/projects/${project.id}/timeline/steps/${step}/restore`);
      assert.equal(restore.status, 404, `restore to step ${step}: ${restore.text}`);
    }
    for (const viewId of ["abc", "0", "-3", "99999999999999"]) {
      const flow = await request("GET", `/api/projects/${project.id}/timeline/steps/${before.steps[0].id}/views/${viewId}/flow`);
      assert.equal(flow.status, 404, `view ${viewId}`);
    }
    // A diagram of another project is simply not part of this one, at any step.
    const foreignView = await request("GET", `/api/projects/${project.id}/timeline/steps/${before.steps.at(-1)!.id}/views/${other.view.id}/flow`);
    assert.deepEqual(foreignView.json, { exists: false, nodes: [], edges: [] });

    assert.deepEqual(await timelineOf(project.id), before);
    assert.equal((await request("GET", "/api/config")).status, 200, "the server keeps running");
  });

  test("the timeline of a project that does not exist, or of someone else's, is not served", async () => {
    for (const projectId of [987654321, "abc", 0]) {
      assert.equal((await request("GET", `/api/projects/${projectId}/timeline`)).status, 404, String(projectId));
      assert.equal((await request("POST", `/api/projects/${projectId}/timeline/steps/0/restore`)).status, 404);
      assert.equal((await request("POST", `/api/projects/${projectId}/timeline/domains`, { name: "Mechanical" })).status, 404);
      assert.equal((await request("POST", `/api/projects/${projectId}/timeline/sessions`, {})).status, 404);
    }

    const stranger = await storage.getOrCreateUser("timeline-stranger");
    const foreign = await storage.createProject({ userId: stranger.id, name: "Their history", projectType: "instance" });
    const foreignView = await storage.createView({ projectId: foreign.id, name: "Hidden" });
    await storage.syncFlow(foreignView.id, sampleFlow(`foreign-tl${foreign.id}`).nodes, []);
    const base = `/api/projects/${foreign.id}/timeline`;
    assert.equal((await request("GET", base)).status, 403);
    assert.equal((await request("GET", `${base}/steps/0/views/${foreignView.id}/flow`)).status, 403);
    assert.equal((await request("POST", `${base}/steps/0/restore`)).status, 403);
    assert.equal((await request("POST", `${base}/sessions`, {})).status, 403);
    assert.equal((await request("POST", `${base}/domains`, { name: "Mine now" })).status, 403);
    assert.equal((await request("PATCH", `${base}/groups/1`, { name: "Mine now" })).status, 403);
    assert.equal((await request("POST", `${base}/groups/1/end`)).status, 403);
    assert.equal((await request("DELETE", `${base}/groups/1`)).status, 403);
    assert.equal((await storage.getFlow(foreignView.id)).nodes.length, 2, "their diagram is untouched");
  });

  test("sessions are started, named, renamed and ended", async () => {
    const { project, view, more } = await modelled("Timeline sessions");
    const base = `/api/projects/${project.id}/timeline`;

    const started = await request("POST", `${base}/sessions`, { name: "  Review with the customer " });
    assert.equal(started.status, 201, started.text);
    assert.equal(started.json.kind, "session");
    assert.equal(started.json.name, "Review with the customer");
    assert.equal(started.json.endedAt, null);

    const moved = { nodes: more.nodes.map((node) => ({ ...node, position: { x: node.position.x + 10, y: 5 } })), edges: more.edges };
    assert.equal((await request("POST", `/api/views/${view.id}/sync`, moved)).status, 200);
    let timeline = await timelineOf(project.id);
    assert.equal(timeline.steps.at(-1)!.sessionId, started.json.id);
    assert.equal(timeline.steps.at(-1)!.title, "Arranged 3 elements");
    assert.deepEqual(timeline.sessions.map((session) => [session.name, session.endedAt === null]), [["Session 1", false], ["Review with the customer", true]]);

    const renamed = await request("PATCH", `${base}/groups/${started.json.id}`, { name: "Customer review" });
    assert.equal(renamed.status, 200, renamed.text);
    assert.equal(renamed.json.name, "Customer review");

    const ended = await request("POST", `${base}/groups/${started.json.id}/end`);
    assert.equal(ended.status, 200, ended.text);
    assert.notEqual(ended.json.endedAt, null);
    assert.equal((await request("POST", `${base}/groups/${started.json.id}/end`)).status, 409);

    const unnamed = await request("POST", `${base}/sessions`);
    assert.equal(unnamed.status, 201, unnamed.text);
    assert.equal(unnamed.json.name, "Session 3");
    timeline = await timelineOf(project.id);
    assert.deepEqual(timeline.sessions.map((session) => session.name), ["Session 1", "Customer review", "Session 3"]);
  });

  test("domain phases follow each other, can start at an earlier step, and can be changed and removed", async () => {
    const { project, view, more } = await modelled("Timeline domains");
    const base = `/api/projects/${project.id}/timeline`;
    const first = await timelineOf(project.id);

    // The work so far was the concept: the phase starts at the first step.
    const conceptual = await request("POST", `${base}/domains`, { name: "Conceptual", fromStepId: first.steps[0].id });
    assert.equal(conceptual.status, 201, conceptual.text);
    assert.equal(conceptual.json.kind, "domain");
    assert.equal(conceptual.json.color, "#6366f1");

    const mechanical = await request("POST", `${base}/domains`, { name: "Mechanical", color: "#0EA5E9" });
    assert.equal(mechanical.status, 201, mechanical.text);
    assert.equal(mechanical.json.color, "#0ea5e9");
    const withJaw = {
      nodes: [...more.nodes, { id: `jaw${project.id}`, type: "part", position: { x: 600, y: 0 }, data: { label: "Jaw", type: "Object" } }],
      edges: more.edges,
    };
    assert.equal((await request("POST", `/api/views/${view.id}/sync`, withJaw)).status, 200);

    let timeline = await timelineOf(project.id);
    assert.deepEqual(
      timeline.steps.map((step) => step.domainId),
      [...first.steps.map(() => conceptual.json.id), mechanical.json.id],
    );
    assert.deepEqual(timeline.domains.map((domain) => [domain.name, domain.endedAt === null]), [["Conceptual", false], ["Mechanical", true]]);
    assert.equal(timeline.currentDomainId, mechanical.json.id);

    const recoloured = await request("PATCH", `${base}/groups/${mechanical.json.id}`, { name: "Mechanical design", color: "#112233" });
    assert.equal(recoloured.status, 200, recoloured.text);
    assert.deepEqual([recoloured.json.name, recoloured.json.color], ["Mechanical design", "#112233"]);

    assert.equal((await request("POST", `${base}/groups/${mechanical.json.id}/end`)).status, 200);
    assert.equal((await timelineOf(project.id)).currentDomainId, null);

    assert.equal((await request("DELETE", `${base}/groups/${conceptual.json.id}`)).status, 204);
    timeline = await timelineOf(project.id);
    assert.deepEqual(timeline.domains.map((domain) => domain.name), ["Mechanical design"]);
    assert.deepEqual(timeline.steps.map((step) => step.domainId), [...first.steps.map(() => null), mechanical.json.id]);
    assert.equal(timeline.steps.length, first.steps.length + 1, "the steps stay");
  });

  test("group requests that cannot be met are answered with 400, 404 or 409 and change nothing", async () => {
    const { project } = await modelled("Timeline bad group requests");
    const other = await modelled("Timeline groups elsewhere");
    const base = `/api/projects/${project.id}/timeline`;
    const domain = (await request("POST", `${base}/domains`, { name: "Conceptual" })).json;
    const otherDomain = (await request("POST", `/api/projects/${other.project.id}/timeline/domains`, { name: "Theirs" })).json;
    const otherStep = (await timelineOf(other.project.id)).steps[0].id;
    const before = await timelineOf(project.id);
    const session = before.sessions[0];

    const badDomains: Array<[unknown, number]> = [
      [undefined, 400],
      [{}, 400],
      [{ name: "" }, 400],
      [{ name: "   " }, 400],
      [{ name: 42 }, 400],
      [{ name: "x".repeat(81) }, 400],
      [{ name: "Mechanical", color: "blue" }, 400],
      [{ name: "Mechanical", color: "#12345" }, 400],
      [{ name: "Mechanical", fromStepId: "first" }, 400],
      [{ name: "Mechanical", fromStepId: 0 }, 400],
      [{ name: "Mechanical", fromStepId: -4 }, 400],
      [{ name: "Mechanical", kind: "session" }, 400],
      [{ name: "Mechanical", fromStepId: otherStep }, 404],
      [{ name: "Mechanical", fromStepId: 987654321 }, 404],
    ];
    for (const [body, status] of badDomains) {
      const res = await request("POST", `${base}/domains`, body);
      assert.equal(res.status, status, `${JSON.stringify(body)} -> ${res.text}`);
      assert.equal(typeof res.json.message, "string");
    }
    for (const body of [{ name: "" }, { name: 7 }, { name: "x".repeat(81) }, { name: "ok", startedAt: "2020-01-01" }]) {
      assert.equal((await request("POST", `${base}/sessions`, body)).status, 400, JSON.stringify(body));
    }

    const badUpdates: Array<[number | string, unknown, number]> = [
      [domain.id, {}, 400],
      [domain.id, { name: "" }, 400],
      [domain.id, { color: "nope" }, 400],
      [domain.id, { name: "ok", id: 5 }, 400],
      [session.id, { color: "#112233" }, 400],
      [otherDomain.id, { name: "Taken over" }, 404],
      [987654321, { name: "Nobody" }, 404],
      ["abc", { name: "Nobody" }, 404],
      [0, { name: "Nobody" }, 404],
    ];
    for (const [groupId, body, status] of badUpdates) {
      const res = await request("PATCH", `${base}/groups/${groupId}`, body);
      assert.equal(res.status, status, `${groupId} ${JSON.stringify(body)} -> ${res.text}`);
    }

    assert.equal((await request("DELETE", `${base}/groups/${session.id}`)).status, 400, "a session cannot be removed");
    assert.equal((await request("DELETE", `${base}/groups/${otherDomain.id}`)).status, 404);
    assert.equal((await request("DELETE", `${base}/groups/987654321`)).status, 404);
    assert.equal((await request("DELETE", `${base}/groups/abc`)).status, 404);
    assert.equal((await request("POST", `${base}/groups/${otherDomain.id}/end`)).status, 404);
    assert.equal((await request("POST", `${base}/groups/987654321/end`)).status, 404);

    assert.deepEqual(await timelineOf(project.id), before);
    assert.deepEqual((await timelineOf(other.project.id)).domains.map((entry) => entry.name), ["Theirs"]);
  });

  test("sessions are grouped under a name, regrouped and ungrouped", async () => {
    const { project } = await modelled("Timeline session groups");
    const base = `/api/projects/${project.id}/timeline`;
    const review = (await request("POST", `${base}/sessions`, { name: "Review" })).json;
    const first = (await timelineOf(project.id)).sessions[0];

    const created = await request("POST", `${base}/session-groups`, { name: "  Workshop week ", sessionIds: [first.id, review.id] });
    assert.equal(created.status, 201, created.text);
    assert.equal(created.json.kind, "session-group");
    assert.equal(created.json.name, "Workshop week");
    let timeline = await timelineOf(project.id);
    assert.deepEqual(timeline.sessionGroups.map((group) => group.name), ["Workshop week"]);
    assert.deepEqual(timeline.sessions.map((session) => session.parentId), [created.json.id, created.json.id]);

    const out = await request("PATCH", `${base}/groups/${review.id}`, { sessionGroupId: null });
    assert.equal(out.status, 200, out.text);
    assert.equal(out.json.parentId, null);
    const back = await request("PATCH", `${base}/groups/${review.id}`, { sessionGroupId: created.json.id });
    assert.equal(back.json.parentId, created.json.id);
    assert.equal((await request("PATCH", `${base}/groups/${created.json.id}`, { name: "Workshop" })).json.name, "Workshop");

    assert.equal((await request("DELETE", `${base}/groups/${created.json.id}`)).status, 204);
    timeline = await timelineOf(project.id);
    assert.deepEqual(timeline.sessionGroups, []);
    assert.deepEqual(timeline.sessions.map((session) => [session.name, session.parentId]), [["Session 1", null], ["Review", null]]);
    assert.equal(timeline.steps.length, 5, "sessions and steps stay");
  });

  test("steps are moved to another session, or to a new one made for them", async () => {
    const { project, view } = await modelled("Timeline moving steps");
    const base = `/api/projects/${project.id}/timeline`;
    const review = (await request("POST", `${base}/sessions`, { name: "Review" })).json;
    const before = await timelineOf(project.id);
    const flowBefore = (await request("GET", `/api/views/${view.id}/flow`)).json;

    const moved = await request("POST", `${base}/move-steps`, { stepIds: [before.steps[3].id, before.steps[4].id], sessionId: review.id });
    assert.equal(moved.status, 200, moved.text);
    assert.equal(moved.json.moved, 2);
    assert.equal(moved.json.session.id, review.id);
    let timeline = await timelineOf(project.id);
    assert.deepEqual(timeline.steps.map((step) => step.id), before.steps.map((step) => step.id));
    assert.deepEqual(
      timeline.steps.map((step) => step.sessionId),
      [before.sessions[0].id, before.sessions[0].id, before.sessions[0].id, review.id, review.id],
    );

    const split = await request("POST", `${base}/move-steps`, { stepIds: [before.steps[1].id], newSessionName: "Kick-off" });
    assert.equal(split.status, 200, split.text);
    assert.equal(split.json.session.name, "Kick-off");
    assert.notEqual(split.json.session.endedAt, null);
    timeline = await timelineOf(project.id);
    assert.deepEqual(timeline.sessions.map((session) => session.name), ["Session 1", "Review", "Kick-off"]);
    assert.equal(timeline.steps[1].sessionId, split.json.session.id);

    // The model and what the timeline shows of it are untouched.
    assert.deepEqual((await request("GET", `/api/views/${view.id}/flow`)).json, flowBefore);
    const then = await request("GET", `${base}/steps/${before.steps[1].id}/views/${view.id}/flow`);
    assert.equal(then.json.nodes.length, 1);
  });

  test("grouping and moving requests that cannot be met answer 400 or 404 and change nothing", async () => {
    const { project } = await modelled("Timeline bad grouping requests");
    const other = await modelled("Timeline grouping elsewhere");
    const base = `/api/projects/${project.id}/timeline`;
    const domain = (await request("POST", `${base}/domains`, { name: "Conceptual" })).json;
    const theirs = await timelineOf(other.project.id);
    const theirGroup = (await request("POST", `/api/projects/${other.project.id}/timeline/session-groups`, { name: "Theirs", sessionIds: [theirs.sessions[0].id] })).json;
    const before = await timelineOf(project.id);
    const session = before.sessions[0];
    const step = before.steps[1].id;

    const badGroups: Array<[unknown, number]> = [
      [undefined, 400],
      [{}, 400],
      [{ name: "W" }, 400],
      [{ sessionIds: [session.id] }, 400],
      [{ name: "", sessionIds: [session.id] }, 400],
      [{ name: "W", sessionIds: [] }, 400],
      [{ name: "W", sessionIds: [session.id, session.id] }, 400],
      [{ name: "W", sessionIds: [String(session.id)] }, 400],
      [{ name: "W", sessionIds: session.id }, 400],
      [{ name: "W", sessionIds: [session.id], kind: "domain" }, 400],
      [{ name: "W", sessionIds: [theirs.sessions[0].id] }, 404],
      [{ name: "W", sessionIds: [session.id, 987654321] }, 404],
      [{ name: "W", sessionIds: [domain.id] }, 404],
    ];
    for (const [body, status] of badGroups) {
      const res = await request("POST", `${base}/session-groups`, body);
      assert.equal(res.status, status, `${JSON.stringify(body)} -> ${res.text}`);
      assert.equal(typeof res.json.message, "string");
    }

    const badMoves: Array<[unknown, number]> = [
      [undefined, 400],
      [{}, 400],
      [{ stepIds: [step] }, 400],
      [{ stepIds: [step], sessionId: session.id, newSessionName: "Both" }, 400],
      [{ stepIds: [], sessionId: session.id }, 400],
      [{ stepIds: [step, step], sessionId: session.id }, 400],
      [{ stepIds: "all", sessionId: session.id }, 400],
      [{ stepIds: [step], sessionId: "first" }, 400],
      [{ stepIds: [step], newSessionName: "" }, 400],
      [{ stepIds: [step], sessionId: session.id, title: "Renamed" }, 400],
      [{ stepIds: [theirs.steps[0].id], sessionId: session.id }, 404],
      [{ stepIds: [step, 987654321], sessionId: session.id }, 404],
      [{ stepIds: [step], sessionId: theirs.sessions[0].id }, 404],
      [{ stepIds: [step], sessionId: domain.id }, 404],
      [{ stepIds: [step], sessionId: 987654321 }, 404],
      [{ stepIds: [theirs.steps[0].id], newSessionName: "Taken" }, 404],
    ];
    for (const [body, status] of badMoves) {
      const res = await request("POST", `${base}/move-steps`, body);
      assert.equal(res.status, status, `${JSON.stringify(body)} -> ${res.text}`);
    }

    assert.equal((await request("PATCH", `${base}/groups/${session.id}`, { sessionGroupId: theirGroup.id })).status, 404);
    assert.equal((await request("PATCH", `${base}/groups/${session.id}`, { sessionGroupId: domain.id })).status, 404);
    assert.equal((await request("PATCH", `${base}/groups/${session.id}`, { sessionGroupId: 0 })).status, 400);
    assert.equal((await request("PATCH", `${base}/groups/${domain.id}`, { sessionGroupId: null })).status, 400);
    assert.equal((await request("POST", `${base}/groups/${theirGroup.id}/end`)).status, 404);

    assert.deepEqual(await timelineOf(project.id), before);
    assert.deepEqual((await timelineOf(other.project.id)).steps, theirs.steps);

    // Someone else's project: not even the existence of its sessions is confirmed.
    const stranger = await storage.getOrCreateUser("timeline-group-stranger");
    const foreign = await storage.createProject({ userId: stranger.id, name: "Their sessions", projectType: "instance" });
    assert.equal((await request("POST", `/api/projects/${foreign.id}/timeline/session-groups`, { name: "W", sessionIds: [1] })).status, 403);
    assert.equal((await request("POST", `/api/projects/${foreign.id}/timeline/move-steps`, { stepIds: [1], sessionId: 1 })).status, 403);
    assert.equal((await request("GET", `${base}/move-steps`)).status, 405);
    assert.equal((await request("DELETE", `${base}/session-groups`)).status, 405);
  });

  test("a session group can be dissolved but not ended", async () => {
    const { project } = await modelled("Timeline session group end");
    const base = `/api/projects/${project.id}/timeline`;
    const session = (await timelineOf(project.id)).sessions[0];
    const group = (await request("POST", `${base}/session-groups`, { name: "G", sessionIds: [session.id] })).json;
    const ended = await request("POST", `${base}/groups/${group.id}/end`);
    assert.equal(ended.status, 400, ended.text);
    assert.equal((await request("PATCH", `${base}/groups/${group.id}`, { color: "#112233" })).status, 400);
    assert.equal((await request("DELETE", `${base}/groups/${group.id}`)).status, 204);
    assert.equal((await request("DELETE", `${base}/groups/${group.id}`)).status, 404);
  });

  test("methods the timeline does not have answer 405 with the ones it has", async () => {
    const { project } = await modelled("Timeline methods");
    const base = `/api/projects/${project.id}/timeline`;
    const put = await request("PUT", base, {});
    assert.equal(put.status, 405);
    assert.equal(put.headers.get("allow"), "GET");
    assert.equal((await request("DELETE", base)).status, 405);
    assert.equal((await request("GET", `${base}/sessions`)).status, 405);
    assert.equal((await request("GET", `${base}/steps/0/restore`)).status, 405);
    const groups = await request("PUT", `${base}/groups/1`, {});
    assert.equal(groups.status, 405);
    assert.deepEqual((groups.headers.get("allow") ?? "").split(", ").sort(), ["DELETE", "PATCH"]);
    assert.equal((await request("GET", `${base}/nothing-here`)).status, 404);
  });

  test("requests from other websites cannot restore or regroup", async () => {
    const { project } = await modelled("Timeline cross-site");
    const before = await timelineOf(project.id);
    const base = `${baseUrl}/api/projects/${project.id}/timeline`;
    const headers = { "Content-Type": "application/json", Origin: "https://evil.example" };
    assert.equal((await fetch(`${base}/steps/0/restore`, { method: "POST", headers })).status, 403);
    assert.equal((await fetch(`${base}/domains`, { method: "POST", headers, body: JSON.stringify({ name: "Pwned" }) })).status, 403);
    assert.deepEqual(await timelineOf(project.id), before);
  });

  test("deleting a project takes its timeline with it", async () => {
    const { project } = await modelled("Timeline of a deleted project");
    assert.equal((await request("DELETE", `/api/projects/${project.id}`)).status, 204);
    assert.equal((await request("GET", `/api/projects/${project.id}/timeline`)).status, 404);
  });

  test("a copy of a project and an imported project start their own timeline", async () => {
    const { project } = await modelled("Timeline original");
    const copy = await request("POST", `/api/projects/${project.id}/duplicate`, { name: "Timeline copy" });
    assert.equal(copy.status, 201, copy.text);
    assert.deepEqual((await timelineOf(copy.json.project.id)).steps, []);
    assert.equal((await timelineOf(project.id)).steps.length, 5, "the original keeps its own");
  });
});

describe("Same as between metamodels", () => {
  test("both concepts list the other, with the attribute pairs seen from their side", async () => {
    const lineage = await createProject({ name: "Lineage B", projectType: "metamodel" });
    const lineageView = await createView(lineage.id, "B types");
    const resource = {
      id: `res-${lineage.id}`,
      type: "partdef",
      position: { x: 0, y: 0 },
      data: { label: "Resource", attributes: [{ id: "b-power", name: "Power" }, { id: "b-weight", name: "weight" }] },
    };
    assert.equal((await request("POST", `/api/views/${lineageView.id}/sync`, { nodes: [resource], edges: [] })).status, 200);

    const other = await createProject({ name: "Lineage A", projectType: "metamodel", referencedMetamodels: [lineage.id] });
    const otherView = await createView(other.id, "Mapping");
    const machine = {
      id: `mach-${other.id}`,
      type: "partdef",
      position: { x: 300, y: 0 },
      data: { label: "Machine", attributes: [{ id: "a-power", name: "power" }, { id: "a-mass", name: "mass" }] },
    };
    // B's Resource is placed in A's diagram as a reference, and A says Machine is the same as it.
    const insert = await request("POST", `/api/views/${otherView.id}/nodes/${resource.id}/insert`, { position: { x: 0, y: 0 } });
    assert.ok(insert.status >= 200 && insert.status < 300, insert.text);
    const placed = (await request("GET", `/api/views/${otherView.id}/flow`)).json;
    const sync = await request("POST", `/api/views/${otherView.id}/sync`, {
      nodes: [
        ...placed.nodes.map((node: any) => ({ id: node.id, type: node.type, position: node.position, data: node.data })),
        machine,
      ],
      edges: [
        {
          id: `same-${other.id}`,
          source: machine.id,
          target: resource.id,
          edgeType: "equivalence",
          data: {
            edgeType: "equivalence",
            correspondences: [
              { sourceAttributeId: "a-power", targetAttributeId: "b-power", match: "same" },
              { sourceAttributeId: "a-mass", targetAttributeId: "b-weight", match: "similar", note: "kg vs. t" },
            ],
          },
        },
      ],
    });
    assert.equal(sync.status, 200, sync.text);

    const fromResource = await request("GET", `/api/nodes/${resource.id}/equivalents`);
    assert.equal(fromResource.status, 200, fromResource.text);
    assert.equal(fromResource.json.length, 1);
    assert.equal(fromResource.json[0].counterpart.label, "Machine");
    assert.equal(fromResource.json[0].counterpart.projectName, "Lineage A");
    assert.equal(fromResource.json[0].viewName, "Mapping");
    assert.deepEqual(fromResource.json[0].correspondences, [
      { ownAttributeId: "b-power", otherAttributeId: "a-power", match: "same" },
      { ownAttributeId: "b-weight", otherAttributeId: "a-mass", match: "similar", note: "kg vs. t" },
    ]);

    const fromMachine = await request("GET", `/api/nodes/${machine.id}/equivalents`);
    assert.equal(fromMachine.json[0].counterpart.label, "Resource");
    assert.equal(fromMachine.json[0].counterpart.projectName, "Lineage B");
    assert.deepEqual(fromMachine.json[0].counterpart.attributes, [
      { id: "b-power", name: "Power" },
      { id: "b-weight", name: "weight" },
    ]);
    assert.equal(fromMachine.json[0].correspondences[1].ownAttributeId, "a-mass");

    // Malformed pairs are refused on save.
    const bad = await request("POST", `/api/views/${otherView.id}/sync`, {
      nodes: [machine],
      edges: [{ id: "bad", source: machine.id, target: machine.id, edgeType: "equivalence", data: { correspondences: [{ match: "maybe" }] } }],
    });
    assert.equal(bad.status, 400, bad.text);
  });

  test("a concept's relationships come from every metamodel, and a Same as pairs them", async () => {
    const b = await createProject({ name: "Skills B", projectType: "metamodel" });
    const bView = await createView(b.id, "B types");
    const type = (id: string, label: string, x = 0) => ({ id: `${id}-${b.id}`, type: "partdef", position: { x, y: 0 }, data: { label } });
    const [resource, equipment, asset] = [type("res", "Resource"), type("equip", "Equipment", 300), type("asset", "Asset", 600)];
    const relation = (id: string, source: string, target: string, label: string, edgeType = "association") => ({
      id: `${id}-${b.id}`,
      source,
      target,
      edgeType,
      data: { edgeType, label },
    });
    const bSync = await request("POST", `/api/views/${bView.id}/sync`, {
      nodes: [resource, equipment, asset],
      edges: [
        relation("b-uses", resource.id, equipment.id, "uses"),
        relation("b-gen", resource.id, asset.id, "", "generalization"),
        relation("b-owned", equipment.id, asset.id, "belongs to"),
      ],
    });
    assert.equal(bSync.status, 200, bSync.text);

    const a = await createProject({ name: "PPR A", projectType: "metamodel", referencedMetamodels: [b.id] });
    const aView = await createView(a.id, "Mapping");
    const machine = { id: `mach2-${a.id}`, type: "partdef", position: { x: 0, y: 300 }, data: { label: "Machine" } };
    const tool = { id: `tool-${a.id}`, type: "partdef", position: { x: 300, y: 300 }, data: { label: "Tool" } };
    for (const node of [resource, equipment]) {
      const insert = await request("POST", `/api/views/${aView.id}/nodes/${node.id}/insert`, { position: node.position });
      assert.ok(insert.status < 300, insert.text);
    }
    const placed = (await request("GET", `/api/views/${aView.id}/flow`)).json;
    const pair = { sourceRelationId: `a-uses-${b.id}`, targetRelationId: `b-uses-${b.id}`, match: "same" };
    const aSync = await request("POST", `/api/views/${aView.id}/sync`, {
      nodes: [...placed.nodes.map((node: any) => ({ id: node.id, type: node.type, position: node.position, data: node.data })), machine, tool],
      edges: [
        relation("a-uses", machine.id, tool.id, "uses"),
        { ...relation("same-m", machine.id, resource.id, "", "equivalence"), data: { edgeType: "equivalence", relationCorrespondences: [pair] } },
        relation("same-t", tool.id, equipment.id, "", "equivalence"),
      ],
    });
    assert.equal(aSync.status, 200, aSync.text);

    // Asked from A's side, Resource's relationships are those B defines: its own, the inherited incoming one.
    const ofResource = await request("GET", `/api/nodes/${resource.id}/relationships`);
    assert.equal(ofResource.status, 200, ofResource.text);
    assert.deepEqual(
      ofResource.json.relationships.map((item: any) => [item.name, item.direction, item.otherLabel, item.inheritedFrom ?? null]).sort(),
      [
        ["belongs to", "incoming", "Equipment", "Asset"],
        ["uses", "outgoing", "Equipment", null],
      ],
    );
    assert.equal(ofResource.json.relationships[0].viewId, bView.id);
    assert.equal(ofResource.json.sameAs.filter(([x, y]: string[]) => [machine.id, tool.id].includes(x) && [resource.id, equipment.id].includes(y)).length, 2);

    // Resource, in the metamodel that holds no Same as, sees the pair from its side.
    const fromResource = (await request("GET", `/api/nodes/${resource.id}/equivalents`)).json;
    assert.deepEqual(fromResource[0].relationCorrespondences, [
      { ownRelationId: pair.targetRelationId, otherRelationId: pair.sourceRelationId, match: "same" },
    ]);

    // A copy of A gets new relationship ids, and its pair names the copy's "uses", still paired with B's.
    const copy = await request("POST", `/api/projects/${a.id}/duplicate`, {});
    assert.equal(copy.status, 201, copy.text);
    const copyViews = (await request("GET", `/api/projects/${copy.json.project?.id ?? copy.json.id}/views`)).json;
    const copyFlow = (await request("GET", `/api/views/${copyViews[0].id}/flow`)).json;
    const copiedUses = copyFlow.edges.find((edge: any) => edge.data?.label === "uses");
    const copiedSame = copyFlow.edges.find((edge: any) => edge.data?.relationCorrespondences);
    assert.notEqual(copiedUses.id, pair.sourceRelationId);
    assert.deepEqual(copiedSame.data.relationCorrespondences, [{ ...pair, sourceRelationId: copiedUses.id }]);
  });

  test("a Same as drawn in another user's metamodel is not shown", async () => {
    const mine = await createProject({ name: "Mine", projectType: "metamodel" });
    const view = await createView(mine.id);
    const concept = { id: `mine-${mine.id}`, type: "partdef", position: { x: 0, y: 0 }, data: { label: "Product" } };
    await request("POST", `/api/views/${view.id}/sync`, { nodes: [concept], edges: [] });

    const stranger = await storage.getOrCreateUser("someone-else");
    const foreign = await storage.createProject({ userId: stranger.id, name: "Theirs", projectType: "metamodel" });
    const foreignView = await storage.createView({ projectId: foreign.id, name: "Hidden" });
    await storage.syncFlow(
      foreignView.id,
      [{ id: `theirs-${foreign.id}`, type: "partdef", position: { x: 0, y: 0 }, data: { label: "Item" } }] as any,
      [],
    );
    const { db } = await import("./db");
    const { edges: edgeTable } = await import("@shared/schema");
    await db.insert(edgeTable).values({
      id: `foreign-same-${foreign.id}`,
      viewId: foreignView.id,
      source: `theirs-${foreign.id}`,
      target: concept.id,
      edgeType: "equivalence",
      data: { edgeType: "equivalence" },
    });

    assert.deepEqual((await request("GET", `/api/nodes/${concept.id}/equivalents`)).json, []);
  });
});

describe("export defaults", () => {
  test("a model's default JSON export brings its metamodels and can be imported", async () => {
    const metamodel = await createProject({ name: "Default export types", projectType: "metamodel" });
    const model = await createProject({
      name: "Default export model",
      projectType: "instance",
      referencedMetamodels: [metamodel.id],
    });
    const exported = await request("POST", `/api/projects/${model.id}/export`, { format: "json" });
    assert.equal(exported.status, 200, exported.text);
    assert.equal(exported.json.referencedMetamodels.length, 1);
    const imported = await request("POST", "/api/projects/import", exported.json);
    assert.equal(imported.status, 201, imported.text);
    assert.equal(imported.json.createdProjects, 2);
  });
});

describe("validating through the API (#51, #52)", () => {
  const mass = (value: string) => ({ id: "attr-mass", name: "mass", type: "number", value, unit: "t" });

  test("validate runs the metamodels' and the model's own rules, for subtypes too", async () => {
    const metamodel = await createProject({ name: "Offshore types", projectType: "metamodel" });
    const metaView = await createView(metamodel.id);
    const platform = `platform-${metamodel.id}`;
    const substation = `substation-${metamodel.id}`;
    const types = await request("POST", `/api/views/${metaView.id}/sync`, {
      nodes: [
        { id: platform, type: "partdef", position: { x: 0, y: 0 }, data: { label: "Offshore platform", attributes: [mass(""), { id: "attr-colour", name: "colour", type: "string", value: "" }] } },
        { id: substation, type: "partdef", position: { x: 0, y: 200 }, data: { label: "Offshore substation", attributes: [] } },
      ],
      edges: [{ id: `spec-${metamodel.id}`, source: substation, target: platform, edgeType: "generalization", data: {} }],
    });
    assert.equal(types.status, 200, types.text);
    const metaRules = await request("PATCH", `/api/views/${metaView.id}`, {
      modelRules: [
        {
          id: "heavy-lift",
          name: "Heavy lift",
          enabled: true,
          targetType: `node:${platform}`,
          expression: "[mass] > 5000",
          outcome: { kind: "issue", severity: "warning", message: "needs a heavy-lift vessel" },
        },
        {
          // A project file may name the type by name: its subtypes count too (#131).
          id: "heavy-lift-by-name",
          name: "Heavy lift by name",
          enabled: true,
          targetType: "Offshore platform",
          expression: "[mass] > 5000",
          outcome: { kind: "issue", severity: "warning", message: "needs a heavy-lift vessel" },
        },
      ],
    });
    assert.equal(metaRules.status, 200, metaRules.text);

    const model = await createProject({ name: "Hornsea", projectType: "instance", referencedMetamodels: [metamodel.id] });
    const view = await createView(model.id);
    const element = (id: string, label: string, typeId: string, attributes: unknown[]) => ({
      id: `${id}-${model.id}`,
      type: "part",
      position: { x: 0, y: 0 },
      data: { label, typeId: `mm:${metamodel.id}:${typeId}`, attributes },
    });
    const saved = await request("POST", `/api/views/${view.id}/sync`, {
      nodes: [
        element("p", "Topside A", platform, [mass("4000")]),
        element("s", "Hornsea substation", substation, [mass("9000")]),
        element("bare", "Imported platform", platform, []),
      ],
      edges: [],
    });
    assert.equal(saved.status, 200, saved.text);
    const ownRules = await request("PATCH", `/api/views/${view.id}`, {
      modelRules: [
        {
          id: "light",
          name: "Light",
          enabled: true,
          targetType: "all",
          expression: "[mass] < 5000",
          outcome: { kind: "issue", severity: "warning", message: "is light" },
        },
      ],
    });
    assert.equal(ownRules.status, 200, ownRules.text);

    const { issues } = (await request("POST", `/api/views/${view.id}/validate`)).json as {
      issues: Array<{ id: string; message: string }>;
    };
    const messages = issues.map((issue) => `${issue.id.replace(`-${model.id}`, "")}: ${issue.message}`).sort();
    assert.deepEqual(messages, [
      // Its colour is missing too, but nothing reads it.
      'bare: Node "Imported platform" lacks the attribute "mass" of its type "Offshore platform": a formula or rule reads it, and leaves this element out. Add it in the element\'s attributes.',
      "p: Instance rule · Light: Topside A: is light",
      "s: Meta rule · Heavy lift by name: Hornsea substation: needs a heavy-lift vessel",
      "s: Meta rule · Heavy lift: Hornsea substation: needs a heavy-lift vessel",
    ]);
  });

  test("Validate reports a formula that cannot be read, for a model and a metamodel (#162)", async () => {
    const formula = 'sum([grist mass] of incoming "includes step" of "has batch") / 100';
    const steps = (prefix: string) =>
      ["Mash-in", "Lautering", "Boil"].map((label, index) => ({
        id: `${prefix}${index}`,
        type: "part",
        position: { x: 0, y: index * 100 },
        data: {
          label,
          attributes: [
            { id: "kind", name: "kind", type: "string", value: "" },
            { id: "volume", name: "volume", type: "related", formula, value: "" },
            { id: "ok", name: "ok", type: "derived", formula: "[kind] + 1", value: "" },
          ],
        },
      }));
    const model = await createProject({ name: "Brewery", projectType: "instance" });
    const view = await createView(model.id);
    const saved = await request("POST", `/api/views/${view.id}/sync`, { nodes: steps(`s${model.id}-`), edges: [] });
    assert.equal(saved.status, 200, saved.text);
    const { issues } = (await request("POST", `/api/views/${view.id}/validate`)).json as {
      issues: Array<{ id: string; message: string; relatedNodeIds?: string[] }>;
    };
    const invalid = issues.filter((issue) => issue.message.includes("invalid formula"));
    assert.equal(invalid.length, 1, JSON.stringify(issues));
    assert.equal(invalid[0].id, `s${model.id}-0`);
    assert.deepEqual(invalid[0].relatedNodeIds, [0, 1, 2].map((index) => `s${model.id}-${index}`));
    assert.match(invalid[0].message, /^"volume" of 3 elements \(Mash-in, Lautering, Boil\) has an invalid formula and stays empty/);
    assert.ok(invalid[0].message.endsWith(`Formula: ${formula}`));

    // In a metamodel, the type's formula is reported though it has no rules.
    const metamodel = await createProject({ name: "Brewery types", projectType: "metamodel" });
    const typesView = await createView(metamodel.id);
    const [type] = steps(`t${metamodel.id}-`);
    assert.equal((await request("POST", `/api/views/${typesView.id}/sync`, { nodes: [type], edges: [] })).status, 200);
    const meta = (await request("POST", `/api/views/${typesView.id}/validate`)).json as { issues: Array<{ message: string }> };
    assert.equal(meta.issues.length, 1, JSON.stringify(meta.issues));
    assert.match(meta.issues[0].message, /^"volume" of Mash-in has an invalid formula/);
  });

  test("a whole model is validated at once, each issue once (#132)", async () => {
    const model = await createProject({ name: "Two diagrams", projectType: "instance" });
    const first = await createView(model.id, "First");
    const second = await createView(model.id, "Second");
    const untyped = { id: `untyped-${model.id}`, type: "part", position: { x: 0, y: 0 }, data: { label: "Loose" } };
    assert.equal((await request("POST", `/api/views/${first.id}/sync`, { nodes: [untyped], edges: [] })).status, 200);
    const insert = await request("POST", `/api/views/${second.id}/nodes/${untyped.id}/insert`, { position: { x: 0, y: 0 } });
    assert.ok(insert.status < 300, insert.text);
    // Each diagram reports it; the model once.
    for (const view of [first, second]) {
      const { issues } = (await request("POST", `/api/views/${view.id}/validate`)).json as { issues: Array<{ message: string }> };
      assert.equal(issues.filter((issue) => /no type selected/.test(issue.message)).length, 1);
    }
    const whole = await request("POST", `/api/projects/${model.id}/validate`);
    assert.equal(whole.status, 200, whole.text);
    const { issues } = whole.json as { issues: Array<{ id: string; message: string }> };
    assert.deepEqual(issues.map((issue) => [issue.id, issue.message]), [[untyped.id, 'Node "Loose" has no type selected.']]);
    assert.equal((await request("POST", "/api/projects/999999/validate")).status, 404);
  });

  test("validate reports a loop of formulas, and the graph carries calculated values", async () => {
    const model = await createProject({ name: "Rework loop", projectType: "instance" });
    const view = await createView(model.id);
    const step = (id: string, formula: string) => ({
      id: `${id}-${model.id}`,
      type: "part",
      position: { x: 0, y: 0 },
      data: {
        label: id,
        typeId: "__default_action__",
        attributes: [{ id: "total", name: "total", type: "related", formula, value: "" }],
      },
    });
    const next = (from: string, to: string) => ({
      id: `${from}-${to}-${model.id}`,
      source: `${from}-${model.id}`,
      target: `${to}-${model.id}`,
      edgeType: "association",
      data: { label: "next" },
    });
    const loop = 'sum([total] of "next") + 1';
    const saved = await request("POST", `/api/views/${view.id}/sync`, {
      nodes: [step("Treat", loop), step("Review", loop), step("Count", 'count(of "next")')],
      edges: [next("Treat", "Review"), next("Review", "Treat"), next("Count", "Treat")],
    });
    assert.equal(saved.status, 200, saved.text);

    const { issues } = (await request("POST", `/api/views/${view.id}/validate`)).json as {
      issues: Array<{ id: string; message: string }>;
    };
    // The loop is reported once, naming both its values (#132).
    const loops = issues.filter((issue) => /Circular formula/.test(issue.message));
    assert.equal(loops.length, 1, JSON.stringify(issues));
    assert.match(loops[0].message, /^2 values cannot be calculated\. Circular formula:/);
    assert.deepEqual([...(loops[0] as { relatedNodeIds?: string[] }).relatedNodeIds!].sort(), [`Review-${model.id}`, `Treat-${model.id}`]);

    const graph = (await request("GET", `/api/projects/${model.id}/graph`)).json as {
      elements: Array<{ id: string; attributes: Array<{ id: string; value: string }> }>;
    };
    const total = (id: string) => graph.elements.find((element) => element.id === `${id}-${model.id}`)!.attributes[0].value;
    assert.equal(total("Count"), "1");
    assert.equal(total("Treat"), "");
  });
});

describe("Magic layout", () => {
  const diagram = (prefix: string) => ({
    nodes: ["System", "Frame", "Motor", "Battery"].map((label, index) => ({
      id: `${prefix}-${label}`,
      type: "part",
      // All on one spot: the layout has to pull them apart.
      position: { x: 300 + index, y: 200 },
      data: { label, type: "Object" },
    })),
    edges: [
      ["System", "Frame"],
      ["System", "Motor"],
      ["Motor", "Battery"],
      ["System", "Battery"],
    ].map(([source, target]) => ({
      id: `${prefix}-${source}-${target}`,
      source: `${prefix}-${source}`,
      target: `${prefix}-${target}`,
      edgeType: "association",
      sourceHandle: "top",
      targetHandle: "top",
      data: { label: "has", pathType: "straight" },
    })),
  });

  test("POST /api/views/:id/layout places the elements, routes the relationships and saves", async () => {
    const project = await createProject();
    const view = await createView(project.id);
    const flow = diagram("ml1");
    assert.equal((await request("POST", `/api/views/${view.id}/sync`, flow)).status, 200);

    const res = await request("POST", `/api/views/${view.id}/layout`);
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.saved, true);
    assert.equal(res.json.nodes.length, 4);
    assert.equal(res.json.edges.length, 4);
    assert.ok(["DOWN", "RIGHT"].includes(res.json.direction));

    const stored = (await request("GET", `/api/views/${view.id}/flow`)).json;
    assert.equal(stored.revision, res.json.revision);
    // The picture stays where it was: its top-left corner is the old one.
    assert.equal(Math.min(...stored.nodes.map((node: any) => node.position.x)), 300);
    assert.equal(Math.min(...stored.nodes.map((node: any) => node.position.y)), 200);
    const spots = new Set(stored.nodes.map((node: any) => `${node.position.x}/${node.position.y}`));
    assert.equal(spots.size, 4);
    for (const edge of stored.edges) {
      const points = edge.data.route.points as Array<{ x: number; y: number }>;
      assert.ok(points.length >= 2);
      for (let i = 1; i < points.length; i += 1) {
        assert.ok(points[i].x === points[i - 1].x || points[i].y === points[i - 1].y, JSON.stringify(points));
      }
      assert.equal(edge.data.sourceAnchor.side, edge.sourceHandle);
      assert.equal(edge.data.targetAnchor.side, edge.targetHandle);
      assert.equal(edge.data.pathType, "smoothstep");
      assert.equal(edge.data.label, "has");
      assert.ok(edge.data.route.label);
    }
    // In a hierarchy drawn downwards, a part hangs below its whole.
    const down = await request("POST", `/api/views/${view.id}/layout`, { direction: "DOWN" });
    assert.equal(down.json.direction, "DOWN");
    const y = (label: string) => down.json.nodes.find((node: any) => node.id === `ml1-${label}`).position.y;
    assert.ok(y("System") < y("Motor") && y("Motor") < y("Battery"));
  });

  test("a preview lays out the diagram it is given and saves nothing", async () => {
    const project = await createProject();
    const view = await createView(project.id);
    const flow = diagram("ml2");
    assert.equal((await request("POST", `/api/views/${view.id}/sync`, flow)).status, 200);
    const before = (await request("GET", `/api/views/${view.id}/flow`)).json;

    const res = await request("POST", `/api/views/${view.id}/layout`, {
      preview: {
        nodes: [
          { id: "p-a", width: 400, height: 150, position: { x: 0, y: 0 }, data: { label: "A" } },
          { id: "p-b", width: 184, height: 119, position: { x: 0, y: 0 }, data: { label: "B" } },
        ],
        edges: [{ id: "p-ab", source: "p-a", target: "p-b", data: { label: "feeds" } }],
      },
      direction: "RIGHT",
    });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.saved, false);
    const a = res.json.nodes.find((node: any) => node.id === "p-a").position;
    const b = res.json.nodes.find((node: any) => node.id === "p-b").position;
    // The sizes sent are used: B starts right of A's 400 wide box.
    assert.ok(b.x >= a.x + 400);
    assert.equal(res.json.edges[0].sourceHandle, "right");
    assert.equal(res.json.edges[0].targetHandle, "left");

    const after = (await request("GET", `/api/views/${view.id}/flow`)).json;
    assert.equal(after.revision, before.revision);
  });

  test("a model's flow runs left to right: Behaviors are found through the metamodel", async () => {
    const metamodel = await createProject({ name: "Journey types", projectType: "metamodel" });
    const typesView = await createView(metamodel.id, "Types");
    const types = {
      nodes: [
        { id: `jt${metamodel.id}-step`, type: "actiondef", position: { x: 0, y: 0 }, data: { label: "Journey step", type: "Behavior" } },
        { id: `jt${metamodel.id}-thing`, type: "partdef", position: { x: 300, y: 0 }, data: { label: "Thing", type: "Object" } },
      ],
      edges: [],
    };
    assert.equal((await request("POST", `/api/views/${typesView.id}/sync`, types)).status, 200);
    const model = await createProject({ name: "Journey", projectType: "instance" });
    await request("PATCH", `/api/projects/${model.id}`, { referencedMetamodels: [metamodel.id] });
    const view = await createView(model.id, "Journey");
    const element = (id: string, type: "step" | "thing") => ({
      id: `jm${model.id}-${id}`,
      type: "part",
      position: { x: 0, y: 0 },
      data: { label: id, type: type === "step" ? "Journey step" : "Thing", typeId: `mm:${metamodel.id}:jt${metamodel.id}-${type}` },
    });
    const link = (source: string, target: string) => ({
      id: `jm${model.id}-${source}-${target}`,
      source: `jm${model.id}-${source}`,
      target: `jm${model.id}-${target}`,
      edgeType: "association",
      data: { label: "carries" },
    });
    const journey = {
      nodes: [element("RideA", "step"), element("Passenger", "thing"), element("RideB", "step")],
      edges: [link("RideA", "Passenger"), link("Passenger", "RideB")],
    };
    assert.equal((await request("POST", `/api/views/${view.id}/sync`, journey)).status, 200);
    const res = await request("POST", `/api/views/${view.id}/layout`);
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.direction, "RIGHT");
    const x = (id: string) => res.json.nodes.find((node: any) => node.id === `jm${model.id}-${id}`).position.x;
    assert.ok(x("RideA") < x("Passenger") && x("Passenger") < x("RideB"));
  });

  test("unknown diagrams, unknown options and outdated revisions are refused", async () => {
    assert.equal((await request("POST", "/api/views/999999/layout")).status, 404);
    const project = await createProject();
    const view = await createView(project.id);
    assert.equal((await request("POST", `/api/views/${view.id}/sync`, diagram("ml3"))).status, 200);
    assert.equal((await request("POST", `/api/views/${view.id}/layout`, { direction: "UP" })).status, 400);
    assert.equal((await request("POST", `/api/views/${view.id}/layout`, { sideways: true })).status, 400);
    assert.equal((await request("POST", `/api/views/${view.id}/layout`, { baseRevision: "outdated" })).status, 409);
    // An empty diagram is laid out to nothing.
    const empty = await createView(project.id, "Empty");
    const res = await request("POST", `/api/views/${empty.id}/layout`);
    assert.equal(res.status, 200, res.text);
    assert.deepEqual(res.json.nodes, []);
  });
});

describe("a type's changed formula reaches its elements (#280)", () => {
  test("elements with the type's previous formula and unit take the new ones and are recalculated; own formulas stay", async () => {
    const metamodel = await createProject({ name: "Plant types", projectType: "metamodel" });
    const typesView = await createView(metamodel.id, "Types");
    const typeNodeId = `pt${metamodel.id}-hour`;
    const OLD = "[volume] / [capacity] * 100";
    const NEW = "round([volume] / [capacity] * 100, 0)";
    const typeAttributes = (formula: string, unit: string) => [
      { id: `pt${metamodel.id}-volume`, name: "volume", type: "number", value: "", unit: "m³" },
      { id: `pt${metamodel.id}-capacity`, name: "capacity", type: "number", value: "", unit: "m³" },
      { id: `pt${metamodel.id}-fill`, name: "fill", type: "derived", formula, value: "", unit },
    ];
    const typesFlow = (formula: string, unit: string) => ({
      nodes: [
        {
          id: typeNodeId,
          type: "partdef",
          position: { x: 0, y: 0 },
          data: { label: "Operating hour", type: "Object", attributes: typeAttributes(formula, unit) },
        },
      ],
      edges: [],
    });
    assert.equal((await request("POST", `/api/views/${typesView.id}/sync`, typesFlow(OLD, "%"))).status, 200);

    const model = await createProject({ name: "Operating day", projectType: "instance" });
    await request("PATCH", `/api/projects/${model.id}`, { referencedMetamodels: [metamodel.id] });
    const view = await createView(model.id, "Day");
    const typeId = `mm:${metamodel.id}:${typeNodeId}`;
    const hour = (id: string, volume: string, formula: string) => ({
      id: `od${model.id}-${id}`,
      type: "part",
      position: { x: 0, y: 0 },
      data: {
        label: id,
        type: "Operating hour",
        typeId,
        attributes: typeAttributes(formula, "%").map((attribute) => ({
          ...attribute,
          value: attribute.name === "volume" ? volume : attribute.name === "capacity" ? "3" : attribute.value,
          inheritedFrom: { nodeId: typeId, attrId: attribute.id },
        })),
      },
    });
    const saved = await request("POST", `/api/views/${view.id}/sync`, {
      nodes: [hour("01:00", "1", OLD), hour("02:00", "2", OLD), hour("own", "2", "[volume] * 10")],
      edges: [],
    });
    assert.equal(saved.status, 200, saved.text);

    const changed = await request("POST", `/api/views/${typesView.id}/sync`, typesFlow(NEW, "percent"));
    assert.equal(changed.status, 200, changed.text);
    assert.equal(changed.json.followedTypeChanges, 3, "every element took the new unit; two also the formula");

    const fillOf = async (id: string) => {
      const flow = (await request("GET", `/api/views/${view.id}/flow`)).json;
      const node = flow.nodes.find((candidate: { id: string }) => candidate.id === `od${model.id}-${id}`);
      return node.data.attributes.find((attribute: { name: string }) => attribute.name === "fill");
    };
    assert.deepEqual(
      [await fillOf("01:00"), await fillOf("02:00")].map(({ formula, unit, value }) => ({ formula, unit, value })),
      [
        { formula: NEW, unit: "percent", value: "33" },
        { formula: NEW, unit: "percent", value: "67" },
      ],
    );
    const own = await fillOf("own");
    assert.equal(own.formula, "[volume] * 10", "changed on purpose: kept");
    assert.equal(own.value, "20");

    // Saving the types again without a change touches nothing.
    const again = await request("POST", `/api/views/${typesView.id}/sync`, typesFlow(NEW, "percent"));
    assert.equal(again.json.followedTypeChanges, 0);
  });
});
