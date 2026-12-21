import assert from "node:assert/strict";
import test from "node:test";
import { largeModelFile } from "@shared/perf/large-model";
import { storage } from "../storage";
import { withTestDatabase } from "../testing/test-db";
import { importProjectFile } from "./project-import";
import { validateProject, validateView } from "./model-validation";

withTestDatabase();

test("a whole model is validated with its project graph and metamodels loaded once", async () => {
  const owner = await storage.getOrCreateUser(`validate-${Math.random()}`);
  const { project } = await importProjectFile(largeModelFile({ elements: 60, areaDiagrams: 3 }), { userId: owner.id });
  const diagrams = (await storage.getViews(project.id)).filter((view) => view.viewType !== "pattern");
  assert.ok(diagrams.length >= 4);

  // What each diagram reports on its own, each issue once, as validateProject promises.
  const expected = new Map<string, unknown>();
  for (const diagram of diagrams) {
    for (const issue of (await validateView(diagram.id, { wholeModelChecks: false })) ?? []) {
      expected.set(`${issue.type}\u0000${issue.id}\u0000${issue.message}`, issue);
    }
  }

  // Whole projects read, by project id: the model's for its graph, its metamodel's for the relationships.
  const loads = new Map<number, number>();
  const exportData = storage.getProjectExportData.bind(storage);
  storage.getProjectExportData = async (projectId) => {
    loads.set(projectId, (loads.get(projectId) ?? 0) + 1);
    return exportData(projectId);
  };
  try {
    const issues = (await validateProject(project.id)) ?? [];
    const [metamodelId] = (project.referencedMetamodels as number[] | null) ?? [];
    assert.ok(metamodelId);
    assert.deepEqual(Object.fromEntries(loads), { [project.id]: 1, [metamodelId]: 1 });
    const reported = issues.filter((issue) => expected.has(`${issue.type}\u0000${issue.id}\u0000${issue.message}`));
    assert.deepEqual(reported, Array.from(expected.values()));
  } finally {
    storage.getProjectExportData = exportData;
  }
});
