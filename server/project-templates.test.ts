import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import type { ProjectFileInput } from "@shared/project-file";
import { createApp } from "./app";
import { LOCAL_USERNAME } from "./auth";
import type { AppConfig } from "./config";
import type { DatabaseHandle } from "./db";
import { importProjectFile } from "./services/project-import";
import { storage } from "./storage";
import { projectContent, storedProject } from "./testing/project-content";
import { readXlsx } from "./testing/read-xlsx";
import { createTestDatabase } from "./testing/test-db";

/*
 * Project templates and project files: the requirements in
 * docs/decisions/project-templates.md. Ids in test names (T1, F2, ...) refer
 * to that list.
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
let userId: number;

before(async () => {
  database = await createTestDatabase();
  const { httpServer } = await createApp(config, { requestLogging: false });
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
  closeServer = () => new Promise((resolve) => httpServer.close(() => resolve()));
  userId = (await storage.getOrCreateUser(LOCAL_USERNAME)).id;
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
  return { status: response.status, json: text ? JSON.parse(text) : undefined, text };
}

async function ok(method: string, path: string, body?: unknown) {
  const res = await request(method, path, body);
  assert.ok(res.status < 300, `${method} ${path}: ${res.status} ${res.text}`);
  return res.json as Json;
}

const projectCount = async () => ((await ok("GET", "/api/projects")) as Json[]).length;
const viewsOf = async (projectId: number) => (await ok("GET", `/api/projects/${projectId}/views`)) as Json[];
const flowOf = async (viewId: number) => (await ok("GET", `/api/views/${viewId}/flow`)) as Json;
const patternsOf = async (projectId: number) => (await ok("GET", `/api/projects/${projectId}/patterns`)) as Json[];

/** A metamodel with two types and a model typed by it, using ids from another database. */
function bundleFile(): ProjectFileInput {
  return {
    export: { version: 1 },
    project: {
      id: 20,
      name: "Fleet",
      projectType: "instance",
      referencedMetamodels: [10],
    },
    views: [
      {
        id: 200,
        name: "Overview",
        nodes: [
          {
            id: "drone",
            type: "part",
            position: { x: 0, y: 0 },
            // What a copy has to keep: a description, a style, a size, attributes with value, unit and metadata.
            data: {
              label: "Courier",
              typeId: "mm:10:t-drone",
              description: "Carries parcels up to 2 kg",
              color: "#0369a1",
              icon: "Plane",
              _nodeStyle: { width: 260, height: 140 },
              attributes: [
                { id: "a-range", name: "range", type: "number", value: "12", unit: "km", metadata: [{ key: "Source", value: "data sheet" }] },
                { id: "a-reach", name: "reach", type: "derived", formula: "[attr:a-range] / 2", value: "6", unit: "km" },
              ],
            },
          },
          { id: "battery", type: "part", position: { x: 300, y: 0 }, data: { label: "Pack", typeId: "mm:10:t-battery" } },
          // A metamodel element placed in the model's diagram.
          { id: "t-drone", projectId: 10, type: "partdef", position: { x: 0, y: 200 }, data: { label: "Drone" } },
        ],
        edges: [
          {
            id: "e1",
            source: "drone",
            target: "battery",
            edgeType: "composition",
            sourceHandle: "right",
            targetHandle: "left",
            data: {
              edgeType: "composition",
              label: "carries",
              multiplicity: "1..2",
              attributes: [{ id: "q", name: "quantity", type: "number", value: "2" }],
            },
          },
        ],
        modelRules: [
          {
            id: "r1",
            name: "Drones need a name",
            enabled: true,
            targetType: "mm:10:t-drone",
            condition: { kind: "comparison", source: "connected", targetType: "mm:10:t-battery", field: "name", operator: "missing" },
            outcome: { kind: "issue", severity: "warning" },
          } as Json,
        ],
      },
      {
        id: 201,
        name: "Battery detail",
        // The same element in a second diagram.
        nodes: [{ id: "battery", type: "part", position: { x: 50, y: 50 }, data: { label: "Pack", typeId: "mm:10:t-battery" } }],
        edges: [],
      },
    ],
    referencedMetamodels: [
      {
        project: { id: 10, name: "Fleet types", projectType: "metamodel", referencedMetamodels: [] },
        views: [
          {
            id: 100,
            name: "Types",
            nodes: [
              { id: "t-drone", type: "partdef", position: { x: 0, y: 0 }, data: { label: "Drone" } },
              { id: "t-battery", type: "partdef", position: { x: 300, y: 0 }, data: { label: "Battery" } },
            ],
            edges: [{ id: "te", source: "t-drone", target: "t-battery", edgeType: "composition" }],
          },
        ],
        patterns: [
          {
            id: 110,
            name: "Drone kit",
            nodes: [{ id: "p-drone", type: "part", position: { x: 0, y: 0 }, data: { label: "Kit drone", typeId: "mm:10:t-drone" } }],
            edges: [],
          },
        ],
      },
    ],
  };
}

