import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { metamodelToEcore, modelToXmi, type EcoreSourceProject } from "./ecore-export";
import { baseMetamodel, metamodel, model } from "./ecore-export.fixture";
import { ecoreToProjectFile, xmiToProjectFile } from "./ecore-import";
import { isMagicRelationType } from "./metamodel-setup";
import { canonicalizeReferencedModelRule } from "./model-rules";
import type { ModelRule } from "./schema";
import { projectFileSchema, type ProjectFileInput } from "./project-file";
import { isOfTargetType } from "./related-formula";

/*
 * Round trips: exporting, importing the files and exporting again gives the
 * same files. The import is checked against the project file schema, which is
 * what Import accepts.
 */

const sources = (file: ProjectFileInput) => {
  const parsed = projectFileSchema.parse(file);
  const asSource = (entry: { project: { id: number; name: string; description?: string | null; projectType: string; referencedMetamodels?: number[] | null }; views: Array<{ name: string; modelRules?: unknown; nodes: unknown[]; edges: unknown[] }> }) =>
    ({ project: entry.project, views: entry.views }) as EcoreSourceProject;
  return { main: asSource(parsed), referenced: (parsed.referencedMetamodels ?? []).map(asSource) };
};

/** Without the comments at the top, which count what a file leaves out. */
const strip = (xml: string) => xml.replace(/<!--.*-->\n/g, "");

const templates = path.resolve(import.meta.dirname, "../server/templates");
const templateBundles = readdirSync(templates, { recursive: true, encoding: "utf8" })
  .filter((name) => name.endsWith(".json"))
  .map((name) => {
    const bundle = JSON.parse(readFileSync(path.join(templates, name), "utf8"));
    return {
      name,
      main: { project: bundle.project, views: bundle.views ?? [] } as EcoreSourceProject,
      referenced: (bundle.referencedMetamodels ?? []).map((entry: EcoreSourceProject) => ({ project: entry.project, views: entry.views ?? [] })) as EcoreSourceProject[],
    };
  });

/** Until Same as is part of Symlit (PR #36), an import cannot keep it: it is left out with a note. */
const withoutSameAs = (ecore: string) =>
  isMagicRelationType("equivalence") ? ecore : ecore.replace(/\s*<eAnnotations source="urn:symlit:same-as"[\s\S]*?<\/eAnnotations>/g, "");

test("a metamodel comes back from its Ecore export unchanged", () => {
  const first = metamodelToEcore(metamodel, [baseMetamodel]);
  const imported = ecoreToProjectFile(first);
  const { main, referenced } = sources(imported.file);
  assert.equal(main.project.name, "Line types");
  assert.deepEqual(referenced.map((entry) => entry.project.name), ["PPR core"]);
  assert.equal(metamodelToEcore(main, referenced), withoutSameAs(first));
  if (!isMagicRelationType("equivalence")) assert.match(imported.notes.join("\n"), /is the same as "Equipment"/);
});

test("a model comes back from its XMI export unchanged", () => {
  const ecore = metamodelToEcore(metamodel, [baseMetamodel]);
  const first = modelToXmi(model, [metamodel, baseMetamodel]);
  const imported = xmiToProjectFile(first, ecore, "Line 1");
  const { main, referenced } = sources(imported.file);
  assert.equal(main.project.projectType, "instance");
  // The metamodels come along and export as before; the model exports as before,
  // except for what the first export already left out (and counted).
  assert.equal(metamodelToEcore(referenced[0], referenced.slice(1)), withoutSameAs(ecore));
  assert.equal(strip(modelToXmi(main, referenced)), strip(first));
});

/** The metamodels a template exports as Ecore: itself and what it builds on, or the ones its model uses. */
const metamodelsOf = (template: (typeof templateBundles)[number]) =>
  template.main.project.projectType === "metamodel" ? [template.main, ...template.referenced] : template.referenced;

test("every template has a metamodel to round-trip", () => {
  assert.ok(templateBundles.length >= 8, `only ${templateBundles.length} templates were found`);
  assert.deepEqual(
    templateBundles.filter((template) => metamodelsOf(template).length === 0).map((template) => template.name),
    [],
  );
});

for (const template of templateBundles.filter((entry) => metamodelsOf(entry).length > 0)) {
  test(`template ${template.name}: Ecore and XMI round trip`, () => {
    const [metamodelSource, ...rest] = metamodelsOf(template);
    const ecore = metamodelToEcore(metamodelSource, rest);
    const back = sources(ecoreToProjectFile(ecore).file);
    assert.equal(strip(metamodelToEcore(back.main, back.referenced)), strip(ecore));
    if (template.main.project.projectType !== "instance") return;
    const xmi = modelToXmi(template.main, template.referenced);
    const model = sources(xmiToProjectFile(xmi, ecore, template.main.project.name).file);
    assert.equal(strip(modelToXmi(model.main, model.referenced)), strip(xmi));
  });
}

