import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import { createApp } from "./app";
import type { AppConfig } from "./config";
import type { DatabaseHandle } from "./db";
import { asFirstCopy, originOf } from "@shared/pattern-updates";
import { createTestDatabase } from "./testing/test-db";

/*
 * Patterns: the requirements in docs/decisions/patterns.md, one test (or a
 * few) per requirement. Ids in test names (C1, L2, ...) refer to that list.
 */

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
const uid = (prefix: string) => `${prefix}-${++counter}`;

async function createProject(name: string, projectType: "instance" | "metamodel" = "instance") {
  return (await ok("POST", "/api/projects", { name, projectType })) as { id: number };
}

async function createView(projectId: number, name = "Context") {
  return (await ok("POST", `/api/projects/${projectId}/views`, { name })) as { id: number };
}

/** A metamodel with one type; returns the type id as instance models use it. */
async function createMetamodel(name: string, typeLabel: string, references: number[] = []) {
  const metamodel = await createProject(name, "metamodel");
  if (references.length) {
    await ok("PATCH", `/api/projects/${metamodel.id}`, { referencedMetamodels: references });
  }
  const view = await createView(metamodel.id, "Types");
  const typeNodeId = uid("type");
  await ok("POST", `/api/views/${view.id}/sync`, {
    nodes: [{ id: typeNodeId, type: "partdef", position: { x: 0, y: 0 }, data: { label: typeLabel } }],
    edges: [],
  });
  return { ...metamodel, typeId: `mm:${metamodel.id}:${typeNodeId}` };
}

const element = (id: string, x: number, y: number, data: Record<string, unknown> = {}) => ({
  nodeId: id,
  type: "part",
  position: { x, y },
  data: { label: id, type: "Object", ...data },
});

async function savePattern(projectId: number, body: Record<string, unknown>) {
  return request("POST", `/api/projects/${projectId}/patterns`, { name: "Pattern", edges: [], ...body });
}

async function patternsOf(projectId: number) {
  return (await ok("GET", `/api/projects/${projectId}/patterns`)) as Json[];
}

async function instantiate(viewId: number, patternId: number, position = { x: 0, y: 0 }) {
  return request("POST", `/api/views/${viewId}/patterns/${patternId}/instantiate`, { position });
}

/** A pair of connected elements, as the editor sends them. */
function pair(a = uid("a"), b = uid("b")) {
  return {
    nodes: [element(a, -100, 0), element(b, 100, 0)],
    edges: [
      {
        source: a,
        target: b,
        edgeType: "composition",
        sourceHandle: "right",
        targetHandle: "left",
        data: { label: "contains" },
      },
    ],
  };
}

describe("capturing a pattern", () => {
  test("C1: a single element can be saved as a pattern, an empty selection cannot", async () => {
    const project = await createProject("C1");
    assert.equal((await savePattern(project.id, { nodes: [element(uid("x"), 0, 0)] })).status, 201);
    assert.equal((await savePattern(project.id, { nodes: [] })).status, 400);
  });

  test("C2: relationships must connect two elements of the pattern", async () => {
    const project = await createProject("C2");
    const a = uid("a");
    const res = await savePattern(project.id, {
      nodes: [element(a, 0, 0)],
      edges: [{ source: a, target: "somewhere-else" }],
    });
    assert.equal(res.status, 400, res.text);
    assert.equal((await patternsOf(project.id)).length, 0, "nothing was saved");
  });

  test("C3: types, attributes, relationship details and layout are kept", async () => {
    const metamodel = await createMetamodel("C3 MM", "Motor");
    const project = await createProject("C3");
    await ok("PATCH", `/api/projects/${project.id}`, { referencedMetamodels: [metamodel.id] });
    const view = await createView(project.id);
    const snippet = pair();
    snippet.nodes[0].data = {
      ...snippet.nodes[0].data,
      typeId: metamodel.typeId,
      description: "Main motor",
      attributes: [{ name: "power", value: "200 W" }],
    };
    assert.equal((await savePattern(project.id, snippet)).status, 201);
    const [pattern] = await patternsOf(project.id);

    const copy = (await instantiate(view.id, pattern.id, { x: 500, y: 300 })).json;
    const [first, second] = copy.nodes.sort((p: Json, q: Json) => p.position.x - q.position.x);
    assert.equal(first.data.typeId, metamodel.typeId);
    assert.equal(first.data.description, "Main motor");
    assert.deepEqual(first.data.attributes, [{ name: "power", value: "200 W" }]);
    assert.deepEqual(first.position, { x: 400, y: 300 });
    assert.deepEqual(second.position, { x: 600, y: 300 });
    const [edge] = copy.edges;
    assert.equal(edge.edgeType, "composition");
    assert.equal(edge.data.label, "contains");
    assert.deepEqual([edge.sourceHandle, edge.targetHandle], ["right", "left"]);
    assert.deepEqual([edge.source, edge.target], [first.id, second.id]);
  });

  test("C4: a pattern is a copy, independent of the diagram it was saved from", async () => {
    const project = await createProject("C4");
    const view = await createView(project.id);
    const snippet = pair();
    await ok("POST", `/api/views/${view.id}/sync`, {
      nodes: snippet.nodes.map((n) => ({ id: n.nodeId, type: n.type, position: n.position, data: n.data })),
      edges: [],
    });
    assert.equal((await savePattern(project.id, snippet)).status, 201);
    const [pattern] = await patternsOf(project.id);
    const patternFlow = (await ok("GET", `/api/views/${pattern.id}/flow`)) as Json;
    assert.ok(
      patternFlow.nodes.every((n: Json) => !snippet.nodes.some((s) => s.nodeId === n.id)),
      "pattern elements are new elements",
    );

    // Renaming the source elements does not change the pattern ...
    await ok("POST", `/api/views/${view.id}/sync`, {
      nodes: snippet.nodes.map((n) => ({ id: n.nodeId, type: n.type, position: n.position, data: { label: "Renamed" } })),
      edges: [],
    });
    const after = (await ok("GET", `/api/views/${pattern.id}/flow`)) as Json;
    assert.deepEqual(after.nodes.map((n: Json) => n.data.label).sort(), snippet.nodes.map((n) => n.nodeId).sort());

    // ... and editing the pattern does not change the source.
    await ok("POST", `/api/views/${pattern.id}/sync`, {
      nodes: after.nodes.map((n: Json) => ({ ...n, data: { ...n.data, label: "Edited pattern" } })),
      edges: [],
    });
    const source = (await ok("GET", `/api/views/${view.id}/flow`)) as Json;
    assert.ok(source.nodes.every((n: Json) => n.data.label === "Renamed"));
  });

  test("C5: nesting is kept, and nested elements stay relative to their parent", async () => {
    const project = await createProject("C5");
    const view = await createView(project.id);
    const parent = uid("parent");
    const child = uid("child");
    assert.equal(
      (
        await savePattern(project.id, {
          nodes: [element(parent, 0, 0), { ...element(child, 20, 30), parentId: parent }],
        })
      ).status,
      201,
    );
    const outside = await savePattern(project.id, {
      nodes: [{ ...element(uid("orphan"), 0, 0), parentId: "not-in-pattern" }],
    });
    assert.equal(outside.status, 400, outside.text);

    const [pattern] = await patternsOf(project.id);
    const copy = (await instantiate(view.id, pattern.id, { x: 1000, y: 1000 })).json;
    const copiedParent = copy.nodes.find((n: Json) => !n.parentId);
    const copiedChild = copy.nodes.find((n: Json) => n.parentId);
    assert.equal(copiedChild.parentId, copiedParent.id);
    assert.deepEqual(copiedParent.position, { x: 1000, y: 1000 });
    assert.deepEqual(copiedChild.position, { x: 20, y: 30 });
  });

  test("a pattern saved from inserted copies does not claim to be a copy", async () => {
    const project = await createProject("Origin");
    const view = await createView(project.id);
    await savePattern(project.id, pair());
    const [pattern] = await patternsOf(project.id);
    const copy = (await instantiate(view.id, pattern.id)).json;
    const res = await savePattern(project.id, {
      name: "Second",
      nodes: copy.nodes.map((n: Json) => ({ nodeId: n.id, type: n.type, position: n.position, data: n.data })),
      edges: copy.edges.map((e: Json) => ({ ...e, id: undefined, viewId: undefined })),
    });
    assert.equal(res.status, 201, res.text);
    const second = (await patternsOf(project.id)).find((p) => p.name === "Second");
    const flow = (await ok("GET", `/api/views/${second.id}/flow`)) as Json;
    assert.ok(flow.nodes.every((n: Json) => n.data.pattern === undefined));
    assert.ok(flow.edges.every((e: Json) => e.data?.pattern === undefined));
  });
});

