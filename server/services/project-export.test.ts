import assert from "node:assert/strict";
import test from "node:test";
import { storage } from "../storage";
import { withTestDatabase } from "../testing/test-db";
import { ecoreToProjectFile } from "@shared/ecore-import";
import { duplicateProject } from "./project-duplicate";
import { importProjectFile } from "./project-import";
import { createPattern } from "./patterns";
import { readXlsx } from "../testing/read-xlsx";
import { elementsXlsx } from "./element-table";
import { buildProjectExport, csvCell, ProjectExportError, toCsv } from "./project-export";

withTestDatabase();

const defaults = {
  format: "json" as const,
  includeProjectDetails: true,
  includeElements: true,
  includeRelationships: true,
  includePatterns: false,
  includeReferencedMetamodels: false,
};

test("CSV cells are quoted and cannot start a spreadsheet formula", () => {
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell(null), '""');
  assert.equal(csvCell(3), '"3"');
  assert.equal(csvCell({ a: 1 }), '"{""a"":1}"');
  for (const dangerous of ["=1+1", "+cmd", "-2+3", "@SUM(A1)", "\tx"]) {
    assert.equal(csvCell(dangerous), `"'${dangerous}"`);
  }
  assert.equal(csvCell(-5), '"-5"', "numbers are not treated as formulas");
  assert.equal(toCsv(["a", "b"], [[1, "x"]]), '"a","b"\n"1","x"');
});

async function seedProjectWithReference() {
  const owner = await storage.getOrCreateUser(`export-${Math.random()}`);
  const metamodel = await storage.createProject({ userId: owner.id, name: "Types", projectType: "metamodel" });
  const mmView = await storage.createView({ projectId: metamodel.id, name: "MM" });
  await storage.syncFlow(mmView.id, [{ id: `mm-${metamodel.id}`, type: "partdef", position: { x: 0, y: 0 }, data: { label: "Sensor" } }], []);
  const instance = await storage.createProject({
    userId: owner.id,
    name: "Fleet / 2026",
    projectType: "instance",
    referencedMetamodels: [metamodel.id],
  });
  const view = await storage.createView({ projectId: instance.id, name: "Ops" });
  await storage.syncFlow(
    view.id,
    [
      { id: `a-${instance.id}`, type: "part", position: { x: 1, y: 2 }, data: { label: "=cmd()", type: "Object" } },
      { id: `b-${instance.id}`, type: "part", position: { x: 3, y: 4 }, data: { label: "Drone", type: "Object" } },
    ],
    [{ id: `ab-${instance.id}`, source: `a-${instance.id}`, target: `b-${instance.id}`, edgeType: "association", sourceHandle: null, targetHandle: null }],
  );
  return { metamodel, instance, view };
}

test("JSON export includes selected content and readable referenced metamodels", async () => {
  const { metamodel, instance } = await seedProjectWithReference();
  const file = await buildProjectExport(
    instance.id,
    { ...defaults, includeReferencedMetamodels: true },
    async () => true,
  );
  assert.match(file.filename, /^instance-model-Fleet_2026-\d+\.json$/);
  const json = JSON.parse(file.body);
  assert.equal(json.export.kind, "instance-model");
  assert.equal(json.views[0].nodes.length, 2);
  assert.equal(json.views[0].edges.length, 1);
  assert.equal(json.referencedMetamodels[0].project.id, metamodel.id);

  const hidden = JSON.parse(
    (await buildProjectExport(instance.id, { ...defaults, includeReferencedMetamodels: true }, async () => false)).body,
  );
  assert.deepEqual(hidden.referencedMetamodels, [], "unreadable metamodels are left out");
});

