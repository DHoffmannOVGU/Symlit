import assert from "node:assert/strict";
import { test } from "node:test";
import { ecoreToProjectFile, xmiToProjectFile } from "@shared/ecore-import";
import { configurePattern } from "@shared/variability";
import { elkLayout } from "./services/elk-worker";

/* Files and patterns whose cost is a product of what they hold are read quickly, or refused. */

const many = (count: number, make: (index: number) => string) => Array.from({ length: count }, (_, index) => make(index)).join("");
const quoted = (value: unknown) => JSON.stringify(value).replace(/"/g, "&quot;");
const NAMESPACES = 'xmlns:xmi="http://www.omg.org/XMI" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:ecore="http://www.eclipse.org/emf/2002/Ecore"';
const metamodel = (content: string) => `<ecore:EPackage ${NAMESPACES} name="m" nsURI="urn:m" nsPrefix="m">${content}</ecore:EPackage>`;
const details = (source: string, entries: Record<string, string>) =>
  `<eAnnotations source="urn:symlit:${source}">${Object.entries(entries).map(([key, value]) => `<details key="${key}" value="${value}"/>`).join("")}</eAnnotations>`;
const type = (name: string, id: string, content = "") => `<eClassifiers xsi:type="ecore:EClass" name="${name}">${details("type", { id, name })}${content}</eClassifiers>`;
const tooLarge = /too large to import/;

test("a relationship drawn many times under one id gets an id for each", { timeout: 20_000 }, () => {
  const drawn = Array.from({ length: 5000 }, () => ({ id: "x", is: "r", from: "a", to: "b", kind: "association" }));
  const { file } = ecoreToProjectFile(
    metamodel(
      details("diagram", { name: "D", elements: quoted([["a", 0, 0], ["b", 300, 0]]), relationships: quoted(drawn) }) +
        type("A", "a", `<eStructuralFeatures xsi:type="ecore:EReference" name="r" eType="#//B">${details("relationship", { id: "r", kind: "association" })}</eStructuralFeatures>`) +
        type("B", "b"),
    ),
  );
  const ids = file.views![0].edges!.map((edge) => edge.id);
  assert.equal(ids.length, 5000);
  assert.equal(new Set(ids).size, 5000);
  assert.deepEqual(ids.slice(0, 4), ["r", "x", "x_copy", "x_copy2"]);
});

test("a long name or id cannot be repeated without end", { timeout: 20_000 }, () => {
  const long = "n".repeat(1_000_000);
  const twoPackages = `<xmi:XMI ${NAMESPACES}><ecore:EPackage name="a">${many(50, () => `<eClassifiers eType="${"#/1/".repeat(100)}"/>`)}</ecore:EPackage><ecore:EPackage name="${long}"/></xmi:XMI>`;
  assert.throws(() => ecoreToProjectFile(twoPackages), tooLarge);

  const model = (content: string) => `<xmi:XMI ${NAMESPACES} xmlns:m="urn:m">${content}</xmi:XMI>`;
  const notes = many(50, () => `<ecore:EAnnotation source="urn:symlit:diagram"><details key="name" value="${"type:#//A ".repeat(100)}"/></ecore:EAnnotation>`);
  assert.throws(() => xmiToProjectFile(model(`<m:A xmi:id="e"/>${notes}`), metamodel(type("A", long)), "Model"), tooLarge);
  const unknown = `<m:A xmi:id="e" ${many(3000, (index) => `u${index}="" `)}/>`;
  assert.throws(() => xmiToProjectFile(model(unknown), metamodel(`<eClassifiers xsi:type="ecore:EClass" name="A">${details("type", { id: "a", name: long })}</eClassifiers>`), "Model"), tooLarge);
});

test("the copies of a pattern hold only so much text", () => {
  const text = "v".repeat(100_000);
  const nodes = [
    { id: "rack", data: { label: "Rack", repeat: "500" } },
    { id: "module", parentId: "rack", data: { label: `{n} ${text}`, repeat: "15" } },
  ];
  assert.throws(() => configurePattern({ nodes, edges: [] }, []), /too much text/);
  assert.throws(() => configurePattern({ nodes: [{ id: "a", data: { label: "{a}".repeat(50_000) } }], edges: [] }, [], new Map([["a", "y".repeat(500)]])), /too long/);
  const usual = configurePattern({ nodes: [nodes[0], { ...nodes[1], data: { label: "Module {n}", repeat: "15" } }], edges: [] }, []);
  assert.equal(usual.nodes.length, 500 + 7500);
});

const graph = (count: number, steps: number[]) => ({
  id: "root",
  layoutOptions: { "elk.algorithm": "layered" },
  children: Array.from({ length: count }, (_, index) => ({ id: `n${index}`, width: 100, height: 50 })),
  edges: steps.flatMap((step) => Array.from({ length: count }, (_, index) => ({ id: `e${step}_${index}`, sources: [`n${index}`], targets: [`n${(index * step + step) % count}`] }))),
});

test("a layout that takes too long is given up, and the next one is made", async () => {
  let ticks = 0;
  const clock = setInterval(() => (ticks += 1), 20);
  await assert.rejects(elkLayout(graph(300, [7, 13, 17, 29]), 1000), /too entangled/);
  clearInterval(clock);
  assert.ok(ticks > 10, "other work goes on meanwhile");
  for (let round = 0; round < 2; round += 1) assert.equal((await elkLayout(graph(3, [1]))).children?.length, 3);
});