describe("where patterns live", () => {
  test("L1: a project's own patterns are listed and usable in all its diagrams", async () => {
    const project = await createProject("L1");
    await savePattern(project.id, { name: "Own", nodes: [element(uid("x"), 0, 0)] });
    const [pattern] = await patternsOf(project.id);
    assert.equal(pattern.ownedByProject, true);
    assert.equal(pattern.projectName, "L1");
    for (const name of ["First", "Second"]) {
      const view = await createView(project.id, name);
      assert.equal((await instantiate(view.id, pattern.id)).status, 200);
    }
  });

  test("L2: patterns of every metamodel in the reference chain are offered, read-only", async () => {
    const base = await createMetamodel("Base MM", "Component");
    const domain = await createMetamodel("Domain MM", "Drone", [base.id]);
    const unrelated = await createMetamodel("Unrelated MM", "Other");
    for (const [metamodel, name] of [
      [base, "Base pattern"],
      [domain, "Domain pattern"],
      [unrelated, "Unrelated pattern"],
    ] as const) {
      const res = await savePattern(metamodel.id, {
        name,
        nodes: [element(uid("x"), 0, 0, { typeId: metamodel.typeId })],
      });
      assert.equal(res.status, 201, res.text);
    }

    const project = await createProject("L2");
    await ok("PATCH", `/api/projects/${project.id}`, { referencedMetamodels: [domain.id] });
    const view = await createView(project.id);
    const listed = await patternsOf(project.id);
    assert.deepEqual(
      listed.map((p) => [p.name, p.projectName, p.ownedByProject]),
      [
        ["Domain pattern", "Domain MM", false],
        ["Base pattern", "Base MM", false],
      ],
    );

    const fromBase = listed.find((p) => p.name === "Base pattern");
    const copy = await instantiate(view.id, fromBase.id);
    assert.equal(copy.status, 200, copy.text);
    assert.equal(copy.json.nodes[0].data.typeId, base.typeId);

    const [notReferenced] = await patternsOf(unrelated.id);
    assert.equal((await instantiate(view.id, notReferenced.id)).status, 400);
  });

  test("L3: pattern elements are not part of the model", async () => {
    const project = await createProject("L3");
    await createView(project.id, "Diagram");
    await savePattern(project.id, { nodes: [element(uid("x"), 0, 0)] });
    const views = (await ok("GET", `/api/projects/${project.id}/views`)) as Json[];
    assert.deepEqual(views.map((v) => v.name), ["Diagram"]);
  });

  test("L4: deleting a pattern keeps the copies already made from it", async () => {
    const project = await createProject("L4");
    const view = await createView(project.id);
    await savePattern(project.id, pair());
    const [pattern] = await patternsOf(project.id);
    const copy = (await instantiate(view.id, pattern.id)).json;
    await ok("POST", `/api/views/${view.id}/sync`, copy);
    assert.equal((await request("DELETE", `/api/views/${pattern.id}`)).status, 204);
    const flow = (await ok("GET", `/api/views/${view.id}/flow`)) as Json;
    assert.equal(flow.nodes.length, 2);
    assert.equal(flow.edges.length, 1);
  });
});

describe("inserting a pattern (clone and own)", () => {
  test("I1: every insert is a new, unsaved copy that remembers its origin", async () => {
    const project = await createProject("I1");
    const view = await createView(project.id);
    await savePattern(project.id, pair());
    const [pattern] = await patternsOf(project.id);
    const patternFlow = (await ok("GET", `/api/views/${pattern.id}/flow`)) as Json;

    const first = (await instantiate(view.id, pattern.id)).json;
    const second = (await instantiate(view.id, pattern.id)).json;
    const ids = [...first.nodes, ...second.nodes, ...first.edges, ...second.edges].map((x: Json) => x.id);
    assert.equal(new Set(ids).size, 6, "all ids are new");
    assert.ok(!ids.some((id) => patternFlow.nodes.some((n: Json) => n.id === id)));

    const saved = (await ok("GET", `/api/views/${view.id}/flow`)) as Json;
    assert.equal(saved.nodes.length, 0, "instantiating saves nothing");

    for (const copy of [first, second]) {
      const origins = [...copy.nodes, ...copy.edges].map((x: Json) => x.data.pattern);
      assert.ok(origins.every((o: Json) => o.patternId === pattern.id && o.projectId === project.id));
      assert.equal(new Set(origins.map((o: Json) => o.insertionId)).size, 1, "one insert, one insertion id");
      assert.deepEqual(
        copy.nodes.map((n: Json) => n.data.pattern.elementId).sort(),
        patternFlow.nodes.map((n: Json) => n.id).sort(),
      );
    }
    assert.notEqual(first.nodes[0].data.pattern.insertionId, second.nodes[0].data.pattern.insertionId);

    // Both copies are saved with the diagram, origin included, and stay independent.
    await ok("POST", `/api/views/${view.id}/sync`, {
      nodes: [...first.nodes, ...second.nodes],
      edges: [...first.edges, ...second.edges],
    });
    const both = (await ok("GET", `/api/views/${view.id}/flow`)) as Json;
    assert.equal(both.nodes.length, 4);
    assert.equal(both.edges.length, 2);
    assert.ok(both.nodes.every((n: Json) => n.data.pattern?.patternId === pattern.id));
  });

  test("I4: every type a pattern uses must be known, when saving and when inserting", async () => {
    const metamodel = await createMetamodel("I4 MM", "Battery");
    const project = await createProject("I4");
    await ok("PATCH", `/api/projects/${project.id}`, { referencedMetamodels: [metamodel.id] });
    const view = await createView(project.id);

    const unknown = await savePattern(project.id, {
      nodes: [element(uid("x"), 0, 0, { typeId: "mm:999999:nope" })],
    });
    assert.equal(unknown.status, 400, unknown.text);

    const definition = await savePattern(project.id, {
      nodes: [{ ...element(uid("x"), 0, 0), type: "partdef" }],
    });
    assert.equal(definition.status, 400, "patterns hold model elements, not type definitions");

    assert.equal(
      (await savePattern(project.id, { nodes: [element(uid("x"), 0, 0, { typeId: metamodel.typeId })] })).status,
      201,
    );
    const [pattern] = await patternsOf(project.id);
    assert.equal((await instantiate(view.id, pattern.id)).status, 200);

    // Once the project no longer references the metamodel, its types are unknown.
    await ok("PATCH", `/api/projects/${project.id}`, { referencedMetamodels: [] });
    const refused = await instantiate(view.id, pattern.id);
    assert.equal(refused.status, 400, refused.text);
    assert.match(refused.json.message, /not known/);
  });

  test("patterns are inserted into instance models only", async () => {
    const metamodel = await createMetamodel("Target MM", "Type");
    await savePattern(metamodel.id, { nodes: [element(uid("x"), 0, 0, { typeId: metamodel.typeId })] });
    const [pattern] = await patternsOf(metamodel.id);
    const mmView = await createView(metamodel.id, "More types");
    assert.equal((await instantiate(mmView.id, pattern.id)).status, 400);
  });
});

describe("pattern libraries written in a metamodel", () => {
  test("a metamodel's pattern is drawn in the metamodel as a model of it, then used by its models", async () => {
    const metamodel = await createMetamodel("Library MM", "Screwdriver");
    const empty = (await ok("POST", `/api/projects/${metamodel.id}/patterns/empty`, { name: "Screw joint" })) as Json;
    assert.equal(empty.viewType, "pattern");

    // Not one of the metamodel's diagrams, so its elements never become types.
    const diagrams = (await ok("GET", `/api/projects/${metamodel.id}/views`)) as Json[];
    assert.ok(!diagrams.some((view: Json) => view.id === empty.id));
    const [listed] = await patternsOf(metamodel.id);
    assert.equal(listed.id, empty.id);
    assert.equal(listed.elementCount, 0);

    // Drawn like a model of the metamodel: elements of its types.
    const toolId = uid("tool");
    await ok("POST", `/api/views/${empty.id}/sync`, {
      nodes: [
        {
          id: toolId,
          type: "part",
          position: { x: 0, y: 0 },
          data: { label: "Electric screwdriver", type: "Screwdriver", typeId: metamodel.typeId },
        },
      ],
      edges: [],
    });
    const issues = (await ok("POST", `/api/views/${empty.id}/validate`)) as Json;
    assert.deepEqual(issues.issues ?? issues, [], "checked against the metamodel it belongs to");
    const [drawn] = await patternsOf(metamodel.id);
    assert.equal(drawn.elementCount, 1);
    assert.deepEqual(drawn.elementLabels, ["Electric screwdriver"]);
    const types = (await ok("GET", `/api/projects/${metamodel.id}/views`)) as Json[];
    assert.equal(types.length, 1, "still one diagram of types");

    const project = await createProject("Library user");
    await ok("PATCH", `/api/projects/${project.id}`, { referencedMetamodels: [metamodel.id] });
    const view = await createView(project.id);
    const offered = await patternsOf(project.id);
    assert.ok(offered.some((pattern: Json) => pattern.id === empty.id && !pattern.ownedByProject));
    const copy = (await instantiate(view.id, empty.id)).json;
    assert.equal(copy.nodes[0].data.label, "Electric screwdriver");
    assert.equal(copy.nodes[0].data.typeId, metamodel.typeId);
  });

  test("a pattern needs a name", async () => {
    const metamodel = await createProject("Nameless MM", "metamodel");
    const refused = await request("POST", `/api/projects/${metamodel.id}/patterns/empty`, { name: "  " });
    assert.equal(refused.status, 400, refused.text);
    const missing = await request("POST", "/api/projects/999999/patterns/empty", { name: "Lost" });
    assert.equal(missing.status, 404, missing.text);
  });

  test("{name} in element names and descriptions is filled in on insert", async () => {
    const project = await createProject("Named copies");
    const view = await createView(project.id);
    await savePattern(project.id, {
      nodes: [
        element(uid("p"), 0, 0, { label: "Screwing {name}", description: "Joins {name} with screws" }),
        element(uid("q"), 100, 0, { label: "Screwdriver" }),
      ],
    });
    const [pattern] = await patternsOf(project.id);
    assert.equal(pattern.asksForName, true);

    const named = (
      await request("POST", `/api/views/${view.id}/patterns/${pattern.id}/instantiate`, {
        position: { x: 0, y: 0 },
        name: "Housing",
      })
    ).json;
    const labels = named.nodes.map((n: Json) => n.data.label).sort();
    assert.deepEqual(labels, ["Screwdriver", "Screwing Housing"]);
    assert.ok(named.nodes.some((n: Json) => n.data.description === "Joins Housing with screws"));

    // Without a name the placeholder stays, so it is easy to spot.
    const unnamed = (await instantiate(view.id, pattern.id)).json;
    assert.ok(unnamed.nodes.some((n: Json) => n.data.label === "Screwing {name}"));

    // The pattern itself keeps its placeholder.
    const flow = (await ok("GET", `/api/views/${pattern.id}/flow`)) as Json;
    assert.ok(flow.nodes.some((n: Json) => n.data.label === "Screwing {name}"));
  });
});