test("each JSON export option leaves out what it names, and only that", async () => {
  const { metamodel, instance } = await seedProjectWithReference();
  await storage.updateProject(instance.id, { description: "Three drones over the harbour" });
  await createPattern(instance.id, {
    name: "Pair",
    nodes: [{ nodeId: "p1", type: "part", position: { x: 0, y: 0 }, data: { label: "Half", type: "Object" } }],
    edges: [],
  });
  const everything = { ...defaults, includePatterns: true, includeReferencedMetamodels: true };
  const fileWith = async (options: Partial<typeof everything>) =>
    JSON.parse((await buildProjectExport(instance.id, { ...everything, ...options }, async () => true)).body);
  /** What a file holds, by part. Dates are left out: they are not content. */
  const partsOf = (file: Record<string, any>) => ({
    project: file.project,
    elements: [file, ...(file.referencedMetamodels ?? [])].flatMap((entry) =>
      [...entry.views, ...(entry.patterns ?? [])].map((view: Record<string, unknown>) => view.nodes),
    ),
    relationships: [file, ...(file.referencedMetamodels ?? [])].flatMap((entry) =>
      [...entry.views, ...(entry.patterns ?? [])].map((view: Record<string, unknown>) => view.edges),
    ),
    diagrams: file.views.map((view: Record<string, unknown>) => view.name),
    patterns: file.patterns?.map((pattern: Record<string, unknown>) => pattern.name),
    metamodels: file.referencedMetamodels?.map((entry: Record<string, any>) => entry.project.id),
  });

  const full = partsOf(await fileWith({}));
  assert.equal(full.project.description, "Three drones over the harbour");
  assert.deepEqual(full.elements.map((nodes: unknown[]) => nodes.length), [2, 1, 1], "diagram, pattern, metamodel diagram");
  assert.deepEqual(full.relationships.map((edges: unknown[]) => edges.length), [1, 0, 0]);
  assert.deepEqual(full.diagrams, ["Ops"]);
  assert.deepEqual(full.patterns, ["Pair"]);
  assert.deepEqual(full.metamodels, [metamodel.id]);

  const blank = full.elements.map(() => undefined);
  assert.deepEqual(partsOf(await fileWith({ includeElements: false })), { ...full, elements: blank });
  assert.deepEqual(partsOf(await fileWith({ includeRelationships: false })), { ...full, relationships: blank });
  assert.deepEqual(partsOf(await fileWith({ includePatterns: false })), {
    ...full,
    elements: [full.elements[0], full.elements[2]],
    relationships: [full.relationships[0], full.relationships[2]],
    patterns: undefined,
  });
  assert.deepEqual(partsOf(await fileWith({ includeReferencedMetamodels: false })), {
    ...full,
    elements: full.elements.slice(0, 2),
    relationships: full.relationships.slice(0, 2),
    metamodels: undefined,
  });
  // Without project details the file still says which project it is, and no more.
  assert.deepEqual(partsOf(await fileWith({ includeProjectDetails: false })), {
    ...full,
    project: { id: instance.id, name: "Fleet / 2026", projectType: "instance" },
  });
});

test("custom symbols survive the project file, with or without project details, and Ecore", async () => {
  const { metamodel, instance } = await seedProjectWithReference();
  const tank = {
    id: "tank01",
    name: "Tank",
    kind: "svg" as const,
    data: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">\n  <path d="M4 4h16v16H4z" fill="#0a0"/>\n</svg>',
    followColour: false,
  };
  const logo = { id: "logo01", name: "Logo & co", kind: "png" as const, data: "iVBORw0KGgoAAAANSUhEUg==", followColour: true };
  await storage.updateProject(metamodel.id, { symbols: [tank, logo] });
  await storage.updateProject(instance.id, { symbols: [logo] });

  for (const includeProjectDetails of [true, false]) {
    const file = JSON.parse(
      (await buildProjectExport(instance.id, { ...defaults, includeProjectDetails, includeReferencedMetamodels: true }, async () => true)).body,
    );
    assert.deepEqual(file.project.symbols, [logo]);
    assert.deepEqual(file.referencedMetamodels[0].project.symbols, [tank, logo]);
    const imported = await importProjectFile(file, { userId: instance.userId });
    assert.deepEqual(imported.project.symbols, [logo]);
    assert.deepEqual(imported.projects.get(metamodel.id)?.symbols, [tank, logo]);
  }

  const copy = await duplicateProject(metamodel.id, metamodel.userId);
  assert.deepEqual(copy.project.symbols, [tank, logo]);

  const ecore = (await buildProjectExport(metamodel.id, { ...defaults, format: "ecore" }, async () => true)).body;
  assert.match(ecore, /<eAnnotations source="urn:symlit:symbol">/);
  const back = ecoreToProjectFile(ecore);
  assert.deepEqual(back.file.project.symbols, [tank, logo]);
});

test("a deleted referenced metamodel does not break the export", async () => {
  const { metamodel, instance } = await seedProjectWithReference();
  await storage.deleteProject(metamodel.id);
  const file = await buildProjectExport(instance.id, { ...defaults, includeReferencedMetamodels: true }, async () => true);
  assert.deepEqual(JSON.parse(file.body).referencedMetamodels, []);
});

