import assert from "node:assert/strict";
import test from "node:test";
import { storage } from "../storage";
import { withTestDatabase } from "../testing/test-db";
import { buildProjectExport } from "./project-export";
import { duplicateProject } from "./project-duplicate";
import { importProjectFile } from "./project-import";
import { instantiatePattern, reviewPatternUpdate } from "./patterns";

/*
 * What a pattern copy and a metamodel type name by id (the pattern, its
 * elements and relationships, the slots bound on insert, companion patterns)
 * follows the new ids when a project is imported or duplicated, so a pattern
 * update still recognises the insert afterwards.
 */

withTestDatabase();

type Json = any;

/** A model with a "Screw joint" pattern: a slot (the input part) feeding a step. */
const lineFile = () => ({
  export: { version: 1 },
  project: { id: 1, name: "Line", projectType: "instance" },
  views: [{ id: 5, name: "Assembly", nodes: [], edges: [] }],
  patterns: [
    {
      id: 100,
      name: "Screw joint",
      nodes: [
        { id: "p-input", type: "part", position: { x: -200, y: 0 }, data: { label: "Part", slot: { label: "Input" } } },
        { id: "p-step", type: "action", position: { x: 0, y: 0 }, data: { label: "Screwing {name}" } },
      ],
      edges: [{ id: "p-feeds", source: "p-input", target: "p-step", edgeType: "association", data: { label: "input" } }],
    },
  ],
});

const json = { format: "json", includeProjectDetails: true, includeElements: true, includeRelationships: true, includePatterns: true, includeReferencedMetamodels: true } as const;

/** Inserts the pattern with its slot bound to an existing "Housing" and saves the diagram. */
async function lineWithBoundInsert() {
  const user = await storage.getOrCreateUser(`pattern-links-${Math.random()}`);
  const imported = await importProjectFile(lineFile(), { userId: user.id });
  const viewId = imported.firstViewId!;
  const [pattern] = await storage.getPatterns(imported.project.id);
  const housing = { id: `housing-${imported.project.id}`, type: "part", position: { x: 0, y: 0 }, data: { label: "Housing" } };
  const copy = await instantiatePattern(viewId, pattern.id, { x: 0, y: 0 }, "Housing", {
    bindings: [{ slotId: (await storage.getFlow(pattern.id)).nodes.find((node) => node.data.label === "Part")!.id, nodeId: housing.id, type: "part", data: housing.data }],
  });
  await storage.syncFlow(viewId, [housing, ...copy.nodes] as Json, copy.edges as Json);
  return { user, project: imported.project, viewId, patternId: pattern.id };
}

async function changesOffered(viewId: number, patternId: number) {
  const flow = await storage.getFlow(viewId);
  const review = await reviewPatternUpdate(viewId, patternId, { nodes: flow.nodes as Json, edges: flow.edges as Json });
  return review.insertions.map((insertion: Json) => insertion.changes.length);
}

test("a duplicated model's pattern insert is still up to date: nothing is offered to add again", async () => {
  const { user, project, viewId, patternId } = await lineWithBoundInsert();
  assert.deepEqual(await changesOffered(viewId, patternId), [0]);

  const copy = await duplicateProject(project.id, user.id);
  const [copiedPattern] = await storage.getPatterns(copy.project.id);
  assert.deepEqual(await changesOffered(copy.firstViewId!, copiedPattern.id), [0]);
});

test("an exported model imports with its copies' origins pointing at the imported pattern's ids", async () => {
  const { user, project } = await lineWithBoundInsert();
  const file = JSON.parse((await buildProjectExport(project.id, json, async () => true)).body);
  const imported = await importProjectFile(file, { userId: user.id });
  const [pattern] = await storage.getPatterns(imported.project.id);
  const patternFlow = await storage.getFlow(pattern.id);
  const patternIds = new Set([...patternFlow.nodes.map((node) => node.id), ...patternFlow.edges.map((edge) => edge.id)]);
  const flow = await storage.getFlow(imported.firstViewId!);
  const housing = flow.nodes.find((node) => node.data.label === "Housing")!;
  const step = flow.nodes.find((node) => node.data.label === "Screwing Housing")!;
  const feeds = flow.edges.find((edge) => edge.source === housing.id)!;

  for (const origin of [step.data.pattern, (feeds.data as Json).pattern] as Json[]) {
    assert.equal(origin.patternId, pattern.id);
    assert.ok(patternIds.has(origin.elementId), `${origin.elementId} is an element or relationship of the pattern`);
    assert.ok(origin.members.every((id: string) => patternIds.has(id)), "members are the pattern's new ids");
    assert.deepEqual(Object.values(origin.bound), [housing.id], "the bound slot names the imported Housing");
    assert.ok(Object.keys(origin.bound).every((id) => patternIds.has(id)));
  }
});

test("a metamodel type's companion patterns name the imported patterns", async () => {
  const user = await storage.getOrCreateUser(`companions-${Math.random()}`);
  const imported = await importProjectFile(
    {
      export: { version: 1 },
      project: { id: 10, name: "Plant types", projectType: "metamodel" },
      views: [
        {
          id: 11,
          name: "Types",
          nodes: [{ id: "t-plc", type: "partdef", position: { x: 0, y: 0 }, data: { label: "PLC", companions: [{ patternId: 110, diagram: "Security" }, { patternId: 999 }] } }],
          edges: [],
        },
      ],
      patterns: [{ id: 110, name: "Security requirements", nodes: [], edges: [] }],
    },
    { userId: user.id },
  );
  const [pattern] = await storage.getPatterns(imported.project.id);
  const plc = (await storage.getFlow(imported.firstViewId!)).nodes[0];
  assert.deepEqual(plc.data.companions, [{ patternId: pattern.id, diagram: "Security" }, { patternId: 999 }], "one outside the file stays as it was");
});

test("a duplicated model keeps following the patterns of its metamodel, which it still uses", async () => {
  const user = await storage.getOrCreateUser(`metamodel-pattern-${Math.random()}`);
  const { project, viewId, patternId } = await (async () => {
    const line = lineFile();
    const metamodel = await importProjectFile(
      { ...line, project: { id: 1, name: "Joints", projectType: "metamodel" }, views: [] },
      { userId: user.id },
    );
    const [pattern] = await storage.getPatterns(metamodel.project.id);
    const model = await importProjectFile(
      { export: { version: 1 }, project: { id: 2, name: "Line", projectType: "instance", referencedMetamodels: [metamodel.project.id] }, views: line.views },
      { userId: user.id, existingMetamodels: [metamodel.project.id] },
    );
    const copy = await instantiatePattern(model.firstViewId!, pattern.id, { x: 0, y: 0 }, "Cover");
    await storage.syncFlow(model.firstViewId!, copy.nodes as Json, copy.edges as Json);
    return { project: model.project, viewId: model.firstViewId!, patternId: pattern.id };
  })();
  const offered = await changesOffered(viewId, patternId);
  assert.equal(offered.length, 1);

  const duplicate = await duplicateProject(project.id, user.id);
  assert.deepEqual(await changesOffered(duplicate.firstViewId!, patternId), offered);
});
