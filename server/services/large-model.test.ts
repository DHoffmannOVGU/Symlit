import assert from "node:assert/strict";
import test from "node:test";
import { largeModelFile } from "@shared/perf/large-model";
import { withCalculatedValues } from "@shared/related-formula";
import { storage } from "../storage";
import { withTestDatabase } from "../testing/test-db";
import { currentRevision, getFlow } from "./flow-mutations";
import { importProjectFile } from "./project-import";

// A model larger than one insert batch (1000 rows): importing, loading and
// saving it keeps every element, placement and relationship. Timings for
// larger sizes: `npx tsx script/perf-large-model.ts`.

withTestDatabase();

test("a large model is imported, loaded and saved completely", async () => {
  const file = largeModelFile({ elements: 1500, areaDiagrams: 2 });
  const everything = file.views![0];
  const owner = await storage.getOrCreateUser(`large-${Math.random()}`);
  const { firstViewId, project } = await importProjectFile(file, { userId: owner.id });
  assert.ok(firstViewId);

  const flow = await getFlow(firstViewId);
  assert.equal(flow.nodes.length, everything.nodes!.length);
  assert.equal(flow.edges.length, everything.edges!.length);
  const areas = (await storage.getViews(project.id)).filter((view) => view.name.startsWith("Area"));
  assert.equal(areas.length, 2);
  for (const area of areas) assert.equal((await getFlow(area.id)).nodes.length, everything.nodes!.length / 2);

  // Saving with one element moved and one renamed writes all of them back.
  const [first, second, ...rest] = flow.nodes;
  const saved = await storage.syncFlow(
    firstViewId,
    [
      { ...first, position: { x: first.position.x + 40, y: first.position.y } },
      { ...second, data: { ...(second.data as object), label: "Renamed" } },
      ...rest,
    ],
    flow.edges,
    { baseRevision: await currentRevision(firstViewId) ?? undefined },
  );
  const reloaded = await getFlow(firstViewId);
  assert.equal(saved.revision, await currentRevision(firstViewId));
  assert.equal(reloaded.nodes.length, flow.nodes.length);
  assert.equal(reloaded.edges.length, flow.edges.length);
  const byId = new Map(reloaded.nodes.map((node) => [node.id, node]));
  assert.equal(byId.get(first.id)!.position.x, first.position.x + 40);
  assert.equal((byId.get(second.id)!.data as { label: string }).label, "Renamed");

  // The formulas over the whole model are calculated (a system adds up its components' masses).
  const [calculated] = withCalculatedValues([{ id: firstViewId, nodes: reloaded.nodes, edges: reloaded.edges }]);
  const system = calculated.nodes.find((node) => (node.data as { type?: string }).type === "System")!;
  const totalMass = (system.data as { attributes: Array<{ id: string; value: string }> }).attributes.find(
    (attribute) => attribute.id === "attr-total-mass",
  )!;
  assert.match(totalMass.value, /^\d+$/);
});
