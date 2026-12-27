import assert from "node:assert/strict";
import test from "node:test";
import type { SyncFlowNodeInput } from "@shared/flow-inputs";
import { dbDriver } from "../db";
import { storage } from "../storage";
import { withTestDatabase } from "../testing/test-db";
import { getFlows } from "./flow-mutations";
import { readInSteps } from "./read-steps";
import { restoreTimeline, timelineFlowAt } from "./timeline";

// The embedded database breaks on an answer or a statement of more than 16 MB,
// and every query after it fails too (#529). Diagrams of 7 MB can each be saved.

withTestDatabase();

const ELEMENTS = 1400;
const elements = (prefix: string, word: string): SyncFlowNodeInput[] =>
  Array.from({ length: ELEMENTS }, (_, index) => ({
    id: `${prefix}-${index}`,
    type: "part",
    position: { x: index, y: 0 },
    data: { label: `Element ${index}`, description: `${word} ${index} `.repeat(500).slice(0, 5000) },
  }));

test("a project of 21 MB is read completely, and the database keeps answering", async () => {
  const user = await storage.getOrCreateUser(`large-${Math.random()}`);
  const project = await storage.createProject({ name: "Large", userId: user.id, projectType: "instance" });
  const saved = new Map<number, SyncFlowNodeInput[]>();
  for (const name of ["First", "Second", "Third"]) {
    const view = await storage.createView({ projectId: project.id, name, viewType: "view" });
    saved.set(view.id, elements(`${project.id}-${name}`, name));
    await storage.syncFlow(view.id, saved.get(view.id)!, []);
  }
  const [first] = Array.from(saved.keys());

  const flows = await getFlows(Array.from(saved.keys()));
  for (const [viewId, nodes] of Array.from(saved)) {
    const byId = new Map(flows.get(viewId)!.nodes.map((node) => [node.id, node]));
    assert.equal(flows.get(viewId)!.nodes.length, ELEMENTS);
    for (const node of nodes) {
      assert.deepEqual(byId.get(node.id)?.data, node.data);
      assert.deepEqual(byId.get(node.id)?.position, node.position);
    }
  }

  // Looking back reads the whole project and every step since.
  assert.deepEqual(await timelineFlowAt(project.id, first, 0), { exists: false, nodes: [], edges: [] });

  // Undoing all of it would be one step of 21 MB: refused by the embedded database, with nothing changed.
  if (dbDriver === "pglite") {
    await assert.rejects(restoreTimeline(project.id, 0), (error: Error & { status?: number }) => {
      assert.equal(error.status, 413);
      assert.match(error.message, /more than 12 MB of the project at once/);
      return true;
    });
    assert.equal((await storage.getViews(project.id)).length, 3);
  }
  assert.equal((await storage.getFlow(first)).nodes.length, ELEMENTS);
});

test("rows are read in steps by size and number, in their order", async () => {
  const asked: Array<string[] | undefined> = [];
  const read = async (keys: string[] | undefined) => {
    asked.push(keys);
    return keys ?? ["all"];
  };
  const rows = (...sizes: number[]) => sizes.map((bytes, index) => ({ key: `r${index}`, bytes }));
  const limits = { bytes: 10, rows: 3 };

  assert.deepEqual(await readInSteps(rows(), read, limits), []);
  assert.deepEqual(asked, []);
  // What fits is read at once, without naming the rows.
  assert.deepEqual(await readInSteps(rows(4, 6), read, limits), ["all"]);
  assert.deepEqual(asked.splice(0), [undefined]);
  // A row above the limit is read alone.
  assert.deepEqual(await readInSteps(rows(4, 6, 1, 20, 2, 2, 2, 2), read, limits), ["r0", "r1", "r2", "r3", "r4", "r5", "r6", "r7"]);
  assert.deepEqual(asked, [["r0", "r1"], ["r2"], ["r3"], ["r4", "r5", "r6"], ["r7"]]);
});
