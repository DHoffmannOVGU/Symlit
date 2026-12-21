import assert from "node:assert/strict";
import test from "node:test";
import { largeModelFile } from "@shared/perf/large-model";
import { storage } from "../storage";
import { withTestDatabase } from "../testing/test-db";
import { importProjectFile } from "./project-import";
import { validateProject, validateView } from "./model-validation";

withTestDatabase();

// #296: a formula problem shared by elements shown in different diagrams is
// one issue of the whole model, not one per way the diagrams group them.
test("whole-model Validate lists a grouped formula problem once, naming every element it touches", async () => {
  const file = largeModelFile({ elements: 60, areaDiagrams: 3 });
  for (const view of file.views) {
    for (const node of view.nodes) {
      const attributes = (node.data as { attributes?: Array<{ id: string; formula?: string }> }).attributes ?? [];
      for (const attribute of attributes) if (attribute.id === "attr-line-cost") attribute.formula = "[cost] * [quantity] * [discount]";
    }
  }
  const owner = await storage.getOrCreateUser(`grouped-${Math.random()}`);
  const { project } = await importProjectFile(file, { userId: owner.id });
  const diagrams = (await storage.getViews(project.id)).filter((view) => view.viewType !== "pattern");
  const aboutLineCost = (issue: { message: string }) => issue.message.startsWith('"line cost"') && issue.message.includes("invalid formula");

  // Each diagram groups the components it shows, so the diagrams word the problem differently.
  const perDiagram = new Set<string>();
  const shown = new Set<string>();
  for (const diagram of diagrams) {
    for (const issue of ((await validateView(diagram.id)) ?? []).filter(aboutLineCost)) {
      perDiagram.add(issue.message);
      [issue.id, ...(issue.relatedNodeIds ?? [])].forEach((id) => shown.add(id));
    }
  }
  assert.ok(perDiagram.size > 1, "the fixture shows the components in differently grouped diagrams");

  const issues = ((await validateProject(project.id)) ?? []).filter(aboutLineCost);
  assert.equal(issues.length, 1);
  const [issue] = issues;
  assert.deepEqual(new Set([issue.id, ...(issue.relatedNodeIds ?? [])]), shown);
  assert.match(issue.message, new RegExp(`of ${shown.size} elements`));
});
