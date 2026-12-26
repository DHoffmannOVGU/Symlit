import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import { calculatorFor } from "@shared/model-rules";
import { createApp } from "./app";
import type { AppConfig } from "./config";
import type { DatabaseHandle } from "./db";
import { projectRuleGraph } from "./services/model-validation";
import { storage } from "./storage";
import { createTestDatabase } from "./testing/test-db";

/*
 * The metamodel library (docs/decisions/metamodel-library.md). Ids in test
 * names (L1, L2, ...) refer to that list. Each library metamodel is verified
 * here: its example model imports, validates with only the issues it shows on
 * purpose, and its calculations give the values worked out by hand.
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
  return { status: response.status, json: text ? JSON.parse(text) : undefined, text };
}

async function ok(method: string, path: string, body?: unknown) {
  const res = await request(method, path, body);
  assert.ok(res.status < 300, `${method} ${path}: ${res.status} ${res.text}`);
  return res.json as Json;
}

/** Element name → attribute name → value, calculated as the editor does. */
async function calculatedValues(projectId: number) {
  const project = (await storage.getProject(projectId))!;
  const graph = await projectRuleGraph(project);
  const calculator = calculatorFor(graph);
  const values = new Map<string, Record<string, string>>();
  for (const element of graph.elements) {
    const calculated = calculator.calculatedValues(element.id);
    const named: Record<string, string> = {};
    for (const attribute of element.attributes ?? []) {
      if (calculated.has(attribute.id)) named[attribute.name] = calculated.get(attribute.id)!;
    }
    values.set(element.name ?? "", named);
  }
  return values;
}

async function issuesOf(projectId: number) {
  const { issues } = await ok("POST", `/api/projects/${projectId}/validate`);
  return (issues as Json[]).map((issue) => issue.message).sort();
}

describe("metamodel library", () => {
  test("L1: the library offers PPR, requirements and Process FMEA, with what each brings", async () => {
    const library = (await ok("GET", "/api/metamodel-library")) as Json[];
    assert.deepEqual(
      library.map((entry) => entry.id),
      ["library-ppr", "library-requirements", "library-process-fmea"],
    );
    const fmea = library.find((entry) => entry.id === "library-process-fmea");
    assert.equal(fmea.metamodelName, "Process FMEA");
    assert.equal(fmea.version, 1);
    assert.deepEqual(
      fmea.types.map((type: Json) => type.name),
      ["Process step", "Failure mode", "Effect", "Cause", "Control", "Recommended action"],
    );
    assert.deepEqual(fmea.types.find((type: Json) => type.name === "Cause").calculated, ["severity", "controls", "detection", "RPN"]);
    assert.ok(fmea.relationships.some((relationship: Json) => relationship.name === "caused by" && relationship.source === "Failure mode"));
    assert.ok(fmea.rules.includes("A high RPN needs an action"));
    assert.equal(fmea.example.name, "Cover assembly · Process FMEA");
  });

  test("L2: library entries are not offered among the project templates", async () => {
    const templates = (await ok("GET", "/api/project-templates")) as Json[];
    assert.ok(templates.every((template) => !template.id.startsWith("library-")));
  });

  test("L3/L4: a copy is the user's own metamodel, named as asked, and records where it came from", async () => {
    const before = ((await ok("GET", "/api/projects")) as Json[]).length;
    const copy = await ok("POST", "/api/metamodel-library/library-process-fmea/copies", { name: "Our FMEA" });
    assert.equal(copy.project.name, "Our FMEA");
    assert.equal(copy.project.projectType, "metamodel");
    assert.equal(copy.project.templateId, "library-process-fmea");
    assert.equal(copy.example, null);
    assert.equal(copy.firstViewProjectId, copy.project.id);
    assert.ok(copy.firstViewId);
    assert.equal(((await ok("GET", "/api/projects")) as Json[]).length, before + 1);

    // A second copy is a second, independent metamodel.
    const again = await ok("POST", "/api/metamodel-library/library-process-fmea/copies", {});
    assert.notEqual(again.project.id, copy.project.id);
    assert.equal(again.project.name, "Process FMEA");

    // Its rules came along, rewired to the copy's own types.
    const [types] = (await ok("GET", `/api/projects/${copy.project.id}/views`)) as Json[];
    const flow = await ok("GET", `/api/views/${types.id}/flow`);
    const ids = new Set(flow.nodes.map((node: Json) => node.id));
    assert.equal(flow.nodes.length, 6);
    assert.equal(types.modelRules.length, 4);
    for (const rule of types.modelRules) assert.ok(ids.has(rule.targetType.replace(/^node:/, "")), `${rule.name} targets ${rule.targetType}`);

    // Changing the copy changes nothing in the library or in other copies.
    await ok("DELETE", `/api/projects/${copy.project.id}`);
    const library = (await ok("GET", "/api/metamodel-library")) as Json[];
    assert.equal(library.find((entry) => entry.id === "library-process-fmea").types.length, 6);
    assert.equal(((await ok("GET", `/api/projects/${again.project.id}/views`)) as Json[]).length, 1);
  });

  test("L5: an unknown entry is refused and creates nothing", async () => {
    const before = ((await ok("GET", "/api/projects")) as Json[]).length;
    const res = await request("POST", "/api/metamodel-library/library-nothing/copies", {});
    assert.equal(res.status, 404);
    assert.equal(((await ok("GET", "/api/projects")) as Json[]).length, before);
  });

  test("L6: with the example, the example model is built on the copy", async () => {
    const copy = await ok("POST", "/api/metamodel-library/library-ppr/copies", { name: "Our PPR", withExample: true });
    assert.equal(copy.project.name, "Our PPR");
    assert.equal(copy.example.name, "Shelf bracket · Production");
    assert.deepEqual(copy.example.referencedMetamodels, [copy.project.id]);
    assert.equal(copy.example.templateId, "library-ppr");
    assert.equal(copy.firstViewProjectId, copy.example.id);
  });
});