test("a plain Ecore model from another tool is read as types, attributes and relationships", () => {
  const ecore = `<?xml version="1.0" encoding="UTF-8"?>
<ecore:EPackage xmi:version="2.0" xmlns:xmi="http://www.omg.org/XMI" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
    xmlns:ecore="http://www.eclipse.org/emf/2002/Ecore" name="library" nsURI="http://example.org/library" nsPrefix="lib">
  <eClassifiers xsi:type="ecore:EClass" name="Library">
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="name" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EString"/>
    <eStructuralFeatures xsi:type="ecore:EReference" name="books" upperBound="-1" eType="#//Book" containment="true" eOpposite="#//Book/library"/>
  </eClassifiers>
  <eClassifiers xsi:type="ecore:EClass" name="Item" abstract="true"/>
  <eClassifiers xsi:type="ecore:EClass" name="Book" eSuperTypes="#//Item">
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="pages" eType="ecore:EDataType http://www.eclipse.org/emf/2002/Ecore#//EInt" defaultValueLiteral="100"/>
    <eStructuralFeatures xsi:type="ecore:EAttribute" name="genre" eType="#//Genre"/>
    <eStructuralFeatures xsi:type="ecore:EReference" name="library" lowerBound="1" eType="#//Library" eOpposite="#//Library/books"/>
  </eClassifiers>
  <eClassifiers xsi:type="ecore:EEnum" name="Genre">
    <eLiterals name="novel"/>
    <eLiterals name="poetry" value="1"/>
  </eClassifiers>
</ecore:EPackage>`;
  const { file } = ecoreToProjectFile(ecore);
  const parsed = projectFileSchema.parse(file);
  const nodes = parsed.views[0].nodes;
  assert.deepEqual(nodes.map((node) => node.data?.label), ["Library", "Item", "Book"]);
  assert.equal(nodes[1].data?.abstract, true);
  const book = nodes[2].data as { attributes: Array<{ name: string; type: string; value: string; options?: string[] }> };
  assert.deepEqual(book.attributes.map((attribute) => [attribute.name, attribute.type, attribute.value]), [["pages", "number", "100"], ["genre", "list", ""]]);
  assert.deepEqual(book.attributes[1].options, ["novel", "poetry"]);
  const edges = parsed.views[0].edges.map((edge) => [edge.edgeType, (edge.data as { label?: string })?.label, (edge.data as { multiplicity?: string })?.multiplicity, (edge.data as { sourceRole?: string })?.sourceRole]);
  // The library has the books (one relationship for the pair of opposite references); the book is an item.
  assert.deepEqual(edges, [["generalization", undefined, undefined, undefined], ["composition", "books", "1 : *", "library"]]);
});

test("files that are not Ecore are refused with a reason", () => {
  assert.throws(() => ecoreToProjectFile("<notes/>"), /Not an Ecore model/);
  assert.throws(() => ecoreToProjectFile("<a><b></a>"), /cannot be read/);
  assert.throws(() => ecoreToProjectFile('<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><x/>'), /Document type declarations/);
});

test("a Measure type keeps its kind through Ecore export and import", () => {
  const withMeasure: EcoreSourceProject = {
    project: { id: 9, name: "Measures", projectType: "metamodel" },
    views: [{
      name: "Types",
      nodes: [
        { id: "process", type: "actiondef", position: { x: 0, y: 0 }, data: { label: "Process", type: "Behavior" } },
        { id: "cost", type: "measuredef", position: { x: 200, y: 0 }, data: { label: "Cost", type: "Measure", icon: "Gauge", attributes: [{ id: "amount", name: "amount", type: "number", unit: "EUR", value: "" }] } },
      ],
      edges: [{ id: "process-cost", source: "process", target: "cost", edgeType: "association", data: { label: "costs" } }],
    }],
  } as EcoreSourceProject;
  const first = metamodelToEcore(withMeasure, []);
  assert.match(first, /<details key="kind" value="Measure"\/>/);
  assert.match(first, /<details key="nodeType" value="measuredef"\/>/);
  const { main } = sources(ecoreToProjectFile(first).file);
  const cost = (main.views[0].nodes as Array<{ id: string; type: string; data: { type?: string } }>).find((node) => node.id === "cost");
  assert.equal(cost?.type, "measuredef");
  assert.equal(cost?.data.type, "Measure");
  assert.equal(metamodelToEcore(main, []), first);
});