test("CSV exports neutralise formulas in element names", async () => {
  const { instance } = await seedProjectWithReference();
  const file = await buildProjectExport(instance.id, { ...defaults, format: "elements-csv" }, async () => true);
  assert.equal(file.contentType, "text/csv; charset=utf-8");
  assert.match(file.body, /"'=cmd\(\)"/);
  const rels = await buildProjectExport(instance.id, { ...defaults, format: "relationships-csv" }, async () => true);
  assert.equal(rels.body.split("\n").length, 2);
});

test("the relationships CSV carries relationship attribute values (#169)", async () => {
  const { instance, view } = await seedProjectWithReference();
  const share = { id: "share", name: "share", type: "number", unit: "%", value: "40" };
  await storage.syncFlow(
    view.id,
    [
      { id: `a-${instance.id}`, type: "part", position: { x: 0, y: 0 }, data: { label: "Works" } },
      { id: `b-${instance.id}`, type: "part", position: { x: 200, y: 0 }, data: { label: "Town" } },
    ],
    [
      { id: `e-${instance.id}`, source: `a-${instance.id}`, target: `b-${instance.id}`, edgeType: "association", data: { label: "feeds", attributes: [share] } },
      { id: `f-${instance.id}`, source: `b-${instance.id}`, target: `a-${instance.id}`, edgeType: "association", data: { label: "reports to" } },
    ],
  );
  const file = await buildProjectExport(instance.id, { ...defaults, format: "relationships-csv" }, async () => true);
  const [header, feeds, reports] = file.body.trim().split("\n");
  assert.match(header, /"variability","attributes"$/);
  assert.match(feeds, /"feeds".*"\[\{""id"":""share"",""name"":""share"",""type"":""number"",""unit"":""%"",""value"":""40""\}\]"$/);
  assert.match(reports, /"reports to".*,(""|)$/);
});

test("a metamodel exports as Ecore and a model as XMI of its classes", async () => {
  const { metamodel, instance, view } = await seedProjectWithReference();
  await storage.syncFlow(
    view.id,
    [{ id: `s-${instance.id}`, type: "part", position: { x: 0, y: 0 }, data: { label: "Probe", typeId: `mm-${metamodel.id}` } }],
    [],
  );
  const ecore = await buildProjectExport(metamodel.id, { ...defaults, format: "ecore" }, async () => true);
  assert.equal(ecore.filename, "Types.ecore");
  assert.match(ecore.contentType, /^application\/xml/);
  assert.match(ecore.body, /<ecore:EPackage [^>]*name="types" nsURI="urn:symlit:metamodel:types"/);
  assert.match(ecore.body, /<eClassifiers xsi:type="ecore:EClass" name="Sensor" eSuperTypes="#\/\/Element">/);

  // From a model: its metamodel as Ecore, and the model as XMI.
  const fromModel = await buildProjectExport(instance.id, { ...defaults, format: "ecore" }, async () => true);
  assert.equal(fromModel.body, ecore.body);
  const xmi = await buildProjectExport(instance.id, { ...defaults, format: "xmi" }, async () => true);
  assert.equal(xmi.filename, "Fleet_2026.xmi");
  assert.match(xmi.body, /<types:Sensor xmi:id="s-\d+" name="Probe"\/>/);
});

test("an Ecore export leaves out metamodels the user cannot read; XMI needs a metamodel", async () => {
  const { metamodel, instance } = await seedProjectWithReference();
  await assert.rejects(
    buildProjectExport(instance.id, { ...defaults, format: "xmi" }, async (project) => project.id !== metamodel.id),
    ProjectExportError,
  );
  await assert.rejects(buildProjectExport(metamodel.id, { ...defaults, format: "xmi" }, async () => true), ProjectExportError);
});