describe("slots: dropping a pattern onto existing elements", () => {
  /** A metamodel with Product, Cast part (a Product), Process and Tool. */
  async function joiningMetamodel() {
    const metamodel = await createProject(uid("Joining MM"), "metamodel");
    const view = await createView(metamodel.id, "Types");
    const ids = { product: uid("product"), cast: uid("cast"), process: uid("process"), tool: uid("tool") };
    await ok("POST", `/api/views/${view.id}/sync`, {
      nodes: [
        { id: ids.product, type: "partdef", position: { x: 0, y: 0 }, data: { label: "Product" } },
        { id: ids.cast, type: "partdef", position: { x: 0, y: 200 }, data: { label: "Cast part" } },
        { id: ids.process, type: "actiondef", position: { x: 300, y: 0 }, data: { label: "Process" } },
        { id: ids.tool, type: "partdef", position: { x: 600, y: 0 }, data: { label: "Tool" } },
      ],
      edges: [
        { id: uid("gen"), source: ids.cast, target: ids.product, edgeType: "generalization", data: { edgeType: "generalization" } },
      ],
    });
    const typeId = (id: string) => `mm:${metamodel.id}:${id}`;
    return {
      metamodel,
      product: typeId(ids.product),
      cast: typeId(ids.cast),
      process: typeId(ids.process),
      tool: typeId(ids.tool),
    };
  }

  /** "Screw joint": input product (slot) -> Screwing <- Screwdriver, as a model using the metamodel. */
  async function screwJoint() {
    const mm = await joiningMetamodel();
    const project = await createProject(uid("Line"));
    await ok("PATCH", `/api/projects/${project.id}`, { referencedMetamodels: [mm.metamodel.id] });
    const view = await createView(project.id);
    const [input, step, tool] = [uid("input"), uid("step"), uid("tool")];
    const saved = await savePattern(project.id, {
      name: "Screw joint",
      nodes: [
        element(input, -200, 0, {
          label: "Part",
          type: "Product",
          typeId: mm.product,
          slot: { label: "Input product" },
          attributes: [
            { id: "a1", name: "Material", value: "Steel" },
            { id: "a2", name: "Mass", value: "2" },
          ],
        }),
        { ...element(step, 0, 0, { label: "Screwing {name}", type: "Process", typeId: mm.process }), type: "action" },
        element(tool, 200, 0, { label: "Screwdriver", type: "Tool", typeId: mm.tool, slot: {} }),
      ],
      edges: [
        { source: input, target: step, edgeType: "association", data: { label: "input" } },
        { source: tool, target: step, edgeType: "association", data: { label: "executes" } },
      ],
    });
    assert.equal(saved.status, 201, saved.text);
    const pattern = (await patternsOf(project.id)).find((candidate: Json) => candidate.name === "Screw joint");
    const flow = (await ok("GET", `/api/views/${pattern.id}/flow`)) as Json;
    const byLabel = (label: string) => flow.nodes.find((node: Json) => node.data.label === label).id as string;
    return { ...mm, project, view, pattern, slots: { input: byLabel("Part"), tool: byLabel("Screwdriver") } };
  }

  const insertWith = (viewId: number, patternId: number, body: Record<string, unknown>) =>
    request("POST", `/api/views/${viewId}/patterns/${patternId}/instantiate`, { position: { x: 0, y: 0 }, ...body });

  test("S1: the pattern list names a pattern's slots and the types they need", async () => {
    const { pattern, product, tool } = await screwJoint();
    assert.deepEqual(
      pattern.slots.map((slot: Json) => [slot.label, slot.typeId, slot.typeLabel]).sort(),
      [
        ["Input product", product, "Product"],
        ["Screwdriver", tool, "Tool"],
      ],
    );
  });

  test("S2: a bound slot is not copied; the pattern's relationships end at the existing element", async () => {
    const { view, pattern, slots, product } = await screwJoint();
    const housing = { slotId: slots.input, nodeId: "housing-1", type: "part", data: { label: "Housing", typeId: product } };
    const res = await insertWith(view.id, pattern.id, { bindings: [housing], name: "Housing" });
    assert.equal(res.status, 200, res.text);
    const copy = res.json;
    assert.deepEqual(copy.bound, [{ slotId: slots.input, nodeId: "housing-1" }]);
    assert.deepEqual(copy.nodes.map((n: Json) => n.data.label).sort(), ["Screwdriver", "Screwing Housing"]);
    const input = copy.edges.find((e: Json) => e.data.label === "input");
    assert.equal(input.source, "housing-1");
    // The unbound slot became an ordinary copy: no slot mark in the model.
    assert.ok(copy.nodes.every((n: Json) => n.data.slot === undefined));

    // Saved with the diagram, the relationship ends at the element that was there.
    await ok("POST", `/api/views/${view.id}/sync`, {
      nodes: [{ id: "housing-1", type: "part", position: { x: 0, y: 0 }, data: housing.data }, ...copy.nodes],
      edges: copy.edges,
    });
    const saved = (await ok("GET", `/api/views/${view.id}/flow`)) as Json;
    assert.equal(saved.nodes.length, 3);
    assert.ok(saved.edges.some((e: Json) => e.source === "housing-1"));
  });

  test("S3: an element fits a slot of its type or of a type it specializes; others are refused", async () => {
    const { view, pattern, slots, cast, tool } = await screwJoint();
    const castPart = { slotId: slots.input, nodeId: "cast-1", type: "part", data: { label: "Cover", typeId: cast } };
    assert.equal((await insertWith(view.id, pattern.id, { bindings: [castPart] })).status, 200);

    const wrong = await insertWith(view.id, pattern.id, {
      bindings: [{ ...castPart, data: { label: "Wrench", typeId: tool } }],
    });
    assert.equal(wrong.status, 400);
    assert.match(wrong.json.message, /"Wrench" does not fit slot "Input product" \(needs a Product\)/);

    const flow = (await ok("GET", `/api/views/${pattern.id}/flow`)) as Json;
    const notASlot = flow.nodes.find((n: Json) => n.data.label === "Screwing {name}").id;
    assert.equal((await insertWith(view.id, pattern.id, { bindings: [{ ...castPart, slotId: notASlot }] })).status, 400);
    const twice = await insertWith(view.id, pattern.id, {
      bindings: [castPart, { ...castPart, slotId: slots.tool, data: { label: "Tool", typeId: tool } }],
    });
    assert.equal(twice.status, 400, "one element takes one slot");
  });

  test("S4: the existing element's values win; only its empty values are filled from the slot", async () => {
    const { view, pattern, slots, product } = await screwJoint();
    const res = await insertWith(view.id, pattern.id, {
      bindings: [
        {
          slotId: slots.input,
          nodeId: "housing-2",
          type: "part",
          data: {
            label: "Housing",
            typeId: product,
            attributes: [
              { id: "m", name: "Material", value: "Aluminium" },
              { id: "w", name: "Mass", value: "" },
              { id: "c", name: "Colour", value: "" },
            ],
          },
        },
      ],
    });
    assert.equal(res.status, 200, res.text);
    const [filled] = res.json.filled;
    assert.equal(filled.id, "housing-2");
    assert.deepEqual(
      filled.data.attributes.map((a: Json) => [a.name, a.value]),
      [
        ["Material", "Aluminium"],
        ["Mass", "2"],
        ["Colour", ""],
      ],
    );
    assert.equal(filled.data.label, "Housing");
  });

  test("S5: with an anchor, the copy is laid out around the bound element", async () => {
    const { view, pattern, slots, product } = await screwJoint();
    const res = await insertWith(view.id, pattern.id, {
      position: { x: 1000, y: 500 },
      anchor: slots.input,
      bindings: [{ slotId: slots.input, nodeId: "housing-3", type: "part", data: { label: "Housing", typeId: product } }],
    });
    assert.equal(res.status, 200, res.text);
    // In the pattern, Screwing is 200 to the right of the input product.
    const screwing = res.json.nodes.find((n: Json) => n.data.label.startsWith("Screwing"));
    assert.deepEqual(screwing.position, { x: 1200, y: 500 });
    const refused = await insertWith(view.id, pattern.id, { anchor: slots.tool });
    assert.equal(refused.status, 400, "the anchor must be bound");
  });
});

