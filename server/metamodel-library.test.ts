import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import { calculatorFor } from "@shared/model-rules";
import { createApp } from "./app";
import type { AppConfig } from "./config";
import type { DatabaseHandle } from "./db";
import { projectRuleGraph } from "./services/model-validation";
import { layoutDiagram, metamodelFacts } from "./services/view-layout";
import { storage } from "./storage";
import { readXlsx } from "./testing/read-xlsx";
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
  test("L1: the library offers PPR, requirements, Process FMEA and the fault tree, with what each brings", async () => {
    const library = (await ok("GET", "/api/metamodel-library")) as Json[];
    assert.deepEqual(
      library.map((entry) => entry.id),
      ["library-ppr", "library-requirements", "library-process-fmea", "library-fault-tree"],
    );
    const fmea = library.find((entry) => entry.id === "library-process-fmea");
    assert.equal(fmea.metamodelName, "Process FMEA");
    assert.equal(fmea.version, 2);
    assert.deepEqual(
      fmea.types.map((type: Json) => type.name),
      ["Process step", "Failure mode", "Effect", "Cause", "Control", "Recommended action"],
    );
    assert.deepEqual(fmea.types.find((type: Json) => type.name === "Cause").calculated, ["severity", "controls", "detection", "RPN", "AP"]);
    assert.ok(fmea.relationships.some((relationship: Json) => relationship.name === "caused by" && relationship.source === "Failure mode"));
    assert.ok(fmea.rules.includes("A high RPN needs an action"));
    assert.equal(fmea.example.name, "Cover assembly · Process FMEA");
    assert.deepEqual(library.map((entry) => entry.sheets), [
      [],
      ["Requirements fulfilment", "Allocation by element", "Requirements"],
      ["Process FMEA"],
      ["What to improve first", "Gates"],
    ]);
  });

  test("L2: the library is the one place: there is no list of templates beside it (#514)", async () => {
    assert.equal((await request("GET", "/api/project-templates")).status, 404);
    assert.equal((await request("POST", "/api/project-templates/process-fmea/projects", {})).status, 404);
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
    assert.deepEqual(await issuesOf(copy.project.id), []);
    // Two causes reach an RPN of 100 without an action yet: the rule points them out.
    assert.deepEqual(await issuesOf(copy.example.id), [
      "Metamodel rule · A high RPN needs an action: Test pressure drifts low: The RPN is 100 or more and no action is planned.",
      "Metamodel rule · A high RPN needs an action: Worn bit: The RPN is 100 or more and no action is planned.",
    ]);
    const values = await calculatedValues(copy.example.id);
    // Worst effect 8 (housing leaks), occurrence 5, best control 4.
    assert.deepEqual(values.get("Placed by hand without a fixture"), { severity: "8", controls: "1", detection: "4", RPN: "160", AP: "M" });
    // Two controls: the better one (2) counts.
    assert.deepEqual(values.get("Wrong screwing program"), { severity: "9", controls: "2", detection: "2", RPN: "36", AP: "L" });
    // Nothing detects it: detection 10.
    assert.deepEqual(values.get("Screw starts cross-threaded"), { severity: "6", controls: "0", detection: "10", RPN: "240", AP: "M" });
    assert.deepEqual(values.get("Gasket twisted"), { severity: "8" });
  });

  /** Probability that `fails` holds, over every combination of the basic events: no gate formulas. */
  function enumerated(probabilities: number[], fails: (down: boolean[]) => boolean) {
    let total = 0;
    for (let state = 0; state < 2 ** probabilities.length; state += 1) {
      const down = probabilities.map((_, index) => Boolean(state & (1 << index)));
      if (fails(down)) total += probabilities.reduce((share, p, index) => share * (down[index] ? p : 1 - p), 1);
    }
    return total;
  }
  const near = (actual: string | undefined, expected: number, what: string) =>
    assert.ok(Math.abs(Number(actual) - expected) <= Math.abs(expected) * 1e-5, `${what}: ${actual} instead of ${expected}`);

  test("V10 Fault tree: its lines have no arrow heads and models leave has input off them, also when laid out", async () => {
    const copy = await copyWithExample("library-fault-tree");
    const [types] = await storage.getViews(copy.project.id);
    const relation = (await storage.getFlow(types.id)).edges.find((edge) => (edge.data as { label?: string }).label === "has input")!;
    assert.deepEqual((relation.data as { notation?: unknown }).notation, { target: "none", hideName: true });
    const facts = await metamodelFacts(copy.example.id);
    assert.deepEqual([...facts.hiddenNames.keys()], [relation.id]);
    const [tree] = await storage.getViews(copy.example.id);
    const flow = await storage.getFlow(tree.id);
    const labels = async (hiddenNames?: typeof facts.hiddenNames) => (await layoutDiagram(flow.nodes, flow.edges, { hiddenNames })).edges.filter((edge) => edge.route?.label).length;
    assert.ok((await labels(facts.hiddenNames)) < (await labels()), "no room is kept for a name that is not shown");
  });

  test("V7 Fault tree: gates, contributions and single failures agree with a published example and with counting every case", async () => {
    const copy = await copyWithExample("library-fault-tree");
    assert.deepEqual(await issuesOf(copy.project.id), []);
    assert.deepEqual(await issuesOf(copy.example.id), [
      "Metamodel rule · No fault is more probable than allowed: Pump does not stop at high level: It is more probable than allowed.",
    ]);
    const values = await calculatedValues(copy.example.id);
    const value = (name: string, attribute: string) => values.get(name)?.[attribute];

    // Jahanian, arXiv:2507.05509, sections 3.1 and 5.1: q of each basic event and of the top event, in four digits.
    const published: Array<[string, string]> = [
      ["Sensor S1 does not respond", "8.759e-4"],
      ["Logic solver L1 fails", "5.600e-4"],
      ["Relay R1 fails", "4.800e-7"],
      ["Valve V1 does not close", "6.553e-3"],
      ["Safety function does not act", "4.497e-5"],
    ];
    for (const [name, q] of published) assert.equal(Number(value(name, "probability")).toExponential(3), q, name);

    // Both trees again, by adding up every combination of failures.
    const trees = [
      {
        top: "Safety function does not act",
        events: [
          "Sensor S1 does not respond", "Sensor S2 does not respond", "Logic solver L1 fails", "Sensor S3 does not respond",
          "Relay R1 fails", "Valve V1 does not close", "Valve V2 does not close",
        ],
        fails: ([s1, s2, l1, s3, r1, v1, v2]: boolean[]) => ((s1 || s2 || l1) && (s3 || r1)) || (v1 && v2),
      },
      {
        top: "Pump does not stop at high level",
        events: [
          "Level switch A stuck", "Level switch B stuck", "Level switch C stuck",
          "Controller fails", "Cable to the contactor breaks", "Contactor welded",
        ],
        fails: ([a, b, c, controller, cable, contactor]: boolean[]) =>
          Number(a) + Number(b) + Number(c) >= 2 || controller || cable || contactor,
      },
    ];
    for (const { top, events, fails } of trees) {
      const probabilities = events.map((event) => Number(value(event, "probability")));
      const all = enumerated(probabilities, fails);
      near(value(top, "probability"), all, top);
      assert.equal(value(top, "contribution"), "100");
      events.forEach((event, index) => {
        // What is left when this event never happens.
        const without = enumerated(probabilities.map((p, other) => (other === index ? 0 : p)), fails);
        // The values read here are rounded to six digits, which a difference of two of them feels.
        assert.ok(Math.abs(Number(value(event, "contribution")) - (100 * (all - without)) / all) < 1e-3, `${event}: ${value(event, "contribution")}`);
        assert.equal(value(event, "single failure"), fails(events.map((_, other) => other === index)) ? "yes" : "no", event);
      });
    }
    // 1e-8 per hour over 87600 hours, and three switches of which two must be stuck: 3p² - 2p³.
    near(value("Cable to the contactor breaks", "probability"), 1 - Math.exp(-8.76e-4), "cable");
    const p = Number(value("Level switch A stuck", "probability"));
    near(value("High level not detected", "probability"), 3 * p ** 2 - 2 * p ** 3, "2 of 3");
    // Two of the three level switches are marked as occurred: the vote and the top event follow, the other tree does not.
    assert.equal(value("High level not detected", "occurred"), "yes");
    assert.equal(value("Pump does not stop at high level", "occurred"), "yes");
    assert.equal(value("Safety function does not act", "occurred"), "no");
    // Drawn in the notation of fault trees, with symbols the metamodel brings along.
    const symbols = new Set(((await storage.getProject(copy.project.id))!.symbols as Json[]).map((symbol) => `custom:${symbol.id}`));
    const [view] = (await ok("GET", `/api/projects/${copy.example.id}/views`)) as Json[];
    for (const node of (await ok("GET", `/api/views/${view.id}/flow`)).nodes) {
      if (node.data.type !== "Component") assert.ok(node.data.shape === "symbol-under-name" && symbols.has(node.data.icon), node.data.label);
    }
    assert.equal(value("Cable", "largest contribution"), value("Cable to the contactor breaks", "contribution"));
  });

  test("V8 Fault tree: it says where its probabilities would not be right", async () => {
    const { example } = await copyWithExample("library-fault-tree");
    const views = (await ok("GET", `/api/projects/${example.id}/views`)) as Json[];
    const change = async (viewName: string, edit: (flow: Json, idOf: (name: string) => string) => void) => {
      const view = views.find(({ name }) => name === viewName);
      const flow = await ok("GET", `/api/views/${view.id}/flow`);
      edit(flow, (name) => flow.nodes.find((node: Json) => node.data.label === name).id);
      await ok("POST", `/api/views/${view.id}/sync`, { nodes: flow.nodes, edges: flow.edges });
    };
    // Sensor S1 in the other path as well: it then reaches "Hazard not detected" by two ways.
    await change("Safety shutdown", (flow, idOf) => {
      const edge = flow.edges.find((candidate: Json) => candidate.target === idOf("Sensor S3 does not respond") && candidate.data.label === "has input");
      flow.edges.push({ ...edge, id: crypto.randomUUID(), target: idOf("Sensor S1 does not respond") });
    });
    // One of the three voting switches is taken out of the vote.
    await change("Pump stop", (flow, idOf) => {
      flow.edges = flow.edges.filter((edge: Json) => !(edge.target === idOf("Level switch C stuck") && edge.data.label === "has input"));
    });
    assert.deepEqual(await issuesOf(example.id), [
      "Metamodel rule · A 2 of 3 gate has three inputs: High level not detected: A 2 of 3 gate needs exactly three inputs; its probability is not right.",
      "Metamodel rule · A basic event reaches a gate by one way only: Hazard not detected: A basic event reaches this gate by more than one way, so the probabilities from here up are not right. Rearrange the tree so that the event is in it once.",
      "Metamodel rule · Every basic event is in the tree: Level switch C stuck: No fault has this basic event as an input.",
      "Metamodel rule · No fault is more probable than allowed: Pump does not stop at high level: It is more probable than allowed.",
    ]);
  });

  test("V9 Fault tree: events marked as occurred trigger the gates up to the top event, for every combination", async () => {
    const { example } = await copyWithExample("library-fault-tree");
    const graph = await projectRuleGraph((await storage.getProject(example.id))!);
    const trees: Array<[string[], Record<string, (down: boolean[]) => boolean>]> = [
      [
        ["Sensor S1 does not respond", "Sensor S2 does not respond", "Logic solver L1 fails", "Sensor S3 does not respond", "Relay R1 fails", "Valve V1 does not close", "Valve V2 does not close"],
        {
          "Path through the logic solver fails": ([s1, s2, l1]) => s1 || s2 || l1,
          "Hazard not detected": ([s1, s2, l1, s3, r1]) => (s1 || s2 || l1) && (s3 || r1),
          "Both valves stay open": ([, , , , , v1, v2]) => v1 && v2,
          "Safety function does not act": ([s1, s2, l1, s3, r1, v1, v2]) => ((s1 || s2 || l1) && (s3 || r1)) || (v1 && v2),
        },
      ],
      [
        ["Level switch A stuck", "Level switch B stuck", "Level switch C stuck", "Controller fails", "Cable to the contactor breaks", "Contactor welded"],
        {
          "High level not detected": ([a, b, c]) => Number(a) + Number(b) + Number(c) >= 2,
          "Pump does not stop at high level": ([a, b, c, ...others]) => Number(a) + Number(b) + Number(c) >= 2 || others.some(Boolean),
        },
      ],
    ];
    for (const [events, faults] of trees) {
      for (let state = 0; state < 2 ** events.length; state += 1) {
        const down = events.map((_, index) => Boolean(state & (1 << index)));
        const marked = {
          ...graph,
          elements: graph.elements.map((element) => {
            const index = events.indexOf(element.name);
            return index < 0
              ? element
              : { ...element, attributes: element.attributes.map((attribute) => (attribute.name === "occurred" ? { ...attribute, value: down[index] ? "yes" : "no" } : attribute)) };
          }),
        };
        const calculator = calculatorFor(marked);
        for (const [fault, occurs] of Object.entries(faults)) {
          const element = marked.elements.find(({ name }) => name === fault)!;
          const attribute = element.attributes.find(({ name }) => name === "occurred")!;
          assert.equal(calculator.calculatedValues(element.id).get(attribute.id), occurs(down) ? "yes" : "no", `${fault}: ${events.filter((_, index) => down[index]).join(", ")}`);
        }
      }
    }
  });

  test("V4 a model shows the sheets of its metamodel, filled in over all its diagrams, also as Excel", async () => {
    const modelId = (await copyWithExample("library-process-fmea")).example.id as number;
    const sheets = (await ok("GET", `/api/projects/${modelId}/sheets`)) as Json[];
    assert.deepEqual(sheets.map((sheet) => [sheet.name, sheet.projectName, sheet.own]), [["Process FMEA", "Process FMEA", false]]);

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

  test("V5 the issues of each diagram are counted, as someone who opens it would see them (#486)", async () => {
    const { example: project } = await copyWithExample("library-requirements");
    const counts = (await ok("GET", `/api/projects/${project.id}/diagram-issues`)) as Json[];
    assert.deepEqual(counts.map(({ name }) => name), (await ok("GET", `/api/projects/${project.id}/views`)).map((view: Json) => view.name));
    for (const { viewId, issues } of counts) {
      assert.equal(issues, (await ok("POST", `/api/views/${viewId}/validate`)).issues.length);
    }
    assert.ok(counts.some(({ issues }) => issues === 0) && counts.some(({ issues }) => issues > 0));
    assert.equal((await request("GET", "/api/projects/999999/diagram-issues")).status, 404);
  });

  test("V6 every example passes Validate but for what it shows, and its rules sit in the metamodel, so they hold in a new diagram (#488, #498)", async () => {
    for (const { id } of (await ok("GET", "/api/metamodel-library")) as Json[]) {
      const { example } = await copyWithExample(id);
      const issues = await issuesOf(example.id);
      assert.ok(!issues.some((message) => /unknown kind|checks nothing/.test(message)), `${id}: ${issues.join("\n")}`);
      const views = (await ok("GET", `/api/projects/${example.id}/views`)) as Json[];
      assert.deepEqual(views.flatMap((view) => view.modelRules ?? []), [], `${id} has rules in its diagrams`);
    }
  });
});