describe("built-in project templates", () => {
  test("T1: listed templates are offered with what they create; the tutorial's is not listed", async () => {
    const templates = (await ok("GET", "/api/project-templates")) as Json[];
    const ids = templates.map((t) => t.id);
    assert.deepEqual(ids, ["requirements-baseline", "requirements-fulfilment", "process-fmea"]);
    const baseline = templates.find((t) => t.id === "requirements-baseline");
    assert.equal(baseline.projectType, "metamodel");
    assert.equal(baseline.projectName, "Requirements Baseline");
    assert.deepEqual(baseline.includedMetamodels, []);
    const fmea = templates.find((t) => t.id === "process-fmea");
    assert.equal(fmea.projectType, "instance");
    assert.equal(fmea.includedMetamodels.length, 1);
  });

  test("T2/T3: creating from a template creates fresh projects each time and records the template", async () => {
    const first = await ok("POST", "/api/project-templates/requirements-baseline/projects", {});
    const second = await ok("POST", "/api/project-templates/requirements-baseline/projects", { name: "My requirements" });
    assert.notEqual(first.project.id, second.project.id);
    assert.equal(first.project.templateId, "requirements-baseline");
    assert.equal(second.project.name, "My requirements");
    const a = await flowOf(first.firstViewId);
    const b = await flowOf(second.firstViewId);
    assert.equal(a.nodes.length, 3);
    assert.equal(a.edges.length, 2);
    const shared = a.nodes.filter((n: Json) => b.nodes.some((m: Json) => m.id === n.id));
    assert.equal(shared.length, 0, "every creation has its own elements");
  });

  test("T3b: an untouched template passes Validate but for what its example shows, also in a new diagram (#488, #498)", async () => {
    for (const { id } of (await ok("GET", "/api/project-templates")) as Json[]) {
      const { project, projects } = await ok("POST", `/api/project-templates/${id}/projects`, {});
      for (const created of projects ?? [project]) {
        const { issues } = await ok("POST", `/api/projects/${created.id}/validate`);
        assert.ok(!issues.some((issue: Json) => /unknown kind|checks nothing/.test(issue.message)), `${id}: ${JSON.stringify(issues)}`);
      }
      // Rules that every diagram repeats would not hold in the next one: they belong to the metamodel.
      const names = (await viewsOf(project.id)).flatMap((view) => (view.modelRules ?? []).map((rule: Json) => rule.name));
      assert.equal(new Set(names).size, names.length, `${id} repeats rules in its diagrams`);
    }
  });

  test("T3c: the issues of each diagram are counted, as someone who opens it would see them (#486)", async () => {
    const { project } = await ok("POST", "/api/project-templates/requirements-fulfilment/projects", {});
    const counts = (await ok("GET", `/api/projects/${project.id}/diagram-issues`)) as Json[];
    assert.deepEqual(counts.map(({ name }) => name), (await viewsOf(project.id)).map((view) => view.name));
    for (const { viewId, issues } of counts) {
      assert.equal(issues, (await ok("POST", `/api/views/${viewId}/validate`)).issues.length);
    }
    assert.ok(counts.some(({ issues }) => issues === 0) && counts.some(({ issues }) => issues > 0));
    assert.equal((await request("GET", "/api/projects/999999/diagram-issues")).status, 404);
  });

  test("T4: a metamodel template keeps its setup unless one is chosen", async () => {
    const plain = await ok("POST", "/api/project-templates/requirements-baseline/projects", {});
    assert.equal(plain.project.projectType, "metamodel");
    assert.equal(plain.project.metamodelSetup.purpose, "requirements");
    const custom = await ok("POST", "/api/project-templates/requirements-baseline/projects", {
      description: "Ours",
      metamodelSetup: { version: 1, purpose: "custom", description: "", nodeTypes: ["partdef"], relationTypes: [] },
    });
    assert.equal(custom.project.description, "Ours");
    assert.equal(custom.project.metamodelSetup.purpose, "custom");
  });

  test("T5: the tutorial is a template bundle: a metamodel and a model typed by it", async () => {
    const tutorial = await ok("POST", "/api/tutorial");
    assert.equal(tutorial.metamodel.templateId, "tutorial");
    assert.equal(tutorial.instance.templateId, "tutorial");
    assert.deepEqual(tutorial.instance.referencedMetamodels, [tutorial.metamodel.id]);
    const { issues } = await ok("POST", `/api/views/${tutorial.instanceViewId}/validate`);
    assert.ok(
      !issues.some((issue: Json) => /missing type|no type/.test(issue.message)),
      "every element of the model has a type from the new metamodel",
    );
    await ok("DELETE", "/api/tutorial");
  });

  test("T6: an unknown template is a 404 and creates nothing", async () => {
    const before = await projectCount();
    assert.equal((await request("POST", "/api/project-templates/nope/projects", {})).status, 404);
    assert.equal(await projectCount(), before);
  });
});

