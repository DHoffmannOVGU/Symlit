import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { storage } from "../storage";
import { withTestDatabase } from "../testing/test-db";
import { buildProjectExport } from "./project-export";
import { duplicateProject } from "./project-duplicate";
import { importProjectFile, type ImportResult } from "./project-import";

/*
 * Importing gives everything a new id, and whatever names something by its id
 * has to follow (server/services/project-import.ts). This file has one of
 * everything that does: when a feature stores an id in an element, a
 * relationship, a diagram or a project, add it to `everyLink`, and a link the
 * import forgets, drops or points elsewhere fails here (#356).
 *
 * To compare, ids are replaced by the names of what they stand for, so a
 * copy reads as the file does.
 */

withTestDatabase();

type Json = any;
type Diagram = { id: number; name: string; modelRules?: Json; nodes: Json[]; edges: Json[] };
type Content = { project: Json; views: Diagram[]; patterns: Diagram[] };

const at = { x: 0, y: 0 };
const node = (id: string, type: string, label: string, data: Json = {}, more: Json = {}) => ({ id, type, position: at, data: { label, ...data }, ...more });
const edge = (id: string, source: string, target: string, label: string, data: Json = {}, edgeType = "association") => ({ id, source, target, edgeType, data: { label, edgeType, ...data } });