describe("update from pattern", () => {
  /** A model with a pattern "Station" (Robot -> Weld, with a Robot attribute) inserted once as "A". */
  async function inserted() {
    const project = await createProject(uid("Update"));
    const view = await createView(project.id);
    const [robot, weld] = [uid("robot"), uid("weld")];
    const saved = await savePattern(project.id, {
      name: uid("Station"),
      nodes: [
        element(robot, -100, 0, { label: "Robot {name}", attributes: [{ id: "r1", name: "Payload", value: "10" }] }),
        element(weld, 100, 0, { label: "Weld" }),
      ],
      edges: [{ source: robot, target: weld, edgeType: "association", data: { label: "performs" } }],
    });
    assert.equal(saved.status, 201, saved.text);
    const pattern = (await patternsOf(project.id)).at(-1);
    const res = await request("POST", `/api/views/${view.id}/patterns/${pattern.id}/instantiate`, {
      position: { x: 500, y: 300 },
      name: "A",
    });
    assert.equal(res.status, 200, res.text);
    return { project, view, pattern, copy: res.json as { nodes: Json[]; edges: Json[] } };
  }

  const patternFlow = async (patternId: number) => (await ok("GET", `/api/views/${patternId}/flow`)) as Json;

  /** Saves the pattern diagram with `change` applied to its flow. */
  async function editPattern(patternId: number, change: (flow: { nodes: Json[]; edges: Json[] }) => void) {
    const flow = await patternFlow(patternId);
    change(flow);
    await ok("POST", `/api/views/${patternId}/sync`, {
      nodes: flow.nodes.map((n: Json) => ({ id: n.id, type: n.type, position: n.position, parentId: n.parentId ?? null, data: n.data })),
      edges: flow.edges.map((e: Json) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        edgeType: e.edgeType,
        sourceHandle: e.sourceHandle,
        targetHandle: e.targetHandle,
        data: e.data,
      })),
    });
  }

  const review = async (viewId: number, patternId: number, copy: { nodes: Json[]; edges: Json[] }) => {
    const res = await request("POST", `/api/views/${viewId}/patterns/${patternId}/changes`, copy);
    assert.equal(res.status, 200, res.text);
    return res.json as { patternName: string; insertions: Json[] };
  };

  const robotOf = (copy: { nodes: Json[] }) => copy.nodes.find((n: Json) => String(n.data.label).startsWith("Robot"));

  test("U1: a copy remembers what it was made from; an unchanged pattern offers nothing", async () => {
    const { view, pattern, copy } = await inserted();
    const origin = robotOf(copy).data.pattern;
    assert.equal(origin.name, "A");
    assert.match(origin.fingerprint, /^[0-9a-f]{8}$/);
    assert.equal(origin.members.length, 3);
    const result = await review(view.id, pattern.id, copy);
    assert.equal(result.insertions.length, 1);
    assert.equal(result.insertions[0].name, "A");
    assert.deepEqual(result.insertions[0].changes, []);
  });

  test("U2: a change made only in the pattern is offered and ticked; layout and style stay the copy's", async () => {
    const { view, pattern, copy } = await inserted();
    await editPattern(pattern.id, (flow) => {
      const robot = flow.nodes.find((n: Json) => n.data.label === "Robot {name}");
      robot.data.label = "Welding robot {name}";
      robot.data.attributes[0].value = "16";
      robot.position = { x: -400, y: 90 }; // moving in the pattern is not a change
    });
    robotOf(copy).data._nodeStyle = { width: 300 };
    const [insertion] = (await review(view.id, pattern.id, copy)).insertions;
    assert.equal(insertion.changes.length, 1);
    const [change] = insertion.changes;
    assert.equal(change.action, "update");
    assert.equal(change.recommended, true);
    assert.equal(change.label, "Welding robot A");
    const { withUpdates } = await import("@shared/pattern-updates");
    const updated = withUpdates(robotOf(copy).data, [change]) as Json;
    assert.equal(updated.label, "Welding robot A");
    assert.equal(updated.attributes[0].value, "16");
    assert.deepEqual(updated._nodeStyle, { width: 300 });
  });

  test("U3: a copy changed in the model wins: alone it offers nothing, with a pattern change it is a conflict", async () => {
    const { view, pattern, copy } = await inserted();
    robotOf(copy).data.attributes = [{ id: "r1", name: "Payload", value: "12" }];
    assert.deepEqual((await review(view.id, pattern.id, copy)).insertions[0].changes, []);

    await editPattern(pattern.id, (flow) => {
      flow.nodes.find((n: Json) => n.data.label === "Robot {name}").data.attributes[0].value = "16";
    });
    const [change] = (await review(view.id, pattern.id, copy)).insertions[0].changes;
    assert.equal(change.action, "update");
    assert.equal(change.recommended, false);
    assert.match(change.note, /in this copy/);
  });

  test("U3: a copy adapted in one value takes over the pattern's change to another, also after export and import (#527)", async () => {
    const { withUpdates, syncedOrigin } = await import("@shared/pattern-updates");
    const { project, view, pattern, copy } = await inserted();
    robotOf(copy).data.attributes[0].value = "12";
    await ok("POST", `/api/views/${view.id}/sync`, copy);

    const file = (await request("POST", `/api/projects/${project.id}/export`, { format: "json", includePatterns: true })).json;
    const imported = (await request("POST", "/api/projects/import", file)).json.project;
    const importedView = ((await ok("GET", `/api/projects/${imported.id}/views`)) as Json[])[0];
    const importedPattern = (await patternsOf(imported.id))[0];

    for (const [viewId, patternId] of [[view.id, pattern.id], [importedView.id, importedPattern.id]]) {
      const flow = (await ok("GET", `/api/views/${viewId}/flow`)) as { nodes: Json[]; edges: Json[] };
      assert.deepEqual((await review(viewId, patternId, flow)).insertions[0].changes, []);
      await editPattern(patternId, (edited) => {
        const robot = edited.nodes.find((n: Json) => n.data.label === "Robot {name}");
        robot.data.description = "Six axes";
        robot.data.attributes.push({ id: "r2", name: "Reach", value: "900" });
      });
      const [insertion] = (await review(viewId, patternId, flow)).insertions;
      assert.equal(insertion.changes.length, 1);
      const [change] = insertion.changes;
      assert.equal(change.recommended, true);
      assert.equal(change.note, "Changed in the pattern: description, Reach (new)");
      const robot = robotOf(flow);
      const data = syncedOrigin(withUpdates(robot.data, [change]), insertion as never, robot.id) as Json;
      assert.equal(data.description, "Six axes");
      assert.deepEqual(data.attributes.map((a: Json) => a.value), ["12", "900"]);
      const applied = { ...flow, nodes: flow.nodes.map((n) => (n.id === robot.id ? { ...n, data } : n)) };
      assert.deepEqual((await review(viewId, patternId, applied)).insertions[0].changes, []);
    }
  });

  test("U3: copies made before the parts were recorded are compared as a whole, until their next update", async () => {
    const { syncedOrigin } = await import("@shared/pattern-updates");
    const { view, pattern, copy } = await inserted();
    for (const item of [...copy.nodes, ...copy.edges]) delete item.data.pattern.parts;
    robotOf(copy).data.attributes[0].value = "12";
    await editPattern(pattern.id, (flow) => {
      flow.nodes.find((n: Json) => n.data.label === "Robot {name}").data.description = "Six axes";
    });
    const [insertion] = (await review(view.id, pattern.id, copy)).insertions;
    assert.equal(insertion.changes[0].recommended, false);
    assert.equal(insertion.changes[0].data.attributes[0].value, "10");
    const robot = robotOf(copy);
    assert.ok((syncedOrigin(robot.data, insertion as never, robot.id) as Json).pattern.parts.name);
  });

  test("U4: elements and relationships new in the pattern are added next to the copy; ones the modeller deleted are not ticked", async () => {
    const { view, pattern, copy } = await inserted();
    await editPattern(pattern.id, (flow) => {
      const weld = flow.nodes.find((n: Json) => n.data.label === "Weld");
      flow.nodes.push({ id: "pattern-seam", type: "part", position: { x: weld.position.x + 200, y: weld.position.y }, data: { label: "Seam {name}", type: "Object" } });
      flow.edges.push({ id: "pattern-produces", source: weld.id, target: "pattern-seam", edgeType: "association", data: { label: "produces" } });
    });
    // The modeller deleted the Weld's "performs" relationship from the copy.
    const trimmed = { nodes: copy.nodes, edges: [] as Json[] };
    const [insertion] = (await review(view.id, pattern.id, trimmed)).insertions;
    const seam = insertion.changes.find((c: Json) => c.target === "element" && c.action === "add");
    assert.equal(seam.label, "Seam A");
    assert.equal(seam.recommended, true);
    const weldCopy = copy.nodes.find((n: Json) => n.data.label === "Weld");
    assert.deepEqual(seam.node.position, { x: weldCopy.position.x + 200, y: weldCopy.position.y });
    assert.equal(seam.node.data.pattern.insertionId, weldCopy.data.pattern.insertionId);

    const produces = insertion.changes.find((c: Json) => c.target === "relationship" && c.edge?.data.label === "produces");
    assert.equal(produces.recommended, true);
    assert.equal(produces.edge.source, weldCopy.id);
    assert.equal(produces.edge.target, seam.node.id);
    const performs = insertion.changes.find((c: Json) => c.target === "relationship" && c.edge?.data.label === "performs");
    assert.equal(performs.recommended, false, "deleted on purpose: offered, not ticked");
  });

  test("U5: elements removed from the pattern are offered for removal, ticked only when the copy is unchanged", async () => {
    const { view, pattern, copy } = await inserted();
    await editPattern(pattern.id, (flow) => {
      flow.nodes = flow.nodes.filter((n: Json) => n.data.label !== "Weld");
      flow.edges = [];
    });
    const edited = structuredClone(copy);
    edited.nodes.find((n: Json) => n.data.label === "Weld").data.description = "Spot weld";
    const plain = (await review(view.id, pattern.id, copy)).insertions[0].changes;
    assert.deepEqual(plain.map((c: Json) => [c.action, c.target, c.recommended]).sort(), [
      ["remove", "element", true],
      ["remove", "relationship", true],
    ]);
    const kept = (await review(view.id, pattern.id, edited)).insertions[0].changes.find((c: Json) => c.target === "element");
    assert.equal(kept.recommended, false);
  });

  test("U6: after a review is applied, declined changes are not offered again", async () => {
    const { view, pattern, copy } = await inserted();
    await editPattern(pattern.id, (flow) => {
      flow.nodes.find((n: Json) => n.data.label === "Weld").data.label = "Spot weld";
    });
    const [insertion] = (await review(view.id, pattern.id, copy)).insertions;
    assert.equal(insertion.changes.length, 1);
    // Declined: nothing applied, but every copy takes the pattern as it is now as its base.
    const { syncedOrigin } = await import("@shared/pattern-updates");
    const synced = {
      nodes: copy.nodes.map((n: Json) => ({ ...n, data: syncedOrigin(n.data, insertion, n.id) })),
      edges: copy.edges.map((e: Json) => ({ ...e, data: syncedOrigin(e.data, insertion, e.id) })),
    };
    assert.deepEqual((await review(view.id, pattern.id, synced)).insertions[0].changes, []);
  });

  test("U7: relationships new in the pattern reach the element bound to a slot, which is never changed", async () => {
    const project = await createProject(uid("Bound"));
    const view = await createView(project.id);
    const [part, step] = [uid("part"), uid("step")];
    await savePattern(project.id, {
      name: "Drill",
      nodes: [element(part, -100, 0, { label: "Part", slot: { label: "Input" } }), element(step, 100, 0, { label: "Drilling" })],
      edges: [],
    });
    const pattern = (await patternsOf(project.id)).find((p: Json) => p.name === "Drill");
    const slotId = pattern.slots[0].elementId;
    const housing = { id: "housing-u7", type: "part", position: { x: 0, y: 0 }, data: { label: "Housing", type: "Object" } };
    const res = await request("POST", `/api/views/${view.id}/patterns/${pattern.id}/instantiate`, {
      position: { x: 0, y: 0 },
      bindings: [{ slotId, nodeId: housing.id, type: "part", data: housing.data }],
    });
    assert.equal(res.status, 200, res.text);
    assert.deepEqual(res.json.nodes[0].data.pattern.bound, { [slotId]: housing.id });

    await editPattern(pattern.id, (flow) => {
      const drilling = flow.nodes.find((n: Json) => n.data.label === "Drilling");
      flow.nodes.find((n: Json) => n.id === slotId).data.label = "Workpiece";
      flow.edges.push({ id: "pattern-input", source: slotId, target: drilling.id, edgeType: "association", data: { label: "input" } });
    });
    const [insertion] = (await review(view.id, pattern.id, { nodes: [housing, ...res.json.nodes], edges: [] })).insertions;
    assert.equal(insertion.changes.length, 1);
    assert.equal(insertion.changes[0].edge.source, housing.id);
  });
});