describe("library metamodels are verified on their examples", () => {
  const copyWithExample = async (id: string) =>
    (await ok("POST", `/api/metamodel-library/${id}/copies`, { withExample: true })) as Json;

  test("V1 PPR: the metamodel is sound, the example validates clean and costs each step", async () => {
    const copy = await copyWithExample("library-ppr");
    assert.deepEqual(await issuesOf(copy.project.id), []);
    assert.deepEqual(await issuesOf(copy.example.id), []);
    const values = await calculatedValues(copy.example.id);
    // 40 s on the laser cutter at 90 EUR/h is 1 EUR.
    assert.deepEqual(values.get("Laser cutting"), { "hourly rate": "90", "cost per part": "1" });
    assert.deepEqual(values.get("Bending"), { "hourly rate": "60", "cost per part": "0.416667" });
    assert.deepEqual(values.get("Powder coating"), { "hourly rate": "72", "cost per part": "0.6" });
    assert.deepEqual(values.get("Laser cutter"), { "time per part": "40" });
    assert.deepEqual(values.get("Steel sheet"), { "made by": "0" });
    assert.deepEqual(values.get("Bracket"), { "made by": "1" });
    assert.deepEqual(values.get("Carries 5 kg"), { "satisfied by": "1" });
  });

  test("V2 Requirements: the example shows its gaps on purpose and works out where each requirement stands", async () => {
    const copy = await copyWithExample("library-requirements");
    assert.deepEqual(await issuesOf(copy.project.id), []);
    assert.deepEqual(await issuesOf(copy.example.id), [
      "Metamodel rule · A must requirement has a verification or a check: Front and rear lights are approved for road use: A must requirement without a verification or a check.",
      "Metamodel rule · Every need is refined: Park in a standard bike rack: No system requirement refines this need yet.",
      "Metamodel rule · Every requirement is allocated: Front and rear lights are approved for road use: No system element satisfies this requirement yet.",
    ]);
    const values = await calculatedValues(copy.example.id);
    const status = (name: string) => values.get(name)?.status;
    assert.equal(status("The cargo box carries a payload of at least 80 kg"), "verified");
    assert.equal(status("The loaded bike stops from 25 km/h within 5 m"), "in verification");
    assert.equal(status("The range with full payload is at least 60 km"), "failed");
    assert.equal(status("The battery charges from empty in 5 h or less"), "not verified");
    assert.equal(values.get("The continuous rated power is 250 W or less")?.check, "passed");
    assert.equal(status("Front and rear lights are approved for road use"), "not allocated");
    assert.equal(values.get("Carry two children safely")?.fulfilment, "50");
    assert.equal(values.get("Legal on public roads as a pedelec")?.fulfilment, "67");
  });

  test("V3 Process FMEA: the example flags its high RPNs and calculates severity, detection and the RPN", async () => {
    const copy = await copyWithExample("library-process-fmea");
    // Validate in a metamodel checks its rules against its own types too, where the
    // RPN has no inputs: one note, not a mistake in the metamodel.
    assert.deepEqual(await issuesOf(copy.project.id), [
      'High RPN: could not be checked for Cause: it reads "RPN" of Cause ("severity" of Effect has no value yet), which cannot be calculated. Give the missing value, or let the formula leave out related elements without one (`where [attribute] is set`).',
    ]);
    // Two causes reach an RPN of 100 without an action yet: the rule points them out.
    assert.deepEqual(await issuesOf(copy.example.id), [
      "Metamodel rule · A high RPN needs an action: Test pressure drifts low: The RPN is 100 or more and no action is planned.",
      "Metamodel rule · A high RPN needs an action: Worn bit: The RPN is 100 or more and no action is planned.",
    ]);
    const values = await calculatedValues(copy.example.id);
    // Worst effect 8 (housing leaks), occurrence 5, best control 4.
    assert.deepEqual(values.get("Placed by hand without a fixture"), { severity: "8", controls: "1", detection: "4", RPN: "160" });
    // Two controls: the better one (2) counts.
    assert.deepEqual(values.get("Wrong screwing program"), { severity: "9", controls: "2", detection: "2", RPN: "36" });
    // Nothing detects it: detection 10.
    assert.deepEqual(values.get("Screw starts cross-threaded"), { severity: "6", controls: "0", detection: "10", RPN: "240" });
    assert.deepEqual(values.get("Gasket twisted"), { severity: "8" });
  });
});
