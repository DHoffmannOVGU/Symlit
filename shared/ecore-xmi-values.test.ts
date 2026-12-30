import assert from "node:assert/strict";
import test from "node:test";
import { metamodelToEcore, modelToXmi, type EcoreSourceProject } from "./ecore-export";
import { xmiToProjectFile } from "./ecore-import";

/*
 * What a model's elements and relationships keep through XMI (#364): an empty
 * value is not the type's start value, a reference names an element once, and
 * a day that EMF saved is still a day.
 */

const attribute = (name: string, type: string, value = "", more: object = {}) => ({ id: `a-${name}`, name, type, unit: "", value, ...more });
const stationAttributes = [
  attribute("length", "number", "64"),
  attribute("line", "string", "M4"),
  attribute("state", "list", "open", { options: ["open", "closed"] }),
  attribute("lit", "boolean", "true"),
  attribute("opened", "date"),
  attribute("rule", "check", "", { formula: "[length] > 50" }),
];
const metamodel = {
  project: { id: 1, name: "Metro", projectType: "metamodel", referencedMetamodels: [] },
  views: [{
    name: "Types",
    nodes: [
      { id: "station", projectId: 1, type: "partdef", position: { x: 0, y: 0 }, data: { label: "Station", type: "Object", attributes: stationAttributes } },
      {
        id: "terminus",
        projectId: 1,
        type: "partdef",
        position: { x: 0, y: 0 },
        data: { label: "Terminus", type: "Object", attributes: [attribute("tracks", "number"), { ...attribute("opened", "string", "soon"), id: "t-opened" }] },
      },
    ],
    edges: [
      { id: "is-a", source: "terminus", target: "station", edgeType: "generalization", data: { edgeType: "generalization" } },
      { id: "next", source: "station", target: "station", edgeType: "association", data: { edgeType: "association", label: "next" } },
      { id: "walk", source: "station", target: "station", edgeType: "association", data: { edgeType: "association", label: "walk", attributes: [attribute("minutes", "number")] } },
    ],
  }],
} as EcoreSourceProject;

const station = (id: string, values: Record<string, string>, type = "station") => ({
  id,
  type: "part",
  position: { x: 0, y: 0 },
  data: { label: id, typeId: `mm:1:${type}`, attributes: stationAttributes.map((entry) => ({ ...entry, formula: entry.type === "check" ? values[entry.name] ?? "" : undefined, value: values[entry.name] ?? "" })) },
});
const relationship = (id: string, relation: "next" | "walk", source: string, target: string, attributes?: object[]) => ({
  id,
  source,
  target,
  edgeType: "association",
  data: { edgeType: "association", label: relation, relationId: relation, ...(attributes ? { attributes } : {}) },
});
const modelOf = (nodes: object[], edges: object[] = []) =>
  ({ project: { id: 2, name: "M4", projectType: "instance", referencedMetamodels: [1] }, views: [{ name: "M4", nodes, edges }] }) as EcoreSourceProject;

const read = (xmi: string) => {
  const { nodes, edges } = xmiToProjectFile(xmi, metamodelToEcore(metamodel), "M4").file.views![0] as unknown as {
    nodes: Array<{ id: string; data: { attributes: Array<{ name: string; value: string; formula?: string }> } }>;
    edges: Array<{ source: string; target: string; data?: { attributes?: Array<{ value: string }> } }>;
  };
  return { valueOf: (id: string, name: string) => nodes.find((node) => node.id === id)!.data.attributes.find((entry) => entry.name === name)!, edges };
};

test("a value left empty stays empty where the type has one to start with", () => {
  const xmi = modelToXmi(modelOf([station("Orientkaj", {})]), [metamodel]);
  const { valueOf } = read(xmi);
  for (const name of ["length", "line", "state", "lit"]) assert.equal(valueOf("Orientkaj", name).value, "", name);
  assert.equal(valueOf("Orientkaj", "rule").formula, "");
  assert.doesNotMatch(xmi, /<opened/, "without a start value there is nothing to say");
});

test("a start value that only the type itself gives counts too", () => {
  assert.match(modelToXmi(modelOf([station("Sydhavn", {}, "terminus")]), [metamodel]), /<opened xsi:nil="true"\/>/);
});

test("a value that is not written at all is still the type's start value, as in EMF", () => {
  const xmi = modelToXmi(modelOf([station("Orientkaj", {})]), [metamodel]).replace(/\s*<\w+ xsi:nil="true"\/>/g, "");
  assert.equal(read(xmi).valueOf("Orientkaj", "length").value, "64");
});

test("a reference names an element once; a second relationship to it is still told", () => {
  const nodes = [station("a", {}), station("b", {})];
  const twice = modelToXmi(modelOf(nodes, [relationship("e1", "next", "a", "b"), relationship("e2", "next", "a", "b")]), [metamodel]);
  assert.match(twice, / next="b"/);
  assert.match(twice, /<!-- 1 relationship\(s\) are in the annotations at the end, which only Symlit reads: a reference names each element once. -->/);
  assert.deepEqual(read(twice).edges.map(({ source, target }) => [source, target]), [["a", "b"], ["a", "b"]]);

  // With values of its own, the second one is still told: by its link object.
  const minutes = (value: string) => [attribute("minutes", "number", value)];
  const walks = modelToXmi(modelOf(nodes, [relationship("e1", "walk", "a", "b", minutes("4")), relationship("e2", "walk", "a", "b", minutes("7"))]), [metamodel]);
  assert.match(walks, / walk="b"/);
  assert.equal(walks.match(/WalkLink /g)?.length, 2);
  assert.doesNotMatch(walks, /1 relationship\(s\)/);
  // Both come back with their own value (#602), also from a file without Symlit's annotations.
  for (const xmi of [walks, walks.replace(/<ecore:EAnnotation[\s\S]*<\/ecore:EAnnotation>/, "")]) {
    assert.deepEqual(read(xmi).edges.map(({ data }) => data!.attributes!.map(({ value }) => value)), [["4"], ["7"]]);
  }
});

test("an id with a space can be referred to", () => {
  const { edges } = read(modelToXmi(modelOf([station("a", {}), station("Extra brut", {})], [relationship("e1", "next", "a", "Extra brut")]), [metamodel]));
  assert.deepEqual(edges.map(({ source, target }) => [source, target]), [["a", "Extra%20brut"]]);
});

test("a day that EMF wrote as midnight is a day; a time of day stays", () => {
  const xmi = modelToXmi(modelOf([station("a", { opened: "2020-03-28" }), station("b", { opened: "2020-03-28T09:30" })]), [metamodel]);
  assert.equal(read(xmi).valueOf("a", "opened").value, "2020-03-28");
  for (const midnight of ["2020-03-28T00:00:00.000+0000", "2020-03-28T00:00:00.000+0100", "2020-03-28T00:00:00Z"]) {
    assert.equal(read(xmi.replace('"2020-03-28"', `"${midnight}"`)).valueOf("a", "opened").value, "2020-03-28", midnight);
  }
  assert.equal(read(xmi).valueOf("b", "opened").value, "2020-03-28T09:30");
});