describe("companions and shared elements", () => {
  /**
   * A metamodel with Resource, PLC (a Resource) and Requirement, a pattern
   * "ICS requirements" (slot PLC, shared requirement SR 1.1, per-PLC note),
   * and PLC naming it as companion for the "Security" diagram.
   */
  async function icsSetup(diagram: string | undefined = "Security") {
    const metamodel = await createProject(uid("ICS MM"), "metamodel");
    const types = await createView(metamodel.id, "Types");
    const ids = { resource: uid("resource"), plc: uid("plc"), need: uid("need") };
    const typeId = (id: string) => `mm:${metamodel.id}:${id}`;
    const typeNodes = (companions: unknown[]) => [
      { id: ids.resource, type: "partdef", position: { x: 0, y: 0 }, data: { label: "Resource" } },
      { id: ids.plc, type: "partdef", position: { x: 0, y: 200 }, data: { label: "PLC", companions } },
      { id: ids.need, type: "requirementdef", position: { x: 300, y: 0 }, data: { label: "Requirement" } },
    ];
    const generalization = { id: uid("gen"), source: ids.plc, target: ids.resource, edgeType: "generalization", data: { edgeType: "generalization" } };
    await ok("POST", `/api/views/${types.id}/sync`, { nodes: typeNodes([]), edges: [generalization] });

    const saved = await savePattern(metamodel.id, {
      name: "ICS requirements",
      nodes: [
        element("plc", 0, 0, { label: "Controller", type: "PLC", typeId: typeId(ids.plc), slot: { label: "PLC" } }),
        element("sr11", 300, -100, { label: "SR 1.1 Human user identification", type: "Requirement", typeId: typeId(ids.need), shared: true }),
        element("note", 300, 100, { label: "Zone of {name}", type: "Requirement", typeId: typeId(ids.need) }),
      ],
      edges: [
        { source: "sr11", target: "plc", edgeType: "association", data: { label: "applies to" } },
        { source: "note", target: "plc", edgeType: "association", data: { label: "applies to" } },
      ],
    });
    assert.equal(saved.status, 201, saved.text);
    const pattern = (await patternsOf(metamodel.id)).find((p: Json) => p.name === "ICS requirements");
    await ok("POST", `/api/views/${types.id}/sync`, {
      nodes: typeNodes([{ patternId: pattern.id, ...(diagram ? { diagram } : {}) }]),
      edges: [generalization],
    });

    const project = await createProject(uid("Plant"));
    await ok("PATCH", `/api/projects/${project.id}`, { referencedMetamodels: [metamodel.id] });
    const view = await createView(project.id, "Line");
    const plc = (id: string, label: string) => ({ id, type: "part", position: { x: 0, y: 0 }, data: { label, type: "PLC", typeId: typeId(ids.plc) } });
    const plcs = [plc(uid("plc-a"), "PLC 1"), plc(uid("plc-b"), "PLC 2")];
    await ok("POST", `/api/views/${view.id}/sync`, { nodes: plcs, edges: [] });
    return { metamodel, project, view, pattern, plcs, typeId, ids };
  }

  test("K1: a type names companion patterns; elements of specializing types bring them too", async () => {
    const { project, pattern, typeId, ids } = await icsSetup();
    const list = (await ok("GET", `/api/projects/${project.id}/companions`)) as Json[];
    assert.equal(list.length, 1);
    assert.equal(list[0].typeId, typeId(ids.plc));
    assert.equal(list[0].patternId, pattern.id);
    assert.equal(list[0].diagram, "Security");
    assert.equal(list[0].patternName, "ICS requirements");
  });

  test("K2: adding a companion puts it into its concern diagram, with the element in the slot", async () => {
    const { project, pattern, plcs } = await icsSetup();
    const res = await request("POST", `/api/nodes/${plcs[0].id}/companions/${pattern.id}`, { diagram: "Security" });
    assert.equal(res.status, 201, res.text);
    assert.equal(res.json.viewName, "Security");
    assert.equal(res.json.created, 2);
    const views = (await ok("GET", `/api/projects/${project.id}/views`)) as Json[];
    const security = views.find((v: Json) => v.name === "Security");
    const flow = (await ok("GET", `/api/views/${security.id}/flow`)) as Json;
    assert.deepEqual(flow.nodes.map((n: Json) => n.data.label).sort(), ["PLC 1", "SR 1.1 Human user identification", "Zone of PLC 1"]);
    assert.ok(flow.edges.every((e: Json) => e.target === plcs[0].id));
    // Adding it again for the same element is refused.
    const again = await request("POST", `/api/nodes/${plcs[0].id}/companions/${pattern.id}`, { diagram: "Security" });
    assert.equal(again.status, 409);
  });

  test("K3: a shared element is copied once per model; later inserts link to it", async () => {
    const { project, pattern, plcs } = await icsSetup();
    await ok("POST", `/api/nodes/${plcs[0].id}/companions/${pattern.id}`, { diagram: "Security" });
    const second = (await ok("POST", `/api/nodes/${plcs[1].id}/companions/${pattern.id}`, { diagram: "Security" })) as Json;
    assert.equal(second.created, 1);
    assert.equal(second.linked, 1);
    const views = (await ok("GET", `/api/projects/${project.id}/views`)) as Json[];
    const flow = (await ok("GET", `/api/views/${views.find((v: Json) => v.name === "Security").id}/flow`)) as Json;
    const requirement = flow.nodes.filter((n: Json) => n.data.label.startsWith("SR 1.1"));
    assert.equal(requirement.length, 1);
    assert.equal(flow.edges.filter((e: Json) => e.source === requirement[0].id).length, 2);
    // Per-element content is copied per PLC.
    assert.deepEqual(
      flow.nodes.filter((n: Json) => n.data.label.startsWith("Zone")).map((n: Json) => n.data.label).sort(),
      ["Zone of PLC 1", "Zone of PLC 2"],
    );
  });

  test("K6: update from pattern does not offer a shared element again to the inserts that link to it", async () => {
    const { project, pattern, plcs } = await icsSetup();
    await ok("POST", `/api/nodes/${plcs[0].id}/companions/${pattern.id}`, { diagram: "Security" });
    await ok("POST", `/api/nodes/${plcs[1].id}/companions/${pattern.id}`, { diagram: "Security" });
    const views = (await ok("GET", `/api/projects/${project.id}/views`)) as Json[];
    const security = views.find((v: Json) => v.name === "Security");
    const flow = (await ok("GET", `/api/views/${security.id}/flow`)) as Json;
    const res = await request("POST", `/api/views/${security.id}/patterns/${pattern.id}/changes`, {
      nodes: flow.nodes,
      edges: flow.edges,
    });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.insertions.length, 2);
    assert.deepEqual(res.json.insertions.flatMap((insertion: Json) => insertion.changes), []);
  });

  test("K4: inserting a pattern with shared elements into a diagram links to the model's element", async () => {
    const { project, view, pattern, plcs } = await icsSetup();
    await ok("POST", `/api/nodes/${plcs[0].id}/companions/${pattern.id}`, { diagram: "Security" });
    const res = await request("POST", `/api/views/${view.id}/patterns/${pattern.id}/instantiate`, {
      position: { x: 0, y: 0 },
      bindings: [{ slotId: pattern.slots[0].elementId, nodeId: plcs[1].id, type: "part", data: plcs[1].data }],
    });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.reused.length, 1);
    const linked = res.json.nodes.find((n: Json) => n.id === res.json.reused[0]);
    assert.equal(linked.data.label, "SR 1.1 Human user identification");
    void project;
  });

  test("K5: companions are added to stored elements of a fitting type only", async () => {
    const { pattern, project } = await icsSetup();
    assert.equal((await request("POST", `/api/nodes/not-saved/companions/${pattern.id}`, { diagram: "Security" })).status, 404);
    const other = await createView(project.id, "Other");
    await ok("POST", `/api/views/${other.id}/sync`, {
      nodes: [{ id: "plain-k5", type: "part", position: { x: 0, y: 0 }, data: { label: "Box", type: "Object" } }],
      edges: [],
    });
    assert.equal((await request("POST", `/api/nodes/plain-k5/companions/${pattern.id}`, { diagram: "Security" })).status, 400);
  });
});