/** A model of two metamodels, one building on the other, with every kind of link. The numbers are ids nothing in the test database gets. */
const everyLink = () => {
  const things: Json = {
    project: { id: 90001, name: "Things", projectType: "metamodel" },
    views: [{ id: 91001, name: "Things types", nodes: [node("src-thing", "partdef", "Thing", { attributes: [{ id: "cost", name: "cost", type: "number", value: "1" }] })], edges: [] }],
  };
  const drives = 'count(of "rel:src-has-drive")';
  const inherited = { id: "cost", name: "cost", type: "number", value: "1", inheritedFrom: { nodeId: "mm:90001:src-thing", attrId: "cost" } };
  const machines: Json = {
    project: { id: 90002, name: "Machines", projectType: "metamodel", referencedMetamodels: [90001] },
    views: [
      {
        id: 91002,
        name: "Machine types",
        modelRules: [
          {
            id: "rule-text",
            name: "Has a drive",
            enabled: true,
            targetType: "node:src-unit",
            expression: 'none of "rel:src-has-drive" where type = "type:mm:90002:src-drive"',
            outcome: { kind: "issue", severity: "warning" },
          },
          {
            id: "rule-lists",
            name: "Beside a drive",
            enabled: true,
            targetType: "mm:90002:src-unit",
            condition: {
              kind: "group",
              combinator: "all",
              conditions: [{ kind: "comparison", source: "connected", quantifier: "none", targetType: "mm:90002:src-drive", field: "name", operator: "equals", value: "x" }],
            },
            outcome: { kind: "tag", label: "alone" },
          },
        ],
        nodes: [
          node("src-thing", "partdef", "Thing", {}, { projectId: 90001 }),
          node("src-unit", "partdef", "Unit", { attributes: [inherited, { id: "drives", name: "drives", type: "related", formula: drives, value: "" }], companions: [{ patternId: 92002, diagram: "Drives" }] }),
          node("src-drive", "partdef", "Drive"),
          node("src-press", "partdef", "Press", { typeId: "src-unit" }),
          node("src-motor", "partdef", "Motor"),
        ],
        edges: [
          edge("src-gen", "src-unit", "src-thing", "", {}, "generalization"),
          edge("src-has-drive", "src-unit", "src-drive", "has", { attributes: [{ id: "count", name: "quantity", type: "number", value: "1" }] }, "composition"),
          edge("src-turns", "src-unit", "src-motor", "turned by"),
          edge("src-same", "src-drive", "src-motor", "", { relationCorrespondences: [{ sourceRelationId: "src-has-drive", targetRelationId: "src-turns", match: "same" }] }, "equivalence"),
        ],
      },
    ],
    patterns: [
      {
        id: 92002,
        name: "Drive unit",
        nodes: [node("src-p-unit", "part", "Host", { typeId: "mm:90002:src-unit", attributes: [], slot: { label: "Unit" } }), node("src-p-drive", "part", "Drive {name}", { typeId: "mm:90002:src-drive" })],
        edges: [edge("src-p-has", "src-p-unit", "src-p-drive", "has", { relationId: "src-has-drive" }, "composition")],
      },
    ],
  };
  const origin = (projectId: number, patternId: number, elementId: string, members: string[], bound: Json) => ({ patternId, projectId, elementId, insertionId: "insert", members, bound });
  const driveUnit = (elementId: string) => origin(90002, 92002, elementId, ["src-p-unit", "src-p-drive", "src-p-has"], { "src-p-unit": "src-line-press" });
  const cover = (elementId: string) => origin(90003, 92003, elementId, ["src-p-cover"], {});
  return {
    export: { version: 1 },
    project: {
      id: 90003,
      name: "Line",
      projectType: "instance",
      referencedMetamodels: [90002],
      balanceSpaces: [{ id: "space1", name: "Hall", members: ["src-line-press", "src-line-drive"], quantities: [], time: { span: 2, step: 1, unit: "h" }, curves: [{ element: "src-line-press", attribute: "cost" }] }],
    },
    views: [
      {
        id: 91003,
        name: "Main",
        modelRules: [{ id: "rule-model", name: "Named", enabled: true, targetType: "mm:90002:src-drive", expression: 'some of incoming "rel:src-has-drive"', outcome: { kind: "tag", label: "driven" } }],
        nodes: [
          node("src-line-press", "part", "Press 1", {
            typeId: "mm:90002:src-unit",
            attributes: [inherited, { id: "drives", name: "drives", type: "related", formula: drives, value: "1", inheritedFrom: { nodeId: "mm:90002:src-unit", attrId: "drives" } }],
          }),
          node("src-line-drive", "part", "Drive A", { typeId: "mm:90002:src-drive", pattern: driveUnit("src-p-drive") }, { parentId: "src-line-press" }),
          node("src-line-cover", "part", "Cover A", { pattern: cover("src-p-cover") }),
          // A type shown in a model's diagram stays the metamodel's.
          node("src-motor", "partdef", "Motor", {}, { projectId: 90002 }),
        ],
        edges: [
          edge("src-e1", "src-line-press", "src-line-drive", "has", {
            relationId: "src-has-drive",
            attributes: [{ id: "count", name: "quantity", type: "number", value: "2", inheritedFrom: { nodeId: "src-has-drive", attrId: "count" } }],
            pattern: driveUnit("src-p-has"),
          }, "composition"),
        ],
      },
      {
        id: 91004,
        name: "Again",
        nodes: [node("src-line-press", "part", "Press 1"), node("src-line-drive", "part", "Drive A")],
        edges: [edge("src-e2", "src-line-press", "src-line-drive", "has", { relationId: "src-has-drive", copyOf: "src-e1" }, "composition")],
      },
    ],
    patterns: [{ id: 92003, name: "Cover", nodes: [node("src-p-cover", "part", "Cover {name}")], edges: [] }],
    referencedMetamodels: [machines, things],
  };
};

const contentsOf = (file: Json): Content[] =>
  [...file.referencedMetamodels, file].map(({ project, views, patterns }: Json) => ({ project, views, patterns: patterns ?? [] }));

async function storedContents(ids: number[]): Promise<Content[]> {
  return Promise.all(
    ids.map(async (id) => ({
      project: await storage.getProject(id),
      views: (await storage.getProjectExportData(id)).views as Diagram[],
      patterns: await Promise.all((await storage.getPatterns(id)).map(async (pattern) => ({ ...pattern, ...(await storage.getFlow(pattern.id)) }) as Diagram)),
    })),
  );
}

