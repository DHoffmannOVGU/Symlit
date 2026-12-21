import assert from "node:assert/strict";
import test from "node:test";
import { largeModelFile } from "@shared/perf/large-model";
import { storage } from "../storage";
import { withTestDatabase } from "../testing/test-db";
import { importProjectFile } from "./project-import";
import { validateProject, validateView } from "./model-validation";

withTestDatabase();

// #318: the editor reports an element whose type is abstract; the API's Validate must too.
test("Validate reports an element whose metamodel type is abstract", async () => {
  const file = largeModelFile({ elements: 20 });
  const typeNodes = (file.referencedMetamodels ?? []).flatMap((metamodel) => metamodel.views.flatMap((view) => view.nodes));
  const system = typeNodes.find((node) => (node.data as { label?: string }).label === "System");
  assert.ok(system, "the metamodel has a System type");
  (system.data as Record<string, unknown>).abstract = true;

  const owner = await storage.getOrCreateUser(`abstract-${Math.random()}`);
  const { project } = await importProjectFile(file, { userId: owner.id });
  const [diagram] = await storage.getViews(project.id);
  const abstractIssue = (issue: { message: string }) => issue.message.includes('has the abstract type "System"');

  const viewIssues = ((await validateView(diagram.id)) ?? []).filter(abstractIssue);
  assert.ok(viewIssues.length > 0, "the diagram's Validate names the elements of the abstract type");
  const projectIssues = ((await validateProject(project.id)) ?? []).filter(abstractIssue);
  const ids = (issues: { id: string }[]) => Array.from(new Set(issues.map((issue) => issue.id))).sort();
  assert.deepEqual(ids(projectIssues), ids(viewIssues), "the whole model's Validate names them too");
});