describe("options in patterns (variability)", () => {
  const option = (id: string, label: string, link: string, x: number) => ({
    nodeId: id,
    type: "part",
    position: { x, y: -400 },
    data: { label, type: "Object", feature: { link } },
  });
  const content = (id: string, label: string, presence?: string, x = 0) => ({
    ...element(id, x, 0, { label }),
    ...(presence ? { data: { label, type: "Object", presence } } : {}),
  });

  /** "Joint": screwing or welding, optional quality check, manual screwing excludes the check. */
  async function joint(extraNodes: Json[] = []) {
    const project = await createProject(uid("Joint"));
    const view = await createView(project.id);
    const saved = await savePattern(project.id, {
      name: "Joint",
      nodes: [
        option("o-screw", "Screwing", "alternative", 0),
        option("o-weld", "Welding", "alternative", 200),
        option("o-check", "Quality check", "optional", 400),
        option("o-manual", "Manual", "optional", 0),
        content("housing", "Housing"),
        content("screwing", "Screwing step", "Screwing", 200),
        content("driver", "Electric screwdriver", "Screwing and not Manual", 400),
        content("welding", "Welding step", "Welding", 600),
        content("station", "Check station", '"Quality check"', 800),
        ...extraNodes,
      ],
      edges: [
        { source: "o-screw", target: "o-manual", edgeType: "association", data: {} },
        { source: "o-manual", target: "o-check", edgeType: "association", data: { label: "excludes" } },
        { source: "housing", target: "screwing", edgeType: "association", data: { label: "input" } },
        { source: "housing", target: "welding", edgeType: "association", data: { label: "input" } },
        { source: "station", target: "housing", edgeType: "association", data: { label: "checks", presence: "Welding" } },
      ],
    });
    assert.equal(saved.status, 201, saved.text);
    const pattern = (await patternsOf(project.id)).find((p: Json) => p.name === "Joint");
    return { project, view, pattern };
  }

  const insert = (viewId: number, patternId: number, configuration?: string[]) =>
    request("POST", `/api/views/${viewId}/patterns/${patternId}/instantiate`, { position: { x: 0, y: 0 }, configuration });
  const labels = (copy: Json) => copy.nodes.map((n: Json) => n.data.label).sort();

  test("V1: options are drawn in the pattern; the list shows its feature model; options are never copied", async () => {
    const { view, pattern } = await joint();
    assert.deepEqual(
      pattern.featureModel.features.map((f: Json) => [f.name, f.link, f.parent]).sort(),
      [
        ["Manual", "optional", "Screwing"],
        ["Quality check", "optional", null],
        ["Screwing", "alternative", null],
        ["Welding", "alternative", null],
      ],
    );
    assert.deepEqual(pattern.featureModel.constraints, [{ kind: "excludes", from: "Manual", to: "Quality check" }]);
    const res = await insert(view.id, pattern.id);
    assert.equal(res.status, 200, res.text);
    assert.ok(res.json.nodes.every((n: Json) => n.data.feature === undefined));
  });

  test("V2: without a choice, the starting configuration is used", async () => {
    const { view, pattern } = await joint();
    const res = await insert(view.id, pattern.id);
    assert.deepEqual(labels(res.json), ["Electric screwdriver", "Housing", "Screwing step"]);
  });

  test("V3: only what the chosen options keep is copied, with its relationships; copies carry no conditions", async () => {
    const { view, pattern } = await joint();
    const res = await insert(view.id, pattern.id, ["Welding", "Quality check"]);
    assert.equal(res.status, 200, res.text);
    assert.deepEqual(labels(res.json), ["Check station", "Housing", "Welding step"]);
    assert.deepEqual(res.json.edges.map((e: Json) => e.data.label).sort(), ["checks", "input"]);
    assert.ok([...res.json.nodes, ...res.json.edges].every((item: Json) => item.data.presence === undefined));
    assert.deepEqual(res.json.nodes[0].data.pattern.configuration, ["Welding", "Quality check"]);

    const manual = await insert(view.id, pattern.id, ["Screwing", "Manual"]);
    assert.deepEqual(labels(manual.json), ["Housing", "Screwing step"]);
  });

  test("V4: choices the feature model does not allow are refused", async () => {
    const { view, pattern } = await joint();
    const both = await insert(view.id, pattern.id, ["Screwing", "Welding"]);
    assert.equal(both.status, 400);
    assert.match(both.json.message, /exactly one of "Screwing", "Welding"/);
    const excluded = await insert(view.id, pattern.id, ["Screwing", "Manual", "Quality check"]);
    assert.match(excluded.json.message, /"Manual" excludes "Quality check"/);
    const orphan = await insert(view.id, pattern.id, ["Welding", "Manual"]);
    assert.match(orphan.json.message, /"Manual" needs "Screwing"/);
  });

  test("V5: a broken condition is named", async () => {
    const { view, pattern } = await joint([content("broken", "Fixture", "Welding and")]);
    const res = await insert(view.id, pattern.id, ["Welding"]);
    assert.equal(res.status, 400);
    assert.match(res.json.message, /Condition of "Fixture"/);
  });

  test("V6: update from pattern compares each insert with the pattern as configured for it", async () => {
    const { view, pattern } = await joint();
    const welded = (await insert(view.id, pattern.id, ["Welding"])).json;
    const screwed = (await insert(view.id, pattern.id, ["Screwing"])).json;
    const flow = (await ok("GET", `/api/views/${pattern.id}/flow`)) as Json;
    flow.nodes.find((n: Json) => n.data.label === "Welding step").data.label = "Laser welding step";
    flow.nodes.push({ id: "p-torque", type: "part", position: { x: 200, y: 200 }, data: { label: "Torque check", type: "Object", presence: "Screwing" } });
    const housing = flow.nodes.find((n: Json) => n.data.label === "Housing").id;
    flow.edges.push({ id: "p-checked", source: "p-torque", target: housing, edgeType: "association", data: { label: "checks", presence: "Screwing" } });
    await ok("POST", `/api/views/${pattern.id}/sync`, {
      nodes: flow.nodes.map((n: Json) => ({ id: n.id, type: n.type, position: n.position, data: n.data })),
      edges: flow.edges,
    });
    const res = await request("POST", `/api/views/${view.id}/patterns/${pattern.id}/changes`, {
      nodes: [...welded.nodes, ...screwed.nodes],
      edges: [...welded.edges, ...screwed.edges],
    });
    assert.equal(res.status, 200, res.text);
    const byInsertion = new Map(res.json.insertions.map((i: Json) => [i.insertionId, i.changes.map((c: Json) => `${c.action} ${c.label}`)]));
    assert.deepEqual(byInsertion.get(welded.nodes[0].data.pattern.insertionId), ["update Laser welding step"]);
    assert.deepEqual(byInsertion.get(screwed.nodes[0].data.pattern.insertionId), [
      "add Torque check",
      "add Torque check → Housing (checks)",
    ]);
    // What an update adds carries no condition, like what an insert copies (V3).
    const added = res.json.insertions.flatMap((i: Json) => i.changes).filter((c: Json) => c.action === "add");
    assert.deepEqual(added.map((c: Json) => (c.node ?? c.edge).data.presence), [undefined, undefined]);
  });

  test("V8: inserts with different options and their own shared elements are each reviewed once (#378)", async () => {
    const standard = { ...element("standard", 0, 400, { label: "Joint standard" }), data: { label: "Joint standard", type: "Object", shared: true } };
    const { view, pattern } = await joint([standard]);
    // Inserted before the model is saved, so each insert copies the shared element itself.
    const welded = (await insert(view.id, pattern.id, ["Welding"])).json;
    const screwed = (await insert(view.id, pattern.id, ["Screwing"])).json;
    const screwedManual = (await insert(view.id, pattern.id, ["Screwing", "Manual"])).json;
    for (const copy of [welded, screwed, screwedManual]) {
      assert.ok(copy.nodes.some((n: Json) => n.data.label === "Joint standard" && n.data.pattern.shared));
    }
    const flow = (await ok("GET", `/api/views/${pattern.id}/flow`)) as Json;
    flow.nodes.find((n: Json) => n.data.label === "Welding step").data.label = "Laser welding step";
    await ok("POST", `/api/views/${pattern.id}/sync`, {
      nodes: flow.nodes.map((n: Json) => ({ id: n.id, type: n.type, position: n.position, data: n.data })),
      edges: flow.edges,
    });
    const diagram = {
      nodes: [...welded.nodes, ...screwed.nodes, ...screwedManual.nodes],
      edges: [...welded.edges, ...screwed.edges, ...screwedManual.edges],
    };
    const idOf = (copy: Json) => copy.nodes[0].data.pattern.insertionId;
    const res = await request("POST", `/api/views/${view.id}/patterns/${pattern.id}/changes`, diagram);
    assert.equal(res.status, 200, res.text);
    const reviewed = res.json.insertions.map((i: Json) => i.insertionId);
    assert.deepEqual([...reviewed].sort(), [idOf(welded), idOf(screwed), idOf(screwedManual)].sort());
    const byInsertion = new Map(res.json.insertions.map((i: Json) => [i.insertionId, i.changes.map((c: Json) => `${c.action} ${c.label}`)]));
    assert.deepEqual(byInsertion.get(idOf(welded)), ["update Laser welding step"]);
    assert.deepEqual(byInsertion.get(idOf(screwed)), []);
    assert.deepEqual(byInsertion.get(idOf(screwedManual)), []);
    // Asking about one insert reviews that insert only.
    const one = await request("POST", `/api/views/${view.id}/patterns/${pattern.id}/changes`, { ...diagram, insertionIds: [idOf(screwed)] });
    assert.equal(one.status, 200, one.text);
    assert.deepEqual(one.json.insertions.map((i: Json) => [i.insertionId, i.changes.length]), [[idOf(screwed), 0]]);
  });

  test("V7: options set values and repeat elements; an unchanged pattern then offers no update (#134)", async () => {
    const mass = (value: string) => [{ id: "a-mass", name: "mass", type: "number", value, unit: "kg" }];
    const { view, pattern } = await joint([
      { ...element("frame", 0, 200, { label: "Frame" }), data: { label: "Frame", type: "Object", attributes: mass("10"), valuesByOption: "[mass] = 14 if Welding" } },
      { ...element("bolt", 200, 200, { label: "Bolt {n}" }), data: { label: "Bolt {n}", type: "Object", repeat: "4 if Screwing; 0" } },
    ]);
    const flow = (await ok("GET", `/api/views/${pattern.id}/flow`)) as Json;
    const idOf = (label: string) => flow.nodes.find((n: Json) => n.data.label === label).id;
    flow.edges.push({ id: `e-bolt-${pattern.id}`, source: idOf("Frame"), target: idOf("Bolt {n}"), edgeType: "association", data: { label: "held by" } });
    await ok("POST", `/api/views/${pattern.id}/sync`, {
      nodes: flow.nodes.map((n: Json) => ({ id: n.id, type: n.type, position: n.position, data: n.data })),
      edges: flow.edges,
    });
    const screwed = (await insert(view.id, pattern.id, ["Screwing"])).json;
    const bolts = screwed.nodes.filter((n: Json) => String(n.data.label).startsWith("Bolt"));
    assert.deepEqual(bolts.map((n: Json) => n.data.label).sort(), ["Bolt 1", "Bolt 2", "Bolt 3", "Bolt 4"]);
    assert.equal(screwed.edges.filter((e: Json) => e.data.label === "held by").length, 4);
    assert.ok(screwed.nodes.every((n: Json) => n.data.repeat === undefined && n.data.valuesByOption === undefined));
    assert.equal(screwed.nodes.find((n: Json) => n.data.label === "Frame").data.attributes[0].value, "10");
    const welded = (await insert(view.id, pattern.id, ["Welding"])).json;
    assert.equal(welded.nodes.find((n: Json) => n.data.label === "Frame").data.attributes[0].value, "14");
    assert.equal(welded.nodes.some((n: Json) => String(n.data.label).startsWith("Bolt")), false);
    // Each insert matches the pattern as configured for it.
    const res = await request("POST", `/api/views/${view.id}/patterns/${pattern.id}/changes`, {
      nodes: [...screwed.nodes, ...welded.nodes],
      edges: [...screwed.edges, ...welded.edges],
    });
    assert.equal(res.status, 200, res.text);
    assert.ok(res.json.insertions.every((i: Json) => i.changes.length === 0), JSON.stringify(res.json.insertions));
    // A broken setting is refused on insert, naming the element.
    flow.nodes.find((n: Json) => n.id === idOf("Bolt {n}")).data.repeat = "lots";
    await ok("POST", `/api/views/${pattern.id}/sync`, {
      nodes: flow.nodes.map((n: Json) => ({ id: n.id, type: n.type, position: n.position, data: n.data })),
      edges: flow.edges,
    });
    const broken = await insert(view.id, pattern.id, ["Screwing"]);
    assert.equal(broken.status, 400);
    assert.match(broken.json.message, /Repeat of "Bolt \{n\}": "lots" is not a count/);
  });
});