/** What each project holds, by its name, with every id replaced by the name of what it stands for. */
function byName(contents: Content[]): Record<string, unknown> {
  const names = new Map<string, string>();
  const numbers = { project: new Map<number, string>(), pattern: new Map<number, string>() };
  for (const { project, views, patterns } of contents) {
    numbers.project.set(project.id, project.name);
    for (const pattern of patterns) numbers.pattern.set(pattern.id, pattern.name);
    for (const view of [...views, ...patterns]) {
      for (const item of view.nodes) names.set(item.id, `<${item.data.label}>`);
      for (const item of view.edges) names.set(item.id, `<${item.data.label || item.edgeType} in ${view.name}>`);
    }
  }
  const text = (value: string) =>
    Array.from(names)
      .reduce((written, [id, name]) => written.replaceAll(id, name), value)
      .replace(/mm:(\d+):/g, (whole, id: string) => (numbers.project.has(Number(id)) ? `mm:${numbers.project.get(Number(id))}:` : whole));
  const named = (value: Json, key = ""): Json => {
    if (typeof value === "string") return text(value);
    if (typeof value === "number") return (key === "patternId" ? numbers.pattern : key === "projectId" || key === "referencedMetamodels" ? numbers.project : undefined)?.get(value) ?? value;
    if (Array.isArray(value)) return value.map((entry) => named(entry, key));
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value).map(([name, entry]) => [text(name), named(entry, name)]));
  };
  const diagram = (projectId: number) => (view: Diagram) => [
    view.name,
    named({
      rules: view.modelRules ?? [],
      nodes: Object.fromEntries(view.nodes.map((item) => [item.id, { projectId: item.projectId ?? projectId, parentId: item.parentId ?? null, ...item.data }])),
      edges: Object.fromEntries(view.edges.map((item) => [item.id, { source: item.source, target: item.target, ...item.data }])),
    }),
  ];
  // An element shown again in another diagram may be written there without its details.
  const details = new Map<string, Json>();
  for (const { views, patterns } of contents) for (const view of [...views, ...patterns]) for (const item of view.nodes) details.set(item.id, { ...item.data, ...details.get(item.id) });
  const complete = (view: Diagram): Diagram => ({ ...view, nodes: view.nodes.map((item) => ({ ...item, data: details.get(item.id) })) });
  return Object.fromEntries(
    contents.map(({ project, views, patterns }) => [
      project.name,
      {
        referencedMetamodels: named(project.referencedMetamodels ?? [], "referencedMetamodels"),
        balanceSpaces: named(project.balanceSpaces ?? []),
        views: Object.fromEntries(views.map(complete).map(diagram(project.id))),
        patterns: Object.fromEntries(patterns.map(complete).map(diagram(project.id))),
      },
    ]),
  );
}

const expected = byName(contentsOf(everyLink()));
const newUser = async () => (await storage.getOrCreateUser(`links-${Math.random()}`)).id;
const idsOf = (result: ImportResult) => Array.from(result.projects.values(), (project) => project.id);
const everything = { format: "json", includeProjectDetails: true, includeElements: true, includeRelationships: true, includePatterns: true, includeReferencedMetamodels: true } as const;

describe("a copy's links lead to the same things as the original's", () => {
  test("in an imported file", async () => {
    const result = await importProjectFile(everyLink(), { userId: await newUser() });
    const copies = await storedContents(idsOf(result));
    assert.deepEqual(byName(copies), expected);
    assert.doesNotMatch(JSON.stringify(copies), /src-|\b9[0-2]00\d\b/, "nothing names an id of the file");
  });

  test("in an exported project imported again", async () => {
    const userId = await newUser();
    const first = await importProjectFile(everyLink(), { userId });
    const file = JSON.parse((await buildProjectExport(first.project.id, everything, async () => true)).body);
    assert.deepEqual(byName(await storedContents(idsOf(await importProjectFile(file, { userId })))), expected);
  });

  test("in a file imported with the metamodels the user has already", async () => {
    const userId = await newUser();
    const first = await importProjectFile(everyLink(), { userId });
    const again = await importProjectFile(everyLink(), { userId, useOwnMetamodels: true });
    assert.deepEqual(again.usedMetamodels.map(({ name }) => name).sort(), ["Machines", "Things"]);
    const metamodels = idsOf(first).filter((id) => id !== first.project.id);
    assert.deepEqual(byName(await storedContents([...metamodels, again.project.id])), expected);
  });

  test("in a duplicated model, which keeps its metamodels", async () => {
    const userId = await newUser();
    const first = await importProjectFile(everyLink(), { userId });
    const copy = await duplicateProject(first.project.id, userId, "Line");
    const metamodels = idsOf(first).filter((id) => id !== first.project.id);
    assert.deepEqual(byName(await storedContents([...metamodels, copy.project.id])), expected);
  });
});
