import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { desc, eq } from "drizzle-orm";
import { db } from "../db";
import { withTestDatabase } from "../testing/test-db";
import { projects, timelineSteps, users } from "@shared/schema";
import { SESSION_IDLE_MS } from "@shared/timeline";
import { getFlow, syncFlow } from "./flow-mutations";
import { createView } from "./view-mutations";
import { restoreTimeline, timelineClock } from "./timeline";

/*
 * A restore records only what it changed (netOps in timeline-engine.ts).
 * When it recorded every operation of the steps it undid, restoring and
 * undoing that restore, again and again further back, made each restore
 * three times as large as the one before: the 8th took 13 s for a diagram
 * of four elements.
 */

withTestDatabase();

let now = Date.parse("2026-12-20T09:00:00.000Z");
timelineClock.now = () => new Date(now);
const later = () => {
  now += SESSION_IDLE_MS / 10;
};

const el = (id: string, label: string, x: number) => ({ id, type: "part", position: { x, y: 0 }, data: { label } });

test("restoring and undoing it, further back each time, records no more than the model holds", async () => {
  const [user] = await db.insert(users).values({ username: `restore-growth-${randomUUID()}` }).returning();
  const [project] = await db.insert(projects).values({ userId: user.id, name: "Growth", projectType: "instance" }).returning();
  const view = await createView({ projectId: project.id, name: "Concept" });
  const id = (name: string) => `${project.id}-${name}`;

  // Ten saves: each adds an element and renames the one before.
  const points: Array<{ step: number; labels: string[] }> = [];
  const current: Array<ReturnType<typeof el>> = [];
  for (let index = 0; index < 10; index += 1) {
    if (current.length) current[current.length - 1] = { ...current[current.length - 1], data: { label: `Part ${index - 1} (done)` } };
    current.push(el(id(`n${index}`), `Part ${index}`, index * 120));
    later();
    await syncFlow(view.id, current, []);
    const [last] = await db.select({ id: timelineSteps.id }).from(timelineSteps).where(eq(timelineSteps.projectId, project.id)).orderBy(desc(timelineSteps.id)).limit(1);
    points.push({ step: last.id, labels: current.map((node) => node.data.label) });
  }

  const labels = async () => (await getFlow(view.id)).nodes.map((node) => (node.data as { label: string }).label).sort();
  for (const point of points.slice(0, -1).reverse()) {
    const [latest] = await db.select({ id: timelineSteps.id }).from(timelineSteps).where(eq(timelineSteps.projectId, project.id)).orderBy(desc(timelineSteps.id)).limit(1);
    later();
    await restoreTimeline(project.id, point.step);
    assert.deepEqual(await labels(), [...point.labels].sort());
    later();
    await restoreTimeline(project.id, latest.id);
    assert.deepEqual(await labels(), [...points[points.length - 1].labels].sort());
  }

  const restores = await db.select({ ops: timelineSteps.ops }).from(timelineSteps).where(eq(timelineSteps.projectId, project.id));
  const largest = Math.max(...restores.map((step) => (step.ops as unknown[]).length));
  // Ten elements with a placement each, and a rename for each that stays: never more than 20.
  assert.ok(largest <= 20, `the largest step holds ${largest} operations`);
});