describe("blanks filled in on insert (V8, #379)", () => {
  test("V8: each insert keeps its answers, also when the pattern changes", async () => {
    const project = await ok("POST", "/api/projects", { name: `Tower ${Math.random()}`, projectType: "instance" });
    const view = await ok("POST", `/api/projects/${project.id}/views`, { name: "Tower" });
    const level = { id: "a-level", name: "level", type: "number", value: "" };
    await ok("POST", `/api/projects/${project.id}/patterns`, {
      name: "Storey",
      nodes: [
        { nodeId: "s", type: "part", position: { x: 0, y: 0 }, data: { label: "Storey {level}", type: "Object", attributes: [level], valuesByOption: "[level] = {level}" } },
        { nodeId: "a", type: "part", position: { x: 300, y: 0 }, data: { label: "Apartment {level}.{n}", type: "Object", repeat: "{apartments}" } },
      ],
      edges: [{ source: "s", target: "a", edgeType: "association", data: {} }],
    });
    const [pattern] = await ok("GET", `/api/projects/${project.id}/patterns`);
    assert.deepEqual(pattern.blanks, [{ name: "level", kind: "number" }, { name: "apartments", kind: "count" }]);
    const insert = (values: Record<string, string>) =>
      request("POST", `/api/views/${view.id}/patterns/${pattern.id}/instantiate`, { position: { x: 0, y: 0 }, values });
    const first = (await insert({ level: "1", apartments: "6", other: "x" })).json;
    const top = (await insert({ level: "18", apartments: "3" })).json;
    assert.equal(first.nodes.length, 7);
    assert.deepEqual(top.nodes.map((n: Json) => n.data.label).sort(), ["Apartment 18.1", "Apartment 18.2", "Apartment 18.3", "Storey 18"]);
    const storey = top.nodes.find((n: Json) => n.data.label === "Storey 18");
    assert.equal(storey.data.attributes[0].value, "18");
    assert.deepEqual(originOf(storey.data)?.values, { level: "18", apartments: "3" });
    assert.deepEqual(originOf(first.nodes[0].data)?.values, { level: "1", apartments: "6" });

    const changes = () =>
      ok("POST", `/api/views/${view.id}/patterns/${pattern.id}/changes`, { nodes: [...first.nodes, ...top.nodes], edges: [...first.edges, ...top.edges] });
    // Neither the three apartments fewer nor the level counts as a change.
    assert.deepEqual((await changes()).insertions.map((i: Json) => i.changes.length), [0, 0]);

    const flow = await ok("GET", `/api/views/${pattern.id}/flow`);
    flow.nodes.find((n: Json) => n.data.label === "Storey {level}").data.label = "Level {level}";
    await ok("POST", `/api/views/${pattern.id}/sync`, {
      nodes: flow.nodes.map((n: Json) => ({ id: n.id, type: n.type, position: n.position, data: n.data })),
      edges: flow.edges,
    });
    const offered = (await changes()).insertions.flatMap((i: Json) => i.changes.map((c: Json) => c.label));
    assert.deepEqual(offered.sort(), ["Level 1", "Level 18"]);

    const refused = await insert({ apartments: "2.5" });
    assert.equal(refused.status, 400);
    assert.match(refused.json.message, /"2\.5" is not a count/);
  });
});