/*
 * #387: a rule of a metamodel comes back about its type, as the editor names
 * one (`node:<type id>`), so it looks at the same elements of a model as
 * before. A bare id matched nothing, and Validate said nothing.
 */
test("an imported metamodel rule looks at the model's elements of its type", () => {
  const withRule: EcoreSourceProject = {
    ...metamodel,
    views: metamodel.views.map((view) => ({ ...view, modelRules: (view.modelRules ?? []).map((rule) => ({ ...rule, targetType: "node:machine" })) })),
  };
  const ecore = metamodelToEcore(withRule, [baseMetamodel]);
  const imported = sources(xmiToProjectFile(modelToXmi(model, [withRule, baseMetamodel]), ecore, "Line 1").file);
  const elements = imported.main.views
    .flatMap((view) => view.nodes as Array<{ id: string; data?: { type?: string; typeId?: string } }>)
    .map((node) => ({ id: node.id, type: node.data?.type ?? "", typeId: node.data?.typeId }));
  const machines = elements.filter((element) => element.typeId?.endsWith(":machine")).map((element) => element.id);
  assert.ok(machines.length > 0);
  const rules = imported.referenced.flatMap((entry) =>
    entry.views.flatMap((view, index) => ((view.modelRules ?? []) as ModelRule[]).map((rule) => canonicalizeReferencedModelRule(rule, entry.project.id, index))),
  );
  const rule = rules.find((entry) => entry.name === "Long lead time");
  assert.ok(rule, "the rule came back");
  assert.equal(rule.targetType.startsWith("node:"), true);
  assert.deepEqual(elements.filter((element) => isOfTargetType(element, rule.targetType)).map((element) => element.id), machines);
});

test("an imported rule about a type that is no class of the file is named in the notes", () => {
  const elsewhere: EcoreSourceProject = {
    ...metamodel,
    views: metamodel.views.map((view) => ({ ...view, modelRules: (view.modelRules ?? []).map((rule) => ({ ...rule, targetType: "Nowhere" })) })),
  };
  const imported = ecoreToProjectFile(metamodelToEcore(elsewhere, [baseMetamodel]));
  assert.match(imported.notes.join("\n"), /The rule "Long lead time" is about "Nowhere", which is no class of this file/);
});

test("a check comes back with its text and the relationship it follows (#299)", () => {
  const checks = { relationship: "applies to", direction: "outgoing" };
  const rule = { id: "rule", type: "requirementdef", data: { label: "Rule", type: "Need", attributes: [{ id: "c", name: "check", type: "check", formula: "[noise] <= 70 dB", checks, value: "", unit: "" }] } };
  const source = { project: { id: 7, name: "Rules", projectType: "metamodel" }, views: [{ name: "Types", nodes: [rule], edges: [] }] } as unknown as EcoreSourceProject;
  const { main } = sources(ecoreToProjectFile(metamodelToEcore(source)).file);
  const [attribute] = (main.views[0].nodes[0].data as { attributes: Array<Record<string, unknown>> }).attributes;
  assert.equal(attribute.formula, "[noise] <= 70 dB");
  assert.equal(attribute.type, "check");
  assert.deepEqual(attribute.checks, checks);

  // Each requirement's own check travels with the model.
  const own = { id: "R1", type: "part", data: { label: "Quiet hours", type: "Rule", typeId: "mm:7:rule", attributes: [{ ...rule.data.attributes[0], formula: "[noise] <= 40 dB", value: "failed", inheritedFrom: { nodeId: "mm:7:rule", attrId: "c" } }] } };
  const instance = { project: { id: 8, name: "Hotel", projectType: "instance", referencedMetamodels: [7] }, views: [{ name: "Night", nodes: [own], edges: [] }] } as unknown as EcoreSourceProject;
  const xmi = modelToXmi(instance, [source]);
  assert.match(xmi, /check="\[noise\] &lt;= 40 dB"/);
  const back = sources(xmiToProjectFile(xmi, metamodelToEcore(source), "Hotel").file).main;
  const [copy] = (back.views[0].nodes[0].data as { attributes: Array<Record<string, unknown>> }).attributes;
  assert.equal(copy.formula, "[noise] <= 40 dB");
  assert.equal(copy.value, "");
});

