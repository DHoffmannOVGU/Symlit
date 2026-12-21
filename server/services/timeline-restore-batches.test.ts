import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { withTestDatabase } from "../testing/test-db";
import { edges, nodes, nodeViews, projects, users, views } from "@shared/schema";
import { SESSION_IDLE_MS } from "@shared/timeline";
import { getFlow, syncFlow } from "./flow-mutations";
import { createView, deleteView } from "./view-mutations";
import { canonical } from "./timeline-engine";
import { getTimeline, restoreTimeline, timelineClock } from "./timeline";

/*
 * A restore writes neighbouring creations and deletions of one kind together,
 * in chunks (writeOps in timeline.ts). These cases cross a chunk boundary and
 * put rows of several diagrams into one run of deletions.
 */

withTestDatabase();

let now = Date.parse("2026-12-17T09:00:00.000Z");
timelineClock.now = () => new Date(now);
const save = async (...args: Parameters<typeof syncFlow>) => {
  now += SESSION_IDLE_MS / 10;
  return syncFlow(...args);
};

async function setup() {
  const [user] = await db.insert(users).values({ username: `restore-batches-${randomUUID()}` }).returning();
  const [project] = await db.insert(projects).values({ userId: user.id, name: "Batches", projectType: "instance" }).returning();
  return { project, prefix: randomUUID().slice(0, 8) };
}

const chain = (prefix: string, count: number) => {
  const flowNodes = Array.from({ length: count }, (_, index) => ({
    id: `${prefix}-n${index}`,
    type: "part",
    position: { x: index * 10, y: 0 },
    data: { label: `Element ${index}` },
  }));
  const flowEdges = flowNodes.slice(1).map((node, index) => ({
    id: `${prefix}-e${index}`,
    source: flowNodes[index].id,
    target: node.id,
    edgeType: "association" as const,
    sourceHandle: "right",
    targetHandle: "left",
  }));
  return { flowNodes, flowEdges };
};

/** Everything stored for a project, in a form two reads can be compared in. */
async function storedProject(projectId: number) {
  const viewRows = await db.select().from(views).where(eq(views.projectId, projectId));
  const flows = [];
  for (const view of viewRows.sort((a, b) => a.id - b.id)) {
    const flow = await getFlow(view.id);
    flows.push({
      id: view.id,
      name: view.name,
      nodes: flow.nodes.map((node) => [node.id, node.type, node.data, node.position, node.parentId ?? null]).sort(),
      edges: flow.edges.map((edge) => [edge.id, edge.source, edge.target, edge.edgeType, edge.data]).sort(),
    });
  }
  const own = await db.select({ id: nodes.id }).from(nodes).where(eq(nodes.projectId, projectId));
  return canonical({ flows, nodeIds: own.map((row) => row.id).sort() });
}

test("restoring a deleted diagram larger than one chunk brings back every element, placement and relationship", async () => {
  const { project, prefix } = await setup();
  const view = await createView({ projectId: project.id, name: "Large" });
  const { flowNodes, flowEdges } = chain(prefix, 1201);
  await save(view.id, flowNodes, flowEdges);
  const before = await storedProject(project.id);
  const [lastBefore] = (await getTimeline(project.id)).steps.slice(-1);

  await deleteView(view.id);
  assert.equal((await db.select().from(nodes).where(eq(nodes.projectId, project.id))).length, 0);

  const result = await restoreTimeline(project.id, lastBefore.id);
  assert.equal(result.undoneSteps, 1);
  assert.deepEqual(await storedProject(project.id), before);
  assert.equal((await db.select().from(nodeViews).where(eq(nodeViews.viewId, view.id))).length, 1201);
  assert.equal((await db.select().from(edges).where(eq(edges.viewId, view.id))).length, 1200);
});

test("one restore removes what was added in several diagrams, and only that", async () => {
  const { project, prefix } = await setup();
  const first = await createView({ projectId: project.id, name: "First" });
  const second = await createView({ projectId: project.id, name: "Second" });
  const a = chain(`${prefix}-a`, 3);
  const b = chain(`${prefix}-b`, 3);
  await save(first.id, a.flowNodes, a.flowEdges.slice(0, 1));
  await save(second.id, b.flowNodes, b.flowEdges.slice(0, 1));
  const before = await storedProject(project.id);
  const [lastBefore] = (await getTimeline(project.id)).steps.slice(-1);

  // A relationship added in each diagram, then one more element in each.
  await save(first.id, a.flowNodes, a.flowEdges);
  await save(second.id, b.flowNodes, b.flowEdges);
  const extra = (id: string) => ({ id, type: "part", position: { x: 500, y: 0 }, data: { label: id } });
  await save(first.id, [...a.flowNodes, extra(`${prefix}-a-extra`)], a.flowEdges);
  await save(second.id, [...b.flowNodes, extra(`${prefix}-b-extra`)], b.flowEdges);

  const result = await restoreTimeline(project.id, lastBefore.id);
  assert.equal(result.undoneSteps, 4);
  assert.deepEqual(await storedProject(project.id), before);
});
