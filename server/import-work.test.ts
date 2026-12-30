import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { closestName } from "@shared/closest-name";
import { hasTooManyValues, IMPORT_VALUE_LIMIT } from "@shared/import-limits";
import { readCheck } from "@shared/requirement-check";
import { createApp } from "./app";
import type { DatabaseHandle } from "./db";
import { freeImportedName } from "./services/project-import";
import { createTestDatabase } from "./testing/test-db";

/* Large imports are read quickly, and those over the limits of shared/import-limits.ts say so. */

let database: DatabaseHandle;
let baseUrl: string;
let closeServer: () => Promise<void>;

before(async () => {
  database = await createTestDatabase();
  const { httpServer } = await createApp(
    { env: "test", port: 0, host: "127.0.0.1", database: { driver: "pglite", dataDir: null }, localUserName: "Test Engineer", allowedHosts: [], features: { ai: false } },
    { requestLogging: false },
  );
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
  closeServer = () => new Promise((resolve) => httpServer.close(() => resolve()));
});

after(async () => {
  await closeServer();
  await database.close();
});

async function post(path: string, body: unknown) {
  const response = await fetch(`${baseUrl}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  // The answers are read as they are; their shapes are what the test is about.
  return { status: response.status, json: (await response.json()) as any };
}

const position = { x: 0, y: 0 };
const many = <T>(count: number, make: (index: number) => T) => Array.from({ length: count }, (_, index) => make(index));
const modelOf = (types: unknown[], elements: unknown[]) => ({
  export: { version: 1 },
  project: { id: 2, name: "Model", projectType: "instance", referencedMetamodels: [1] },
  views: [{ name: "Diagram", nodes: elements }],
  referencedMetamodels: [{ project: { id: 1, name: "Metamodel", projectType: "metamodel" }, views: [{ name: "Types", nodes: types }] }],
});
const attributes = (count: number) => many(count, (index) => ({ id: `a${index}`, name: `value ${index}`, type: "string", value: "" }));

test("the attributes elements get from their type count towards a project's size", async () => {
  const file = modelOf([{ id: "t", position, data: { attributes: attributes(2000) } }], many(2000, (index) => ({ id: `e${index}`, position, data: { typeId: "mm:1:t" } })));
  const answer = await post("/api/projects/import", file);
  assert.equal(answer.status, 400);
  assert.match(answer.json.message, /"Model" has \d+ MB; one project can have up to 12 MB/);
});

test("types can specialize each other only so many levels deep", async () => {
  const file = modelOf(
    many(4000, (index) => ({ id: `t${index}`, position, data: { typeId: `t${index + 1}` } })),
    many(4000, (index) => ({ id: `e${index}`, position, data: { typeId: "mm:1:t0", attributes: [] } })),
  );
  const answer = await post("/api/projects/import", file);
  assert.equal(answer.status, 400);
  assert.match(answer.json.message, /too many elements with too many attributes/);
});

test("a large model still gets the attributes its elements lack", async () => {
  const file = modelOf([{ id: "t", position, data: { attributes: attributes(20) } }], many(1000, (index) => ({ id: `e${index}`, position, data: { typeId: "mm:1:t" } })));
  const answer = await post("/api/projects/import", file);
  assert.equal(answer.status, 201);
  const flow = (await (await fetch(`${baseUrl}/api/views/${answer.json.firstViewId}/flow`)).json()) as any;
  assert.equal(flow.nodes.length, 1000);
  assert.ok(flow.nodes.every((node: any) => node.data.attributes.length === 20));
});

const ecoreOf = (content: string) => `<ecore:EPackage name="p" nsURI="urn:p">${content}</ecore:EPackage>`;

test("an Ecore file with thousands of references is read quickly", async () => {
  const references = many(10_000, (index) => `<eStructuralFeatures xsi:type="ecore:EReference" name="r${index}" eType="#//A" eOpposite="#//A/none"/>`).join("");
  const started = Date.now();
  const answer = await post("/api/projects/import-ecore", { ecore: ecoreOf(`<eClassifiers xsi:type="ecore:EClass" name="A">${references}</eClassifiers>`) });
  assert.equal(answer.status, 201);
  assert.ok(Date.now() - started < 6000, `took ${Date.now() - started} ms`);
});

test("an element of a class with thousands of attributes is read quickly", async () => {
  const features = many(15_000, (index) => `<eStructuralFeatures xsi:type="ecore:EAttribute" name="a${index}" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EString"/>`).join("");
  const ecore = ecoreOf(`<eClassifiers xsi:type="ecore:EClass" name="A">${features}</eClassifiers>`);
  const started = Date.now();
  const answer = await post("/api/projects/import-ecore", { ecore, xmi: '<p:A xmlns:p="urn:p" a7="x"/>' });
  assert.equal(answer.status, 201);
  assert.ok(Date.now() - started < 6000, `took ${Date.now() - started} ms`);
});

