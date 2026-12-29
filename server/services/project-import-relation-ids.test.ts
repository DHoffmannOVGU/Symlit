import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { eq } from "drizzle-orm";
import { withCalculatedValues } from "@shared/related-formula";
import { edges } from "@shared/schema";
import { db } from "../db";
import { storage } from "../storage";
import { withTestDatabase } from "../testing/test-db";
import { relabelModelRelationships } from "./metamodel-changes";
import { importProjectFile } from "./project-import";
import { metamodelKnowledge, recordRelationshipLinks } from "./relationship-links";

/*
 * A model's relationship records the metamodel relationship it stands for by
 * that one's id (`data.relationId`). Formulas and a renamed metamodel
 * relationship find it by that, so an import must keep the two together,
 * also when the file writes the id with its metamodel (`mm:1:<id>`), as the
 * templates do.
 */

withTestDatabase();

type Json = any;

const TEMPLATES = join(import.meta.dirname, "../templates");
const read = (file: string): Json => JSON.parse(readFileSync(join(TEMPLATES, file), "utf8"));
const bundled = readdirSync(TEMPLATES, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".json")).sort();

const relationIdOf = (edge: { data?: unknown }) => (edge.data as Json)?.relationId as string | undefined;

async function imported(file: Json) {
  const user = await storage.getOrCreateUser(`relation-ids-${Math.random()}`);
  const { project } = await importProjectFile(file, { userId: user.id });
  const knowledge = await metamodelKnowledge(project.referencedMetamodels ?? []);
  return { project, knowledge, views: (await storage.getProjectExportData(project.id)).views };
}

test("relationships of every bundled model record a relationship of the metamodel created with it", async () => {
  let recorded = 0;
  for (const file of bundled) {
    const { project, knowledge, views } = await imported(read(file));
    if (project.projectType !== "instance") continue;
    const defined = new Set(knowledge.relations.map((relation) => relation.id));
    for (const id of views.flatMap((view) => view.edges).map(relationIdOf)) {
      if (id === undefined) continue;
      assert.ok(defined.has(id), `${file}: ${id} is a relationship of the metamodel`);
      recorded += 1;
    }
  }
  assert.ok(recorded > 70, `${recorded} relationships checked`);
});

test("a formula that names a relationship by id counts those of a model that came with its metamodel", async () => {
  const { knowledge, views } = await imported(read("library/process-fmea.json"));
  const relation = knowledge.relations.find(({ label }) => label === "can fail as")!;
  const drawn = views.flatMap((view) => view.edges).filter((edge) => (edge.data as Json).label === "can fail as");
  const step = views.flatMap((view) => view.nodes).find((node) => node.id === drawn[0].source)!;
  const expected = new Set(drawn.filter((edge) => edge.source === step.id).map((edge) => edge.target)).size;
  const formula = { id: "modes", name: "modes", type: "related", formula: `count(of "rel:${relation.id}")`, value: "" };
  const withFormula = views.map((view) => ({ ...view, nodes: view.nodes.map((node) => (node.id === step.id ? { ...node, data: { ...node.data, attributes: [formula] } } : node)) }));
  const calculated = withCalculatedValues(withFormula, knowledge).flatMap((view) => view.nodes).find((node) => node.id === step.id)!;
  assert.equal((calculated.data as Json).attributes[0].value, String(expected));
});

test("renaming a metamodel relationship renames those of a model that came with its metamodel", async () => {
  const { project, knowledge, views } = await imported(read("library/process-fmea.json"));
  const relation = knowledge.relations.find(({ label }) => label === "can fail as")!;
  const drawn = views.flatMap((view) => view.edges).filter((edge) => (edge.data as Json).label === "can fail as").length;
  assert.equal(await db.transaction((tx) => relabelModelRelationships(tx, new Map([[relation.id, "may fail as"]]), project.userId)), drawn);
});

test("an id of a metamodel that is not in the file is left out, a plain one stays", async () => {
  const at = { x: 0, y: 0 };
  const { views } = await imported({
    export: { version: 1 },
    project: { id: 1, name: "Model", projectType: "instance" },
    views: [
      {
        name: "Diagram",
        nodes: [{ id: "a", type: "part", position: at, data: { label: "A" } }, { id: "b", type: "part", position: at, data: { label: "B" } }],
        edges: ["mm:7:gone", "mm:7:3:gone", "elsewhere"].map((relationId, index) => ({ id: `e${index}`, source: "a", target: "b", edgeType: "association", data: { label: `r${index}`, relationId } })),
      },
    ],
  });
  const byLabel = new Map(views[0].edges.map((edge) => [(edge.data as Json).label, relationIdOf(edge)]));
  assert.deepEqual([byLabel.get("r0"), byLabel.get("r1"), byLabel.get("r2")], [undefined, undefined, "elsewhere"]);
});

test("a relationship stored with such an id by an earlier import is put right at the start", async () => {
  const { project, views } = await imported(read("library/process-fmea.json"));
  // Files that record nothing (the tutorials) get theirs now.
  await recordRelationshipLinks();
  const edge = views.flatMap((view) => view.edges).find((candidate) => relationIdOf(candidate))!;
  const right = relationIdOf(edge)!;
  await db.update(edges).set({ data: { ...(edge.data as Json), relationId: "mm:1:edge_of-the-template" } }).where(eq(edges.id, edge.id));
  assert.equal(await recordRelationshipLinks(), 1);
  const after = (await storage.getProjectExportData(project.id)).views.flatMap((view) => view.edges).find((candidate) => candidate.id === edge.id)!;
  assert.equal(relationIdOf(after), right);
  assert.equal(await recordRelationshipLinks(), 0);
});