describe("importing a project file", () => {
  test("F1: every project of the bundle is created, with references rewired", async () => {
    const result = await importProjectFile(bundleFile(), { userId, templateId: "fleet" });
    const metamodel = result.projects.get(10)!;
    const model = result.projects.get(20)!;
    assert.equal(result.project.id, model.id, "the main project is the file's project");
    assert.deepEqual(model.referencedMetamodels, [metamodel.id]);
    assert.equal(metamodel.templateId, "fleet");
    assert.equal(model.templateId, "fleet");

    const types = await flowOf(result.firstViewIds.get(10)!);
    const typeIdOf = (label: string) => `mm:${metamodel.id}:${types.nodes.find((n: Json) => n.data.label === label).id}`;
    const overview = await flowOf(result.firstViewId!);
    const courier = overview.nodes.find((n: Json) => n.data.label === "Courier");
    assert.equal(courier.data.typeId, typeIdOf("Drone"));
    assert.ok(!overview.nodes.some((n: Json) => n.id === "drone"), "ids are fresh");

    // F2: the metamodel element shown in the model's diagram is the new metamodel's element.
    const placedType = overview.nodes.find((n: Json) => n.data.label === "Drone");
    assert.equal(placedType.projectId, metamodel.id);
    assert.equal(`mm:${metamodel.id}:${placedType.id}`, typeIdOf("Drone"));

    // F3: model rules point at the new types.
    const [view] = (await viewsOf(model.id)).filter((v) => v.name === "Overview");
    assert.equal(view.modelRules[0].targetType, typeIdOf("Drone"));
    assert.equal(view.modelRules[0].condition.targetType, typeIdOf("Battery"));

    const { issues } = await ok("POST", `/api/views/${result.firstViewId}/validate`);
    assert.ok(!issues.some((issue: Json) => /missing type/.test(issue.message)), JSON.stringify(issues));
  });

  test("F4: an element shown in several diagrams stays one element", async () => {
    const result = await importProjectFile(bundleFile(), { userId });
    const model = result.projects.get(20)!;
    const [overview, detail] = (await viewsOf(model.id)).sort((a, b) => a.id - b.id);
    const pack = (await flowOf(overview.id)).nodes.find((n: Json) => n.data.label === "Pack");
    const packInDetail = (await flowOf(detail.id)).nodes[0];
    assert.equal(packInDetail.id, pack.id);
    assert.deepEqual(packInDetail.position, { x: 50, y: 50 }, "each diagram keeps its own position");
  });

  test("F5: patterns come along, also those of metamodels", async () => {
    const result = await importProjectFile(bundleFile(), { userId });
    const metamodel = result.projects.get(10)!;
    const listed = await patternsOf(result.project.id);
    assert.deepEqual(listed.map((p) => [p.name, p.projectName]), [["Drone kit", "Fleet types"]]);
    const kit = (await flowOf(listed[0].id)).nodes[0];
    assert.match(kit.data.typeId, new RegExp(`^mm:${metamodel.id}:`));
  });

  test("F6: copies of a pattern keep pointing at the imported pattern", async () => {
    const file = bundleFile() as Json;
    file.views[0].nodes[0].data.pattern = { patternId: 110, projectId: 10, elementId: "p-drone", insertionId: "i1" };
    file.views[0].nodes[1].data.pattern = { patternId: 999, projectId: 77, elementId: "x", insertionId: "i2" };
    const result = await importProjectFile(file, { userId });
    const [kit] = await patternsOf(result.project.id);
    const kitElement = (await flowOf(kit.id)).nodes[0];
    const overview = await flowOf(result.firstViewId!);
    const courier = overview.nodes.find((n: Json) => n.data.label === "Courier");
    assert.deepEqual(courier.data.pattern, {
      patternId: kit.id,
      projectId: result.projects.get(10)!.id,
      elementId: kitElement.id,
      insertionId: "i1",
    });
    const pack = overview.nodes.find((n: Json) => n.data.label === "Pack");
    assert.equal(pack.data.pattern, undefined, "origins outside the file are dropped");
  });

  test("an element imported without its type's attributes gets them, from supertypes too (#52)", async () => {
    const file = bundleFile() as Json;
    const types = file.referencedMetamodels[0].views[0];
    types.nodes.push({ id: "t-vehicle", type: "partdef", position: { x: 0, y: 300 }, data: { label: "Vehicle", attributes: [
      { id: "a-mass", name: "mass", type: "number", value: "", unit: "kg" },
      { id: "a-colour", name: "colour", type: "string", value: "white" },
    ] } });
    types.nodes[0].data.attributes = [{ id: "a-range", name: "range", type: "number", value: "", unit: "km" }];
    types.edges.push({ id: "spec", source: "t-drone", target: "t-vehicle", edgeType: "generalization" });
    // The courier has its mass (under its own id) but neither range nor colour.
    file.views[0].nodes[0].data.attributes = [{ id: "own-mass", name: "Mass", type: "number", value: "4", unit: "kg" }];
    const result = await importProjectFile(file, { userId });
    const metamodel = result.projects.get(10)!;
    const typeIds = new Map((await flowOf(result.firstViewIds.get(10)!)).nodes.map((n: Json) => [n.data.label, `mm:${metamodel.id}:${n.id}`]));
    const courier = (await flowOf(result.firstViewId!)).nodes.find((n: Json) => n.data.label === "Courier");
    assert.deepEqual(
      courier.data.attributes.map((a: Json) => [a.name, a.value, a.inheritedFrom?.nodeId ?? null]),
      [
        // Tied to the type's by its name, so that it follows the type's later changes (#308).
        ["Mass", "4", typeIds.get("Vehicle")],
        ["range", "", typeIds.get("Drone")],
        ["colour", "white", typeIds.get("Vehicle")],
      ],
    );
  });

  test("F7: a broken file is refused as a whole", async () => {
    const before = await projectCount();
    const missingMetamodel = bundleFile() as Json;
    delete missingMetamodel.referencedMetamodels;
    await assert.rejects(importProjectFile(missingMetamodel, { userId }), /not in the file/);

    const danglingRelationship = bundleFile() as Json;
    danglingRelationship.views[1].edges = [{ source: "battery", target: "drone" }];
    await assert.rejects(importProjectFile(danglingRelationship, { userId }), /outside the diagram/);

    await assert.rejects(importProjectFile({ export: { version: 2 } }, { userId }), /Not a valid project file/);
    assert.equal(await projectCount(), before, "nothing was saved");
  });

  test("F8: an export with its metamodels and patterns imports back to the same model", async () => {
    const original = await importProjectFile(bundleFile(), { userId });
    const exported = await ok("POST", `/api/projects/${original.project.id}/export`, {
      includeReferencedMetamodels: true,
      includePatterns: true,
    });
    // The import kept what the file says about an element and a relationship, word for word.
    const fileView = bundleFile().views[0];
    const overview = await flowOf(original.firstViewId!);
    const courier = overview.nodes.find((n: Json) => n.data.label === "Courier");
    assert.deepEqual({ ...courier.data, typeId: "mm:10:t-drone" }, fileView.nodes[0].data);
    assert.deepEqual(courier.position, fileView.nodes[0].position);
    assert.deepEqual(overview.edges[0].data, fileView.edges[0].data);
    const copy = await importProjectFile(exported, { userId });
    // The copy holds what the original holds, in the model and in its metamodel: every element, value,
    // relationship, rule and pattern.
    const stored = (projectId: number) => storedProject((path) => ok("GET", path), projectId, { withMetamodels: true });
    assert.deepEqual(projectContent(await stored(copy.project.id)), projectContent(await stored(original.project.id)));
    assert.equal(copy.projects.size, 2);
    assert.deepEqual((await patternsOf(copy.project.id)).map((p) => p.name), ["Drone kit"]);
    const { issues } = await ok("POST", `/api/views/${copy.firstViewId}/validate`);
    assert.ok(!issues.some((issue: Json) => /missing type/.test(issue.message)), JSON.stringify(issues));
  });
});