describe("the first copy (F1 to F3, #536)", () => {
  const pairNodes = (ids: string[], data: Record<string, Json> = {}) =>
    ids.map((id, index) => ({ id, type: "part", position: { x: index * 300, y: 0 }, data: { label: id, type: "Object", ...data[id] } }));
  const save = async (projectId: number, name: string, nodes: Json[], edges: Json[]) =>
    ok("POST", `/api/projects/${projectId}/patterns`, {
      name,
      nodes: nodes.map(({ id, ...node }) => ({ ...node, nodeId: id })),
      edges,
    });
  const follows = (data: unknown) => originOf(data) !== null;
  /** Renames the pattern's first element and adds a flow meter to it. */
  const changePattern = async (patternId: number) => {
    const flow = await ok("GET", `/api/views/${patternId}/flow`);
    const meter = uid("meter");
    // By name: PostgreSQL may give the elements in any order.
    const pump = flow.nodes.find((node: Json) => node.data.label.includes("pump"));
    pump.data.label = "Renamed";
    await ok("POST", `/api/views/${patternId}/sync`, {
      nodes: [...flow.nodes, { id: meter, type: "part", position: { x: 0, y: 300 }, data: { label: "Flow meter", type: "Object" } }],
      edges: [...flow.edges, { id: uid("edge"), source: pump.id, target: meter, edgeType: "association", data: { label: "has" } }],
    });
  };

  test("F1: the saved elements follow the pattern like an insert", async () => {
    const project = await createProject("F1");
    const view = await createView(project.id);
    const [pump, motor] = [uid("pump"), uid("motor")];
    const drawn = { nodes: pairNodes([pump, motor]), edges: [{ id: uid("drives"), source: motor, target: pump, edgeType: "association", data: { label: "drives" } }] };
    const { origins } = await save(project.id, "Station", drawn.nodes, drawn.edges);
    const [pattern] = await patternsOf(project.id);
    const linked = asFirstCopy(drawn, origins, follows);
    assert.deepEqual([...linked.nodes, ...linked.edges].map((item) => originOf(item.data)?.patternId), [pattern.id, pattern.id, pattern.id]);
    assert.equal(new Set([...linked.nodes, ...linked.edges].map((item) => originOf(item.data)!.insertionId)).size, 1);

    // Stored and read again, an unchanged pattern offers nothing.
    await ok("POST", `/api/views/${view.id}/sync`, linked);
    const review = async () => {
      const flow = await ok("GET", `/api/views/${view.id}/flow`);
      return (await ok("POST", `/api/views/${view.id}/patterns/${pattern.id}/changes`, { nodes: flow.nodes, edges: flow.edges })).insertions as Json[];
    };
    assert.deepEqual((await review()).map((insertion) => insertion.changes), [[]]);

    await changePattern(pattern.id);
    const [insertion] = await review();
    assert.deepEqual(
      insertion.changes.map((change: Json) => [change.action, change.target, change.recommended]),
      [["update", "element", true], ["add", "element", true], ["add", "relationship", true]],
    );
  });

  test("F4: the first copy has a name like every other, and keeps it in an update", async () => {
    const project = await createProject("F4");
    const view = await createView(project.id);
    const [pump, motor] = [uid("pump"), uid("motor")];
    const drawn = { nodes: pairNodes([pump, motor], { [pump]: { label: "Pump North" }, [motor]: { label: "Motor North" } }), edges: [] };
    const { origins } = await ok("POST", `/api/projects/${project.id}/patterns`, {
      name: "Station",
      copyName: "North",
      nodes: drawn.nodes.map(({ id, ...node }) => ({ ...node, nodeId: id, data: { ...node.data, label: node.data.label.replace("North", "{name}") } })),
      edges: [],
    });
    const [pattern] = await patternsOf(project.id);
    assert.equal(pattern.asksForName, true);
    const linked = asFirstCopy(drawn, origins, follows);
    assert.deepEqual(linked.nodes.map((node) => originOf(node.data)?.name), ["North", "North"]);
    const review = async () =>
      (await ok("POST", `/api/views/${view.id}/patterns/${pattern.id}/changes`, { nodes: linked.nodes, edges: [] })).insertions[0];
    assert.deepEqual((await review()).changes, []);

    const flow = await ok("GET", `/api/views/${pattern.id}/flow`);
    await ok("POST", `/api/views/${pattern.id}/sync`, {
      nodes: [...flow.nodes, { id: uid("meter"), type: "part", position: { x: 0, y: 300 }, data: { label: "Flow meter {name}", type: "Object" } }],
      edges: flow.edges,
    });
    const after = await review();
    assert.equal(after.name, "North");
    assert.deepEqual(after.changes.map((change: Json) => [change.action, change.label]), [["add", "Flow meter North"]]);
  });

  test("F2: elements that follow another pattern keep it and stand in for their part", async () => {
    const project = await createProject("F2");
    const view = await createView(project.id);
    const [pump, motor, tank] = [uid("pump"), uid("motor"), uid("tank")];
    const edges = [
      { id: uid("drives"), source: motor, target: pump, edgeType: "association", data: { label: "drives" } },
      { id: uid("fills"), source: pump, target: tank, edgeType: "association", data: { label: "fills" } },
    ];
    const inner = { nodes: pairNodes([pump, motor]), edges: edges.slice(0, 1) };
    const first = asFirstCopy(inner, (await save(project.id, "Inner", inner.nodes, inner.edges)).origins, follows);
    const whole = { nodes: [...first.nodes, ...pairNodes([tank])], edges: [...first.edges, edges[1]] };
    const { origins } = await save(project.id, "Outer", whole.nodes, whole.edges);
    const linked = asFirstCopy(whole, origins, follows);
    const outer = (await patternsOf(project.id)).find((pattern) => pattern.name === "Outer")!;

    assert.deepEqual(linked.nodes.slice(0, 2), first.nodes);
    assert.deepEqual(linked.edges[0], first.edges[0]);
    assert.equal(originOf(linked.nodes[2].data)!.patternId, outer.id);
    assert.deepEqual(new Set(Object.values(originOf(linked.nodes[2].data)!.bound!)), new Set([pump, motor, edges[0].id]));

    const review = async () =>
      (await ok("POST", `/api/views/${view.id}/patterns/${outer.id}/changes`, { nodes: linked.nodes, edges: linked.edges })).insertions[0].changes as Json[];
    assert.deepEqual(await review(), []);
    // The pump was renamed in Outer: it follows Inner. The new flow meter still reaches it.
    await changePattern(outer.id);
    const changes = await review();
    assert.deepEqual(changes.map((change) => [change.action, change.target]), [["add", "element"], ["add", "relationship"]]);
    assert.ok([pump, motor, tank].includes(changes[1].edge.source));
  });
});