test("the retired flow type is dropped when saving, importing an older file and exporting CSV", async () => {
  const { instance, view } = await seedProjectWithReference();
  const nodes = [
    { id: `fa-${instance.id}`, type: "part", position: { x: 0, y: 0 }, data: { label: "Mill" } },
    { id: `fb-${instance.id}`, type: "part", position: { x: 200, y: 0 }, data: { label: "Silo" } },
  ];
  const edge = { id: `fe-${instance.id}`, source: nodes[0].id, target: nodes[1].id, edgeType: "association", data: { label: "fills", flowType: "actionflow" } };
  await storage.syncFlow(view.id, nodes, [edge]);
  const saved = (await storage.getFlow(view.id)).edges.find((candidate) => candidate.id === edge.id)!;
  assert.equal((saved.data as Record<string, unknown>).flowType, undefined);
  assert.equal((saved.data as Record<string, unknown>).label, "fills");

  // A file exported before the flow type was removed still imports, without it.
  const file = JSON.parse(
    (await buildProjectExport(instance.id, { ...defaults, includeReferencedMetamodels: true }, async () => true)).body,
  );
  const fileEdges = file.views.flatMap((fileView: { edges: Array<{ data: Record<string, unknown> }> }) => fileView.edges);
  assert.ok(fileEdges.length > 0);
  for (const fileEdge of fileEdges) fileEdge.data.flowType = "informationflow";
  const imported = await importProjectFile(file, { userId: instance.userId });
  const importedFlow = await storage.getFlow(imported.firstViewId!);
  assert.ok(importedFlow.edges.length > 0);
  for (const importedEdge of importedFlow.edges) assert.equal((importedEdge.data as Record<string, unknown>).flowType, undefined);

  const csv = (await buildProjectExport(instance.id, { ...defaults, format: "relationships-csv" }, async () => true)).body;
  const [header] = csv.split("\n");
  assert.equal(header, '"view_id","view_name","relationship_id","source_id","target_id","label","relationship_type","description","multiplicity","variability","attributes"');
});

test("the elements as a list have a column for each attribute, in CSV and in Excel (#606)", async () => {
  const { instance, view } = await seedProjectWithReference();
  const attributes = (values: Array<[string, string, string, string?]>) =>
    values.map(([name, type, value, unit], index) => ({ id: `a${index}`, name, type, value, ...(unit ? { unit } : {}) }));
  await storage.syncFlow(
    view.id,
    [
      { id: `p-${instance.id}`, type: "part", position: { x: 0, y: 0 }, data: { label: "Grand piano", attributes: attributes([["Price", "number", "48000", "EUR"], ["Insured", "boolean", "true"], ["name", "string", "Steinway"]]) } },
      { id: `h-${instance.id}`, type: "part", position: { x: 0, y: 90 }, data: { label: "Harp", attributes: attributes([["price", "number", "-5", "EUR"], ["Price", "number", "3", "USD"], ["Room", "string", "=1+1"], ["Extras", "multiselect", '["Case","Stool"]']]) } },
    ],
    [],
  );
  const csv = await buildProjectExport(instance.id, { ...defaults, format: "elements-csv" }, async () => true);
  const [header, piano, harp] = csv.body.split("\n");
  assert.equal(
    header,
    '"name","type","description","view_name","Price (EUR)","Insured","name (attribute)","Price (USD)","Room","Extras","view_id","element_id","node_kind","type_id","position_x","position_y","attributes"',
  );
  assert.match(piano, /^"Grand piano",[^[]*,"48000","Yes","Steinway","","","",/);
  // A negative number is a number, not a formula to disarm; a text that looks like a formula is.
  assert.match(harp, /^"Harp",[^[]*,"-5","","","3","'=1\+1","Case, Stool",/);

  const excel = await buildProjectExport(instance.id, { ...defaults, format: "elements-xlsx" }, async () => true);
  assert.match(excel.filename, /\.xlsx$/);
  const { cells } = readXlsx(excel.bytes!);
  assert.deepEqual(["A1", "D1", "E1", "J1"].map((cell) => cells.get(cell)), ["Name", "Diagram", "Price (EUR)", "Extras"]);
  assert.deepEqual(["A2", "E2", "F2", "A3", "E3", "I3"].map((cell) => cells.get(cell)), ["Grand piano", 48000, "Yes", "Harp", -5, "=1+1"]);
});

test("an element shown in several diagrams is one row of the Excel list", () => {
  const node = { id: "n1", data: { label: "Pump", attributes: [] } };
  const { cells } = readXlsx(elementsXlsx([{ name: "Plant", nodes: [node] }, { name: "Water", nodes: [node] }], "Works"));
  assert.deepEqual(["A2", "D2", "A3"].map((cell) => cells.get(cell)), ["Pump", "Plant, Water", undefined]);
});