describe("duplicating a project", () => {
  test("D1: the copy has the same content with fresh ids and keeps using the same metamodels", async () => {
    const original = await importProjectFile(bundleFile(), { userId, templateId: "fleet" });
    const metamodel = original.projects.get(10)!;
    await ok("POST", `/api/projects/${original.project.id}/patterns`, {
      name: "Own pattern",
      nodes: [{ nodeId: "x", type: "part", position: { x: 0, y: 0 }, data: { label: "X" } }],
      edges: [],
    });
    const before = await projectCount();

    const copy = await ok("POST", `/api/projects/${original.project.id}/duplicate`, {});
    assert.equal(await projectCount(), before + 1, "only the model is copied, not its metamodel");
    assert.equal(copy.project.name, "Copy of Fleet");
    assert.equal(copy.project.templateId, null, "a copy is not linked to the template");
    assert.deepEqual(copy.project.referencedMetamodels, [metamodel.id]);

    // The copy holds what the original holds (its name aside): every element, value, relationship, rule and pattern.
    const contentOf = async (projectId: number) =>
      projectContent(await storedProject((path) => ok("GET", path), projectId), { names: false });
    assert.deepEqual(await contentOf(copy.project.id), await contentOf(original.project.id));

    const originalFlow = await flowOf(original.firstViewId!);
    const copyFlow = await flowOf(copy.firstViewId);
    const ownIds = (flow: Json) => flow.nodes.filter((n: Json) => n.projectId !== metamodel.id).map((n: Json) => n.id);
    assert.equal(ownIds(copyFlow).filter((id: string) => ownIds(originalFlow).includes(id)).length, 0, "own elements are new");
    const placedType = (flow: Json) => flow.nodes.find((n: Json) => n.projectId === metamodel.id).id;
    assert.equal(placedType(copyFlow), placedType(originalFlow), "the metamodel's element is the same element");
    const typeOf = (flow: Json) => flow.nodes.find((n: Json) => n.data.label === "Courier").data.typeId;
    assert.equal(typeOf(copyFlow), typeOf(originalFlow), "types still point at the same metamodel");

    const patterns = (await patternsOf(copy.project.id)).filter((p) => p.ownedByProject).map((p) => p.name);
    assert.deepEqual(patterns, ["Own pattern"]);

    // Editing the copy leaves the original alone.
    await ok("DELETE", `/api/projects/${copy.project.id}`);
    assert.equal((await flowOf(original.firstViewId!)).nodes.length, originalFlow.nodes.length);
  });

  test("D2: a project that does not exist cannot be duplicated", async () => {
    assert.equal((await request("POST", "/api/projects/999999/duplicate", {})).status, 404);
  });
});