test("ranges, unique, start values, metadata and tag colours come back; so does what only an element has (#388)", () => {
  const source = {
    project: { id: 7, name: "Wines", projectType: "metamodel", sheets: [{ id: "one" }, { id: "two" }] },
    views: [{
      name: "Types",
      modelRules: [{ id: "r", name: "Sweet", enabled: true, targetType: "node:wine", expression: "[sugar] > 50", outcome: { kind: "tag", label: "sweet", color: "#aa3377" } }],
      nodes: [{
        id: "wine", type: "partdef", position: { x: 0, y: 0 },
        data: {
          label: "Wine", type: "Object",
          attributes: [
            { id: "sugar", name: "sugar", type: "number", unit: "g/L", value: "", range: { min: "0", max: "12", maxExclusive: true } },
            { id: "lot", name: "lot", type: "string", unit: "", value: "", unique: true },
            { id: "from", name: "from", type: "date", unit: "", value: "2026-01-01", metadata: [{ key: "Source", value: "EU 1308/2013" }] },
            { id: "twice", name: "twice", type: "derived", unit: "g/L", formula: "[attr:sugar] * 2", value: "" },
          ],
        },
      }],
      edges: [],
    }],
  } as unknown as EcoreSourceProject;
  const ecore = metamodelToEcore(source);
  const imported = ecoreToProjectFile(ecore);
  assert.deepEqual(imported.notes, []);
  assert.deepEqual(imported.file.project.sheets, [{ id: "one" }, { id: "two" }]);
  const view = sources(imported.file).main.views[0];
  const attributes = (view.nodes[0].data as { attributes: Array<Record<string, unknown>> }).attributes;
  assert.deepEqual(attributes[0].range, { min: "0", max: "12", maxExclusive: true });
  assert.equal(attributes[1].unique, true);
  assert.equal(attributes[2].value, "2026-01-01");
  assert.deepEqual(attributes[2].metadata, [{ key: "Source", value: "EU 1308/2013" }]);
  assert.deepEqual((view.modelRules as ModelRule[])[0].outcome, { kind: "tag", label: "sweet", color: "#aa3377" });

  // An element's own: its copies have ids of their own, and a formula that only names them is still the type's.
  const copy = (id: string, more: object) => {
    const type = attributes.find((attribute) => attribute.id === id)!;
    return { ...type, id: `own-${id}`, inheritedFrom: { nodeId: "mm:7:wine", attrId: id }, ...more };
  };
  const wine = (id: string, own: object[]) => ({ id, type: "part", data: { label: id, type: "Wine", typeId: "mm:7:wine", attributes: own } });
  const asTheType = wine("Brut", [copy("sugar", { value: "8" }), copy("from", {}), copy("twice", { formula: "[attr:own-sugar] * 2" })]);
  const changed = wine("Sec", [copy("sugar", { value: "20", range: { max: "35" }, metadata: [{ key: "Source", value: "Lab" }] }), copy("twice", { formula: "[attr:own-sugar] * 3" })]);
  const cellar = (nodes: object[], more: object = {}) =>
    ({ project: { id: 8, name: "Cellar", projectType: "instance", referencedMetamodels: [7], ...more }, views: [{ name: "Rack", nodes, edges: [] }] }) as unknown as EcoreSourceProject;
  assert.doesNotMatch(modelToXmi(cellar([asTheType]), [source]), /urn:symlit:elements/);
  const balanceSpaces = [{ id: "cellar", name: "Cellar", quantities: [], members: ["Brut"] }];
  const { notes, file } = xmiToProjectFile(modelToXmi(cellar([asTheType, changed], { balanceSpaces }), [source]), ecore, "Cellar", { metamodelsExist: true });
  assert.deepEqual(notes, []);
  assert.deepEqual((file.project.balanceSpaces as Array<{ members: string[] }>).map(({ members }) => members), [["Brut"]]);
  const sec = file.views![0].nodes!.find((node) => node.id === "Sec")!.data as { attributes: Array<Record<string, unknown>> };
  const [sugar, , , twice] = sec.attributes;
  assert.equal(sugar.value, "20");
  assert.deepEqual(sugar.range, { max: "35" });
  assert.deepEqual(sugar.metadata, [{ key: "Source", value: "Lab" }]);
  assert.equal(twice.formula, "[attr:sugar] * 3");
});

