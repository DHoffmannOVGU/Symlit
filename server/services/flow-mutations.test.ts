import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "../db";
import { withTestDatabase } from "../testing/test-db";
import { edges, nodeViews, nodes, projects, users, views } from "@shared/schema";
import {
  getFlow,
  getFlowRecovery,
  getFlows,
  syncFlow,
  validateFlowRecords,
} from "./flow-mutations";

withTestDatabase();

test("rejects malformed flow records before persistence", () => {
  assert.throws(
    () =>
      validateFlowRecords(
        [
          {
            id: "node-1",
            position: { x: Number.NaN, y: 20 },
            data: {},
          },
        ],
        [],
      ),
    /Expected number, received nan/,
  );

  assert.throws(
    () =>
      validateFlowRecords(
        [
          { id: "node-1", position: { x: 0, y: 0 }, data: {} },
        ],
        [
          {
            id: "edge-1",
            source: "node-1",
            target: "missing-node",
          },
        ],
      ),
    /does not reference a node/,
  );
});

test("recovers a corrupted saved view without losing valid nodes or relationships", async () => {
  const suffix = randomUUID();
  const username = `flow-recovery-${suffix}`;
  const validNodeIds = [`${suffix}-source`, `${suffix}-target`];
  const malformedNodeId = `${suffix}-bad-position`;
  const validEdgeId = `${suffix}-valid-edge`;
  const orphanEdgeId = `${suffix}-orphan-edge`;

  const [user] = await db.insert(users).values({ username }).returning();
  const [project] = await db
    .insert(projects)
    .values({
      userId: user.id,
      name: "Recovery integration fixture",
      projectType: "metamodel",
    })
    .returning();
  const [view] = await db
    .insert(views)
    .values({
      projectId: project.id,
      name: "Corrupted recovery fixture",
    })
    .returning();

  try {
    await db.insert(nodes).values([
      {
        id: validNodeIds[0],
        projectId: project.id,
        type: "part",
        data: { label: "Valid source" },
      },
      {
        id: validNodeIds[1],
        projectId: project.id,
        type: "part",
        data: { label: "Valid target" },
      },
      {
        id: malformedNodeId,
        projectId: project.id,
        type: "part",
        data: { label: "Invalid position" },
      },
      // Exists, but is not placed in this view: the relationship below is
      // dangling from the diagram's point of view. (Edges to elements that do
      // not exist at all are rejected by foreign keys.)
      {
        id: `${suffix}-missing-node`,
        projectId: project.id,
        type: "part",
        data: { label: "Not in this diagram" },
      },
    ]);
    await db.insert(nodeViews).values([
      {
        nodeId: validNodeIds[0],
        viewId: view.id,
        position: { x: 40, y: 80 },
      },
      {
        nodeId: validNodeIds[1],
        viewId: view.id,
        position: { x: 240, y: 80 },
      },
      {
        nodeId: malformedNodeId,
        viewId: view.id,
        position: { x: "not-a-number", y: 160 },
      },
    ]);
    await db.insert(edges).values([
      {
        id: validEdgeId,
        viewId: view.id,
        source: validNodeIds[0],
        target: validNodeIds[1],
        edgeType: "association",
        data: { label: "valid relationship" },
      },
      {
        id: orphanEdgeId,
        viewId: view.id,
        source: validNodeIds[0],
        target: `${suffix}-missing-node`,
        edgeType: "association",
        data: { label: "orphan relationship" },
      },
    ]);

    await assert.rejects(
      () => getFlow(view.id),
      /Expected number, received string/,
    );

    const recovery = await getFlowRecovery(view.id);
    assert.ok(recovery);
    assert.equal(recovery.issues.length, 2);
    assert.deepEqual(
      recovery.issues.map((issue) => [issue.type, issue.id, issue.field]),
      [
        ["node", malformedNodeId, "position.x"],
        ["edge", orphanEdgeId, "target"],
      ],
    );

    const repairedNodes = recovery.nodes
      .filter((node) => node.id !== malformedNodeId)
      .map((node) => ({
        id: node.id,
        type: node.type,
        position: node.position as { x: number; y: number },
        data: node.data,
        parentId: node.parentId ?? null,
      }));
    const repairedEdges = recovery.edges.filter(
      (edge) => edge.id === validEdgeId,
    );

    await syncFlow(view.id, repairedNodes, repairedEdges);

    const repairedFlow = await getFlow(view.id);
    assert.deepEqual(
      repairedFlow.nodes.map((node) => ({
        id: node.id,
        position: node.position,
        data: node.data,
      })),
      [
        {
          id: validNodeIds[0],
          position: { x: 40, y: 80 },
          data: { label: "Valid source" },
        },
        {
          id: validNodeIds[1],
          position: { x: 240, y: 80 },
          data: { label: "Valid target" },
        },
      ],
    );
    assert.deepEqual(
      repairedFlow.edges.map((edge) => ({
        id: edge.id,
        source: edge.source,
        target: edge.target,
        data: edge.data,
      })),
      [
        {
          id: validEdgeId,
          source: validNodeIds[0],
          target: validNodeIds[1],
          data: { label: "valid relationship", edgeType: "association" },
        },
      ],
    );
  } finally {
    await db.delete(nodeViews).where(eq(nodeViews.viewId, view.id));
    await db.delete(edges).where(eq(edges.viewId, view.id));
    await db.delete(nodes).where(
      inArray(nodes.id, [...validNodeIds, malformedNodeId]),
    );
    await db.delete(views).where(eq(views.id, view.id));
    await db.delete(projects).where(eq(projects.id, project.id));
    await db.delete(users).where(and(eq(users.id, user.id), eq(users.username, username)));
  }
});