test("Ecore and XMI files have the same limits", async () => {
  const packages = `${'<eSubpackages name="a">'.repeat(6000)}${"</eSubpackages>".repeat(6000)}`;
  const nested = await post("/api/projects/import-ecore", { ecore: ecoreOf(packages) });
  assert.equal(nested.status, 400);
  assert.match(nested.json.message, /too large to import/);

  const features = many(4000, (index) => `<eStructuralFeatures xsi:type="ecore:EAttribute" name="a${index}" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EString"/>`).join("");
  const ecore = ecoreOf(`<eClassifiers xsi:type="ecore:EClass" name="A">${features}</eClassifiers>`);
  const xmi = `<xmi:XMI xmlns:xmi="http://www.omg.org/XMI" xmlns:p="urn:p">${"<p:A/>".repeat(4000)}</xmi:XMI>`;
  const model = await post("/api/projects/import-ecore", { ecore, xmi });
  assert.equal(model.status, 400);
  assert.match(model.json.message, /too large to import/);
});

test("a small XMI file cannot show large relationships in thousands of diagrams", async () => {
  const features = many(2000, (index) => `<eStructuralFeatures xsi:type="ecore:EAttribute" name="a${index}" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EString"/>`).join("");
  const link = `<eClassifiers xsi:type="ecore:EClass" name="L"><eAnnotations source="urn:symlit:link"><details key="relationship" value="r"/></eAnnotations>${features}</eClassifiers>`;
  const reference = `<eStructuralFeatures xsi:type="ecore:EReference" name="next" eType="#//A"><eAnnotations source="urn:symlit:relationship"><details key="id" value="r"/><details key="kind" value="association"/></eAnnotations></eStructuralFeatures>`;
  const ecore = ecoreOf(`<eClassifiers xsi:type="ecore:EClass" name="A">${reference}</eClassifiers>${link}`);
  const diagram = '<ecore:EAnnotation source="urn:symlit:diagram"><details key="elements" value="[[&quot;x&quot;,0,0]]"/><details key="relationships" value="[{&quot;id&quot;:&quot;e&quot;,&quot;from&quot;:&quot;x&quot;,&quot;to&quot;:&quot;x&quot;,&quot;kind&quot;:&quot;association&quot;}]"/></ecore:EAnnotation>';
  const xmi = `<xmi:XMI xmlns:xmi="http://www.omg.org/XMI" xmlns:p="urn:p"><p:A xmi:id="x"/><p:L xmi:id="e" source="x" target="x"/>${diagram.repeat(3000)}</xmi:XMI>`;
  const answer = await post("/api/projects/import-ecore", { ecore, xmi });
  assert.equal(answer.status, 400);
  assert.match(answer.json.message, /too large to import/);
});

test("an import can hold only so many values", async () => {
  const bytes = (count: number) => new TextEncoder().encode(`[${"{},".repeat(count)}{}]`);
  assert.equal(hasTooManyValues(bytes(1000)), false);
  assert.equal(hasTooManyValues(bytes(IMPORT_VALUE_LIMIT / 2 + 1)), true);
  const response = await fetch(`${baseUrl}/api/projects/import`, { method: "POST", headers: { "Content-Type": "application/json" }, body: bytes(IMPORT_VALUE_LIMIT / 2 + 1) });
  assert.equal(response.status, 413);
  assert.match(((await response.json()) as any).message, /several files/);
});

test("thousands of projects of one name are numbered without starting over", () => {
  const taken = new Set<string>();
  const tried = new Map<string, number>();
  const names = many(50_000, () => {
    const name = freeImportedName("Plant", taken, tried);
    taken.add(name);
    return name;
  });
  assert.deepEqual(names.slice(0, 3), ["Plant", "Plant (imported)", "Plant (imported 2)"]);
  assert.equal(taken.size, 50_000);
});

test("very long texts and names in a check are answered at once", () => {
  const started = Date.now();
  assert.throws(() => readCheck("[".repeat(500_000)), /Missing closing \]/);
  assert.throws(() => readCheck('"a" "'.repeat(100_001)));
  assert.equal(closestName("a".repeat(200_000), ["b".repeat(200_000)]), null);
  assert.equal(closestName("spacng", ["mass", "spacing", "x".repeat(200_000)]), "spacing");
  assert.ok(Date.now() - started < 3000, `took ${Date.now() - started} ms`);
});

test("comparing a file's metamodel with one's own has the limits of an import", async () => {
  // Attributes in another order, each of which would be looked for among all the others.
  const data = (list: unknown[]) => ({ label: "Type", attributes: list });
  const own = attributes(12_000);
  const first = await post("/api/projects/import", { export: { version: 1 }, project: { id: 1, name: "Wide", projectType: "metamodel" }, views: [{ name: "Types", nodes: [{ id: "t", position, data: data(own) }] }] });
  assert.equal(first.status, 201);
  const file = modelOf([{ id: "t", position, data: data([...own].reverse()) }], []);
  file.referencedMetamodels[0].project.name = "Wide";
  const started = Date.now();
  const answer = await post("/api/projects/import/check", file);
  assert.equal(answer.status, 400);
  assert.match(answer.json.message, /too large to import/);
  assert.ok(Date.now() - started < 5000, `took ${Date.now() - started} ms`);
});