/* What another tool changed in the file counts; Symlit's annotations only add to it. */
test("elements and relationships deleted or added in another tool are so in the diagrams (#388)", () => {
  const types = {
    project: { id: 1, name: "Lines", projectType: "metamodel" },
    views: [{
      name: "Types",
      nodes: [{ id: "stop", type: "partdef", position: { x: 0, y: 0 }, data: { label: "Stop", type: "Object", attributes: [{ id: "a", name: "opened", type: "string", unit: "", value: "" }] } }],
      edges: [{ id: "next", source: "stop", target: "stop", edgeType: "association", data: { edgeType: "association", label: "next" } }],
    }],
  } as unknown as EcoreSourceProject;
  const stop = (id: string, x: number) => ({ id, type: "part", position: { x, y: 50 }, data: { label: id, type: "Stop", typeId: "mm:1:stop", attributes: [{ id: "a", name: "opened", type: "string", unit: "", value: "2019", metadata: [{ key: "Source", value: "Metro" }], inheritedFrom: { nodeId: "mm:1:stop", attrId: "a" } }] } });
  const next = (id: string, source: string, target: string, more: object = {}) => ({ id, source, target, edgeType: "association", data: { edgeType: "association", label: "next", relationId: "next", ...more } });
  const line = {
    project: { id: 2, name: "M4", projectType: "instance", referencedMetamodels: [1] },
    views: [
      { name: "All", nodes: [stop("A", 0), stop("B", 300), stop("C", 600)], edges: [next("ab", "A", "B"), next("bc", "B", "C"), next("bc2", "B", "C")] },
      { name: "Start", description: "The first two", nodes: [stop("A", 10), stop("B", 20)], edges: [next("ab-copy", "A", "B", { copyOf: "ab", strokeColor: "#ff0000" })] },
    ],
  } as unknown as EcoreSourceProject;
  const ecore = metamodelToEcore(types);
  const xmi = modelToXmi(line, [types]);
  const shown = (text: string) =>
    sources(xmiToProjectFile(text, ecore, "M4").file).main.views.map((view) => [view.name, view.nodes.map((node) => `${node.id} ${node.position!.x}`), view.edges.map((edge) => `${edge.id} ${edge.source}${edge.target}`)]);

  assert.deepEqual(shown(xmi), [
    ["All", ["A 0", "B 300", "C 600"], ["ab AB", "bc BC", "bc2 BC"]],
    ["Start", ["A 10", "B 20"], ["ab-copy AB"]],
  ]);
  const start = sources(xmiToProjectFile(xmi, ecore, "M4").file).main.views[1];
  assert.equal(start.description, "The first two");
  assert.deepEqual([(start.edges[0].data as { copyOf: string }).copyOf, (start.edges[0].data as { strokeColor: string }).strokeColor], ["ab", "#ff0000"]);

  // C deleted, with the reference to it; D added after A; a value changed.
  const edited = xmi
    .replace(/\s*<lines:Stop xmi:id="C"[^>]*\/>/, '<lines:Stop xmi:id="D" name="D"/>')
    .replace(' next="C"', "")
    .replace(' next="B"', ' next="B D"')
    .replace('xmi:id="A" name="A" opened="2019"', 'xmi:id="A" name="A" opened="2020"');
  assert.deepEqual(shown(edited), [
    ["All", ["A 0", "B 300", "D 0"], ["ab AB", "xmi_edge_1 AD"]],
    ["Start", ["A 10", "B 20"], ["ab-copy AB"]],
  ]);
  const [a] = sources(xmiToProjectFile(edited, ecore, "M4").file).main.views[0].nodes.map((node) => (node.data as { attributes: Array<Record<string, unknown>> }).attributes[0]);
  assert.equal(a.value, "2020");
  assert.deepEqual(a.metadata, [{ key: "Source", value: "Metro" }]);
});

test("a part comes back unfolded where it was, and only there (#217)", () => {
  const types = {
    project: { id: 1, name: "Charging", projectType: "metamodel" },
    views: [{ name: "Types", nodes: [{ id: "charger", type: "partdef", position: { x: 0, y: 0 }, data: { label: "Charger", type: "Object" } }, { id: "cable", type: "interfacedef", position: { x: 300, y: 0 }, data: { label: "Cable", type: "Interface" } }], edges: [] }],
  } as unknown as EcoreSourceProject;
  const element = (id: string, unfolded?: true) => ({ id, type: "part", position: { x: 1, y: 2, ...(unfolded ? { unfolded } : {}) }, data: { label: id, type: "Charger", typeId: "mm:1:charger" } });
  const bay = { project: { id: 2, name: "Bay", projectType: "instance", referencedMetamodels: [1] }, views: [{ name: "All", nodes: [element("A", true), element("B")], edges: [] }] } as unknown as EcoreSourceProject;
  const ecore = metamodelToEcore(types);
  assert.deepEqual(sources(ecoreToProjectFile(ecore).file).main.views[0].nodes.map((node) => node.type), ["partdef", "interfacedef"]);
  assert.deepEqual(
    sources(xmiToProjectFile(modelToXmi(bay, [types]), ecore, "Bay").file).main.views[0].nodes.map((node) => node.position),
    [{ x: 1, y: 2, unfolded: true }, { x: 1, y: 2 }],
  );
});