test("getFlows loads several diagrams at once, each as getFlow does", async () => {
  const suffix = randomUUID();
  const [user] = await db.insert(users).values({ username: `flows-${suffix}` }).returning();
  const [project] = await db
    .insert(projects)
    .values({ userId: user.id, name: "Batch loading fixture", projectType: "metamodel" })
    .returning();
  const [first, second, empty] = await db
    .insert(views)
    .values([
      { projectId: project.id, name: "First" },
      { projectId: project.id, name: "Second" },
      { projectId: project.id, name: "Empty" },
    ])
    .returning();
  const node = (id: string, x: number) => ({ id: `${suffix}-${id}`, type: "partDefinition", position: { x, y: 0 }, data: { label: id } });
  await syncFlow(first.id, [node("a", 0), node("b", 100)], [{ id: `${suffix}-ab`, source: `${suffix}-a`, target: `${suffix}-b`, type: "association" }]);
  // "b" is shown in both diagrams, at another place in the second.
  await syncFlow(second.id, [node("b", 300), node("c", 400)], []);

  const unknownViewId = 2147483000;
  const flows = await getFlows([first.id, second.id, empty.id, unknownViewId]);
  assert.deepEqual(Array.from(flows.keys()), [first.id, second.id, empty.id, unknownViewId]);
  for (const viewId of [first.id, second.id, empty.id, unknownViewId]) {
    const single = await getFlow(viewId);
    const batch = flows.get(viewId)!;
    const byId = <T extends { id: string }>(items: T[]) => [...items].sort((a, b) => a.id.localeCompare(b.id));
    assert.deepEqual(byId(batch.nodes), byId(single.nodes));
    assert.deepEqual(byId(batch.edges), byId(single.edges));
  }
  assert.deepEqual(flows.get(second.id)!.nodes.find((n) => n.id === `${suffix}-b`)?.position, { x: 300, y: 0 });
  assert.equal(flows.get(first.id)!.edges.length, 1);
  assert.deepEqual(flows.get(empty.id), { nodes: [], edges: [] });
  assert.equal((await getFlows([])).size, 0);
});
