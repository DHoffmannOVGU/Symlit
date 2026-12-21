import assert from "node:assert/strict";
import test from "node:test";
import { inArray } from "drizzle-orm";
import { db } from "../db";
import { withTestDatabase } from "../testing/test-db";
import { nodes, projects, users } from "@shared/schema";
import { setNodesData } from "./node-data";

withTestDatabase();

test("sets the data of the elements named, in chunks, and leaves the others as they are", async () => {
  const [user] = await db.insert(users).values({ username: "node-data" }).returning();
  const [project] = await db.insert(projects).values({ userId: user.id, name: "Node data", projectType: "instance" }).returning();
  // More than one chunk (1000 rows), to cross a statement boundary.
  const ids = Array.from({ length: 1201 }, (_, index) => `nd-${index}`);
  await db.insert(nodes).values(ids.map((id) => ({ id, projectId: project.id, type: "part", data: { label: id } })));

  const changed = ids.slice(0, 1200).map((id, index) => ({
    id,
    data: { label: `${id} "quoted" ü`, attributes: [{ id: "a", value: String(index), nested: { list: [1, null, true] } }] },
  }));
  await setNodesData(db, changed);
  await setNodesData(db, []);

  const stored = new Map(
    (await db.select({ id: nodes.id, data: nodes.data }).from(nodes).where(inArray(nodes.id, ids))).map((row) => [row.id, row.data]),
  );
  for (const row of changed) assert.deepEqual(stored.get(row.id), row.data);
  assert.deepEqual(stored.get("nd-1200"), { label: "nd-1200" }, "not named: untouched");
});