describe("sheets", () => {
  test("S1: a model shows the sheets of its metamodel, filled in over all its diagrams, also as Excel", async () => {
    const created = await ok("POST", "/api/project-templates/process-fmea/projects", {});
    const modelId = created.project.id as number;
    const sheets = (await ok("GET", `/api/projects/${modelId}/sheets`)) as Json[];
    assert.deepEqual(sheets.map((sheet) => [sheet.name, sheet.projectName, sheet.own]), [["Process FMEA", "Process FMEA types", false]]);

    const table = await ok("GET", `/api/projects/${modelId}/sheets/${sheets[0].id}`);
    assert.deepEqual(table.problems, []);
    assert.equal(table.rows.length, 11);
    const column = (name: string) => table.columns.findIndex((entry: Json) => entry.header === name);
    // Three diagrams, one sheet: every process step has its rows.
    assert.deepEqual(
      table.rows.flatMap((row: Json[]) => (row[column("Process step")] ? [[row[column("Process step")].text, row[column("Process step")].rowSpan]] : [])),
      [["10 Place gasket", 3], ["20 Screw cover", 5], ["30 Leak test", 3]],
    );
    const worn = table.rows.find((row: Json[]) => row[column("Cause")]?.text === "Worn bit");
    assert.equal(worn[column("RPN")].number, 108);
    // Action priority from the AP table, not from the RPN: the highest RPN (240) is only medium (#222).
    assert.equal(worn[column("AP")].text, "H");
    const crossThreaded = table.rows.find((row: Json[]) => row[column("Cause")]?.text === "Screw starts cross-threaded");
    assert.equal(crossThreaded[column("RPN")].number, 240);
    assert.equal(crossThreaded[column("AP")].text, "M");

    const response = await fetch(`${baseUrl}/api/projects/${modelId}/sheets/${sheets[0].id}/xlsx`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-disposition") ?? "", /cover-assembly-process-fmea-process-fmea\.xlsx/);
    const worksheet = readXlsx(await response.arrayBuffer());
    assert.equal(worksheet.name, "Process FMEA");
    assert.equal(worksheet.rowCount, 12);
    assert.equal(worksheet.cells.get("A1"), "Process step");
    assert.equal(worksheet.cells.get("A2"), "10 Place gasket");
    // The step's cell covers its three rows; the RPN is a number.
    assert.ok(worksheet.merges.includes("A2:A4"));
    assert.equal(worksheet.cells.has("A4"), false);
    const rpnCell = [...worksheet.cells].find(([, value]) => value === "RPN")![0];
    assert.equal(typeof worksheet.cells.get(rpnCell.replace(/1$/, "2")), "number");

    assert.equal((await request("GET", `/api/projects/${modelId}/sheets/nope`)).status, 404);
  });

  test("S2: sheets are saved with the project and come along in a project file", async () => {
    const metamodel = await ok("POST", "/api/projects", { name: "Sheet types", projectType: "metamodel" });
    const sheet = {
      id: "parts1",
      name: "Parts",
      levels: [{ type: "Part", columns: [{ header: "Part", value: "name" }] }],
    };
    const updated = await ok("PATCH", `/api/projects/${metamodel.id}`, { sheets: [sheet] });
    assert.equal(updated.sheets[0].name, "Parts");
    // A level after the first needs its relationship.
    const refused = await request("PATCH", `/api/projects/${metamodel.id}`, {
      sheets: [{ ...sheet, levels: [...sheet.levels, { type: "Part", columns: [] }] }],
    });
    assert.equal(refused.status, 400);

    const exported = await ok("POST", `/api/projects/${metamodel.id}/export`, {});
    const copy = await importProjectFile(exported, { userId });
    assert.deepEqual((await ok("GET", `/api/projects/${copy.project.id}/sheets`)).map((entry: Json) => entry.name), ["Parts"]);
  });
});
