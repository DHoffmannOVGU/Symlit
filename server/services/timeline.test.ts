import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { beforeEach, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { withTestDatabase } from "../testing/test-db";
import { edges, nodes, nodeViews, projects, timelineGroups, timelineSteps, users, views } from "@shared/schema";
import { SESSION_IDLE_MS, STEP_BULK_THRESHOLD, STEP_MERGE_WINDOW_MS, TIMELINE_STEP_LIMIT, type TimelineOp } from "@shared/timeline";
import { FlowConflictError, getFlow, insertNodeIntoView, syncFlow } from "./flow-mutations";
import { createView, deleteView } from "./view-mutations";
import { canonical } from "./timeline-engine";
import {
  createSessionGroup,
  deleteGroup,
  endGroup,
  getTimeline,
  moveSteps,
  restoreTimeline,
  startDomain,
  startSession,
  timelineClock,
  TimelineError,
  timelineFlowAt,
  updateGroup,
} from "./timeline";

withTestDatabase();

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** The timeline's clock: every save happens two minutes after the one before unless a test says otherwise. */
let now = Date.parse("2026-12-06T09:00:00.000Z");
timelineClock.now = () => new Date(now);
const advance = (ms: number) => {
  now += ms;
};
const MINUTE = 60_000;
beforeEach(() => advance(SESSION_IDLE_MS * 4));

async function makeProject(overrides: Partial<typeof projects.$inferInsert> = {}) {
  const [user] = await db.insert(users).values({ username: `timeline-${randomUUID()}` }).returning();
  const [project] = await db
    .insert(projects)
    .values({ userId: user.id, name: "Gripper", projectType: "instance", ...overrides })
    .returning();
  return project;
}

/** A project with one diagram, and ids that are unique to it. */
async function setup(overrides: Partial<typeof projects.$inferInsert> = {}) {
  const project = await makeProject(overrides);
  const view = await createView({ projectId: project.id, name: "Concept" });
  const prefix = randomUUID().slice(0, 8);
  return { project, view, id: (name: string) => `${prefix}-${name}` };
}

const el = (id: string, label: string, x = 0, extra: Record<string, unknown> = {}) => ({
  id,
  type: "part",
  position: { x, y: 0 },
  data: { label, ...extra },
});

const rel = (id: string, source: string, target: string, label?: string) => ({
  id,
  source,
  target,
  edgeType: "association" as const,
  sourceHandle: "right",
  targetHandle: "left",
  ...(label ? { data: { label } } : {}),
});

type SaveNodes = Parameters<typeof syncFlow>[1];
type SaveEdges = Parameters<typeof syncFlow>[2];

/** Saves a diagram, a while after the save before (so that changes do not merge unless a test wants them to). */
async function save(viewId: number, flowNodes: SaveNodes, flowEdges: SaveEdges = [], gap = 2 * MINUTE) {
  advance(gap);
  return syncFlow(viewId, flowNodes, flowEdges);
}

const steps = async (projectId: number) => (await getTimeline(projectId)).steps;
const titles = async (projectId: number) => (await steps(projectId)).map((step) => step.title);
const lastStep = async (projectId: number) => (await steps(projectId)).at(-1)!;

/** A diagram's content in a form two reads can be compared in. */
const comparable = (flow: { nodes: Array<Record<string, unknown>>; edges: Array<Record<string, unknown>> }) =>
  canonical({
    nodes: flow.nodes
      .map((node) => ({ id: node.id, type: node.type, data: node.data, position: node.position, parentId: node.parentId ?? null, projectId: node.projectId }))
      .sort((a, b) => String(a.id).localeCompare(String(b.id))),
    edges: flow.edges
      .map((edge) => ({
        id: edge.id,
        source: edge.source,
        target: edge.target,
        edgeType: edge.edgeType,
        sourceHandle: edge.sourceHandle ?? null,
        targetHandle: edge.targetHandle ?? null,
        data: edge.data ?? null,
      }))
      .sort((a, b) => String(a.id).localeCompare(String(b.id))),
  });

const stored = async (viewId: number) => comparable(await getFlow(viewId));
const asOf = async (projectId: number, viewId: number, step: number) => {
  const flow = await timelineFlowAt(projectId, viewId, step);
  assert.equal(flow.exists, true, `the diagram exists at step ${step}`);
  return comparable(flow);
};

/** Every relationship connects elements of its diagram and every element is placed somewhere. */
async function assertProjectValid(projectId: number) {
  const viewRows = await db.select().from(views).where(eq(views.projectId, projectId));
  const placed = new Set<string>();
  for (const view of viewRows) {
    const placements = await db.select().from(nodeViews).where(eq(nodeViews.viewId, view.id));
    const here = new Set(placements.map((row) => row.nodeId));
    placements.forEach((row) => placed.add(row.nodeId));
    for (const edge of await db.select().from(edges).where(eq(edges.viewId, view.id))) {
      assert.ok(here.has(edge.source) && here.has(edge.target), `relationship ${edge.id} connects elements of its diagram`);
    }
  }
  for (const node of await db.select().from(nodes).where(eq(nodes.projectId, projectId))) {
    assert.ok(placed.has(node.id), `element ${node.id} is placed somewhere`);
  }
}

async function rejects(action: () => Promise<unknown>, status: number, message?: RegExp) {
  await assert.rejects(action, (error: unknown) => {
    assert.ok(error instanceof TimelineError, `a TimelineError, not ${String(error)}`);
    assert.equal(error.status, status);
    if (message) assert.match(error.message, message);
    return true;
  });
}

// ---------------------------------------------------------------------------
// Recording
// ---------------------------------------------------------------------------

describe("recording steps", () => {
  test("a new project has an empty timeline", async () => {
    const project = await makeProject();
    assert.deepEqual(await getTimeline(project.id), { steps: [], totalSteps: 0, sessions: [], sessionGroups: [], domains: [], currentDomainId: null });
  });

  test("creating a diagram and saving it are steps, one per element and relationship", async () => {
    const { project, view, id } = await setup();
    await save(view.id, [el(id("frame"), "Frame"), el(id("motor"), "Motor", 200)], [rel(id("fm"), id("frame"), id("motor"))]);

    const timeline = await getTimeline(project.id);
    assert.deepEqual(
      timeline.steps.map((step) => [step.kind, step.title]),
      [
        ["diagram-created", 'Created the diagram "Concept"'],
        ["element-added", 'Added "Frame"'],
        ["element-added", 'Added "Motor"'],
        ["relationship-added", 'Connected "Frame" → "Motor"'],
      ],
    );
    assert.equal(timeline.totalSteps, 4);
    for (const step of timeline.steps) {
      assert.equal(step.viewId, view.id);
      assert.equal(step.viewName, "Concept");
      assert.equal(step.count, 1);
      assert.equal(step.domainId, null);
    }
    assert.ok(timeline.steps.every((step, index, all) => index === 0 || step.id > all[index - 1].id), "in the order they happened");
    assert.equal(timeline.steps[3].createdAt, new Date(now).toISOString());
  });

  test("saving again without a change adds nothing", async () => {
    const { project, view, id } = await setup();
    const flow = [el(id("a"), "A"), el(id("b"), "B", 100)];
    await save(view.id, flow, [rel(id("ab"), id("a"), id("b"))]);
    const before = await steps(project.id);
    await save(view.id, flow, [rel(id("ab"), id("a"), id("b"))]);
    await save(view.id, flow, [rel(id("ab"), id("a"), id("b"))]);
    assert.deepEqual(await steps(project.id), before);
  });

  test("each kind of change gets its step", async () => {
    const { project, view, id } = await setup();
    await save(view.id, [el(id("a"), "A"), el(id("b"), "B", 100), el(id("c"), "C", 200)], [rel(id("ab"), id("a"), id("b")), rel(id("bc"), id("b"), id("c"))]);
    const base = (await steps(project.id)).length;

    await save(
      view.id,
      // a renamed, b moved, c deleted (and with it b-c), a-b turned around, d added and connected.
      [el(id("a"), "Alpha"), el(id("b"), "B", 150), el(id("d"), "D", 300)],
      [rel(id("ab"), id("b"), id("a")), rel(id("ad"), id("a"), id("d"))],
    );
    assert.deepEqual((await titles(project.id)).slice(base), [
      'Added "D"',
      'Renamed "A" to "Alpha"',
      'Connected "Alpha" → "D"',
      'Changed the relationship "B" → "Alpha"',
      'Removed the relationship "B" → "C"',
      'Removed "C"',
      'Moved "B"',
    ]);
    await assertProjectValid(project.id);
  });

  test(`more than ${STEP_BULK_THRESHOLD} of a kind in one save are one step`, async () => {
    const { project, view, id } = await setup();
    const many = Array.from({ length: STEP_BULK_THRESHOLD + 3 }, (_, index) => el(id(`n${index}`), `N${index}`, index * 50));
    await save(view.id, many);
    const added = await lastStep(project.id);
    assert.equal(added.title, `Added ${STEP_BULK_THRESHOLD + 3} elements`);
    assert.equal(added.count, STEP_BULK_THRESHOLD + 3);

    await save(view.id, []);
    assert.equal((await lastStep(project.id)).title, `Removed ${STEP_BULK_THRESHOLD + 3} elements`);
    assert.equal((await db.select().from(nodes).where(eq(nodes.projectId, project.id))).length, 0);
  });

  test("a recalculated value is not a step", async () => {
    const { project, view, id } = await setup();
    const frame = (total: string) =>
      el(id("frame"), "Frame", 0, {
        attributes: [
          { id: "mass", name: "mass", type: "number", value: "2" },
          { id: "total", name: "total", type: "derived", formula: "[mass] * 2", value: total },
        ],
      });
    await save(view.id, [frame("4")]);
    const before = await steps(project.id);
    await save(view.id, [frame("4.0")]);
    assert.deepEqual(await steps(project.id), before);
  });

  test("a pattern has no timeline", async () => {
    const { project, id } = await setup();
    const [pattern] = await db.insert(views).values({ projectId: project.id, name: "Snippet", viewType: "pattern" }).returning();
    const before = await steps(project.id);
    await save(pattern.id, [el(id("p1"), "P1"), el(id("p2"), "P2", 100)], [rel(id("p12"), id("p1"), id("p2"))]);
    await save(pattern.id, [el(id("p1"), "Renamed")]);
    await deleteView(pattern.id);
    assert.deepEqual(await steps(project.id), before);
  });

  test("a save that is refused records nothing", async () => {
    const { project, view, id } = await setup();
    await save(view.id, [el(id("a"), "A")]);
    const before = await steps(project.id);
    const content = await stored(view.id);

    // An element of a project this one does not reference: refused inside the transaction.
    const stranger = await setup();
    await save(stranger.view.id, [el(stranger.id("x"), "X")]);
    await assert.rejects(() => save(view.id, [el(id("a"), "Changed"), el(id("new"), "New", 100), el(stranger.id("x"), "X", 200)]), /does not reference/);
    // A save based on an outdated revision.
    await assert.rejects(() => syncFlow(view.id, [el(id("a"), "Changed")], [], { baseRevision: "outdated" }), FlowConflictError);
    // A relationship to an element that is not in the diagram.
    await assert.rejects(() => syncFlow(view.id, [el(id("a"), "Changed")], [rel(id("bad"), id("a"), id("missing"))]));

    assert.deepEqual(await steps(project.id), before);
    assert.deepEqual(await stored(view.id), content);
  });

  test("an element shown in two diagrams: placing, taking off and deleting are told apart", async () => {
    const { project, view, id } = await setup();
    const second = await createView({ projectId: project.id, name: "Detail" });
    await save(view.id, [el(id("a"), "A")]);
    const base = (await steps(project.id)).length;

    await save(second.id, [el(id("a"), "A", 40)]);
    await save(view.id, []);
    await save(second.id, []);
    const recorded = (await steps(project.id)).slice(base);
    assert.deepEqual(
      recorded.map((step) => [step.kind, step.title, step.viewName]),
      [
        ["element-placed", 'Placed "A" in the diagram', "Detail"],
        ["element-unplaced", 'Took "A" off the diagram', "Concept"],
        ["element-removed", 'Removed "A"', "Detail"],
      ],
    );
  });

  test("an element put in a diagram from the sidebar is a step; one that is already there is not", async () => {
    const { project, view, id } = await setup();
    const second = await createView({ projectId: project.id, name: "Detail" });
    await save(view.id, [el(id("a"), "Arm")]);
    const base = (await steps(project.id)).length;

    advance(2 * MINUTE);
    await insertNodeIntoView(second.id, id("a"), { x: 5, y: 6 });
    await insertNodeIntoView(second.id, id("a"), { x: 50, y: 60 });
    const recorded = (await steps(project.id)).slice(base);
    assert.deepEqual(recorded.map((step) => [step.kind, step.title, step.viewId]), [["element-placed", 'Placed "Arm" in the diagram', second.id]]);
    await assert.rejects(() => insertNodeIntoView(second.id, "no-such-element", { x: 0, y: 0 }), /Element not found/);
    assert.equal((await steps(project.id)).length, base + 1);
  });

  test("a step names its diagram as it is called now", async () => {
    const { project, view, id } = await setup();
    await save(view.id, [el(id("a"), "A")]);
    await db.update(views).set({ name: "System context" }).where(eq(views.id, view.id));
    assert.deepEqual(new Set((await steps(project.id)).map((step) => step.viewName)), new Set(["System context"]));

    // A deleted diagram keeps the name it had.
    await deleteView(view.id);
    const afterDelete = await steps(project.id);
    assert.equal(afterDelete.at(-1)!.title, 'Deleted the diagram "System context"');
    assert.ok(afterDelete.every((step) => step.viewName !== null));
  });

  test("only the newest steps are listed, and the total says how many there are", async () => {
    const { project, view } = await setup();
    const [session] = await db.select().from(timelineGroups).where(eq(timelineGroups.projectId, project.id));
    const extra = TIMELINE_STEP_LIMIT + 5;
    for (let offset = 0; offset < extra; offset += 500) {
      await db.insert(timelineSteps).values(
        Array.from({ length: Math.min(500, extra - offset) }, (_, index) => ({
          projectId: project.id,
          viewId: view.id,
          viewName: "Concept",
          kind: "layout",
          title: `Step ${offset + index}`,
          ops: [] as TimelineOp[],
          sessionId: session.id,
          createdAt: new Date(now),
        })),
      );
    }
    const timeline = await getTimeline(project.id);
    assert.equal(timeline.steps.length, TIMELINE_STEP_LIMIT);
    assert.equal(timeline.totalSteps, extra + 1);
    assert.equal(timeline.steps.at(-1)!.title, `Step ${extra - 1}`);
    assert.equal(timeline.steps[0].title, "Step 5", "the oldest are left out");
  });

  test("deleting a project removes its timeline", async () => {
    const { project, view, id } = await setup();
    await save(view.id, [el(id("a"), "A")]);
    await startDomain(project.id, { name: "Conceptual" });
    await db.delete(projects).where(eq(projects.id, project.id));
    assert.equal((await db.select().from(timelineSteps).where(eq(timelineSteps.projectId, project.id))).length, 0);
    assert.equal((await db.select().from(timelineGroups).where(eq(timelineGroups.projectId, project.id))).length, 0);
  });
});

describe("steps that merge", () => {
  test("changes to one element shortly after each other are one step", async () => {
    const { project, view, id } = await setup();
    await save(view.id, [el(id("a"), "M")]);
    const base = (await steps(project.id)).length;

    await save(view.id, [el(id("a"), "Mo")], [], 2000);
    await save(view.id, [el(id("a"), "Mot")], [], 2000);
    await save(view.id, [el(id("a"), "Motor")], [], 2000);
    const recorded = (await steps(project.id)).slice(base);
    assert.deepEqual(recorded.map((step) => step.title), ['Renamed "M" to "Motor"']);
    assert.equal(recorded[0].createdAt, new Date(now).toISOString(), "the step carries the time of the last change");
  });

  test("a change that takes the last step back removes it", async () => {
    const { project, view, id } = await setup();
    await save(view.id, [el(id("a"), "Motor")]);
    const before = await steps(project.id);
    await save(view.id, [el(id("a"), "Engine")], [], 2000);
    await save(view.id, [el(id("a"), "Motor")], [], 2000);
    assert.deepEqual(await steps(project.id), before);
  });

  test("after the merge window, or with another step in between, a change is its own step", async () => {
    const { project, view, id } = await setup();
    await save(view.id, [el(id("a"), "A"), el(id("b"), "B", 100)]);
    const base = (await steps(project.id)).length;

    await save(view.id, [el(id("a"), "A1"), el(id("b"), "B", 100)], [], 2000);
    await save(view.id, [el(id("a"), "A2"), el(id("b"), "B", 100)], [], STEP_MERGE_WINDOW_MS + 1000);
    await save(view.id, [el(id("a"), "A2"), el(id("b"), "B1", 100)], [], 2000);
    await save(view.id, [el(id("a"), "A3"), el(id("b"), "B1", 100)], [], 2000);
    assert.deepEqual((await titles(project.id)).slice(base), [
      'Renamed "A" to "A1"',
      'Renamed "A1" to "A2"',
      'Renamed "B" to "B1"',
      'Renamed "A2" to "A3"',
    ]);
  });

  test("a save with several changes never merges", async () => {
    const { project, view, id } = await setup();
    await save(view.id, [el(id("a"), "A"), el(id("b"), "B", 100)]);
    await save(view.id, [el(id("a"), "A1"), el(id("b"), "B", 100)], [], 2000);
    const base = (await steps(project.id)).length;
    await save(view.id, [el(id("a"), "A2"), el(id("b"), "B2", 100)], [], 2000);
    assert.equal((await steps(project.id)).length, base + 2);
  });

  test("arranging a diagram over several saves is one step, however long it takes", async () => {
    const { project, view, id } = await setup();
    await save(view.id, [el(id("a"), "A", 0), el(id("b"), "B", 100)]);
    const base = (await steps(project.id)).length;

    await save(view.id, [el(id("a"), "A", 10), el(id("b"), "B", 100)], [], 5 * MINUTE);
    await save(view.id, [el(id("a"), "A", 20), el(id("b"), "B", 150)], [], 5 * MINUTE);
    let recorded = (await steps(project.id)).slice(base);
    assert.deepEqual(recorded.map((step) => [step.title, step.count]), [["Arranged 2 elements", 2]]);

    // One element moved back to where it started: only the other is left in the step.
    await save(view.id, [el(id("a"), "A", 20), el(id("b"), "B", 100)], [], 5 * MINUTE);
    recorded = (await steps(project.id)).slice(base);
    assert.deepEqual(recorded.map((step) => [step.title, step.count]), [['Moved "A"', 1]]);

    // Both back: no step left.
    await save(view.id, [el(id("a"), "A", 0), el(id("b"), "B", 100)], [], 5 * MINUTE);
    assert.equal((await steps(project.id)).length, base);
  });

  test("steps in different diagrams, sessions or domain phases do not merge", async () => {
    const { project, view, id } = await setup();
    const second = await createView({ projectId: project.id, name: "Detail" });
    await save(view.id, [el(id("a"), "A", 0)]);
    await save(second.id, [el(id("a"), "A", 0)]);
    const base = (await steps(project.id)).length;

    await save(view.id, [el(id("a"), "A", 10)], [], 2000);
    await save(second.id, [el(id("a"), "A", 10)], [], 2000);
    assert.equal((await steps(project.id)).length, base + 2, "another diagram");

    await startDomain(project.id, { name: "Mechanical" });
    await save(second.id, [el(id("a"), "A", 20)], [], 2000);
    assert.equal((await steps(project.id)).length, base + 3, "another domain phase");

    await startSession(project.id);
    await save(second.id, [el(id("a"), "A", 30)], [], 2000);
    assert.equal((await steps(project.id)).length, base + 4, "another session");

    await save(second.id, [el(id("a"), "A", 40)], [], 2000);
    assert.equal((await steps(project.id)).length, base + 4, "the same again merges");
  });
});

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

describe("session groups", () => {
  test("the first step starts the first session", async () => {
    const { project, view } = await setup();
    const timeline = await getTimeline(project.id);
    assert.equal(timeline.sessions.length, 1);
    assert.equal(timeline.sessions[0].name, "Session 1");
    assert.equal(timeline.sessions[0].endedAt, null);
    assert.equal(timeline.sessions[0].color, null);
    assert.equal(timeline.steps[0].sessionId, timeline.sessions[0].id);
    assert.equal(view.projectId, project.id);
  });

  test("work after a break is a new session; the old one ends at its last step", async () => {
    const { project, view, id } = await setup();
    await save(view.id, [el(id("a"), "A")]);
    const lastOfFirst = new Date(now).toISOString();

    await save(view.id, [el(id("a"), "A"), el(id("b"), "B", 100)], [], SESSION_IDLE_MS - 1000);
    assert.equal((await getTimeline(project.id)).sessions.length, 1, "just inside the break: the same session");
    const endOfFirst = new Date(now).toISOString();
    assert.notEqual(endOfFirst, lastOfFirst);

    await save(view.id, [el(id("a"), "A"), el(id("b"), "B", 100), el(id("c"), "C", 200)], [], SESSION_IDLE_MS + 1000);
    const timeline = await getTimeline(project.id);
    assert.deepEqual(timeline.sessions.map((session) => session.name), ["Session 1", "Session 2"]);
    assert.equal(timeline.sessions[0].endedAt, endOfFirst);
    assert.equal(timeline.sessions[1].endedAt, null);
    assert.equal(timeline.sessions[1].startedAt, new Date(now).toISOString());
    assert.deepEqual(
      timeline.steps.map((step) => step.sessionId),
      [timeline.sessions[0].id, timeline.sessions[0].id, timeline.sessions[0].id, timeline.sessions[1].id],
    );
  });

  test("a session can be started by hand, with or without a name, and renamed", async () => {
    const { project, view, id } = await setup();
    await save(view.id, [el(id("a"), "A")]);
    const review = await startSession(project.id, "Design review");
    assert.equal(review.kind, "session");
    assert.equal(review.name, "Design review");
    await save(view.id, [el(id("a"), "A"), el(id("b"), "B", 100)], [], 2000);

    let timeline = await getTimeline(project.id);
    assert.deepEqual(timeline.sessions.map((session) => [session.name, session.endedAt !== null]), [["Session 1", true], ["Design review", false]]);
    assert.equal(timeline.steps.at(-1)!.sessionId, review.id);

    const unnamed = await startSession(project.id);
    assert.equal(unnamed.name, "Session 3");
    const renamed = await updateGroup(project.id, review.id, { name: "Review with ATA" });
    assert.equal(renamed.name, "Review with ATA");
    timeline = await getTimeline(project.id);
    assert.deepEqual(timeline.sessions.map((session) => session.name), ["Session 1", "Review with ATA", "Session 3"]);
    assert.deepEqual(timeline.sessions.map((session) => session.endedAt !== null), [true, true, false]);
  });

  test("a session started by hand waits for its first step, however long", async () => {
    const { project, view, id } = await setup();
    const waiting = await startSession(project.id, "Tomorrow");
    await save(view.id, [el(id("a"), "A")], [], SESSION_IDLE_MS * 10);
    const timeline = await getTimeline(project.id);
    assert.equal(timeline.steps.at(-1)!.sessionId, waiting.id);
    assert.equal(timeline.sessions.length, 2);
  });

  test("an ended session takes no more steps", async () => {
    const { project, view, id } = await setup();
    const first = (await getTimeline(project.id)).sessions[0];
    const ended = await endGroup(project.id, first.id);
    assert.equal(ended.endedAt, new Date(now).toISOString());
    await save(view.id, [el(id("a"), "A")], [], 2000);
    const timeline = await getTimeline(project.id);
    assert.equal(timeline.sessions.length, 2);
    assert.notEqual(timeline.steps.at(-1)!.sessionId, first.id);
  });

  test("sessions of different projects are counted apart", async () => {
    const one = await setup();
    const two = await setup();
    await startSession(one.project.id);
    assert.deepEqual((await getTimeline(one.project.id)).sessions.map((session) => session.name), ["Session 1", "Session 2"]);
    assert.deepEqual((await getTimeline(two.project.id)).sessions.map((session) => session.name), ["Session 1"]);
  });

  test("what a session cannot do", async () => {
    const { project } = await setup();
    const other = await setup();
    const session = (await getTimeline(project.id)).sessions[0];

    await rejects(() => deleteGroup(project.id, session.id), 400, /cannot be removed/);
    await rejects(() => updateGroup(project.id, session.id, { color: "#112233" }), 400, /colour/);
    await rejects(() => updateGroup(other.project.id, session.id, { name: "Stolen" }), 404);
    await rejects(() => endGroup(other.project.id, session.id), 404);
    await rejects(() => updateGroup(project.id, 987654321, { name: "Nobody" }), 404);
    await rejects(() => startSession(987654321), 404, /Project not found/);
    await endGroup(project.id, session.id);
    await rejects(() => endGroup(project.id, session.id), 409, /already ended/);
    assert.equal((await getTimeline(project.id)).sessions[0].name, "Session 1", "nothing was changed along the way");
  });
});

// ---------------------------------------------------------------------------
// Session groups and moving steps
// ---------------------------------------------------------------------------

/** A project with three sessions (kick-off, design, review) of one step each after the diagram's creation. */
async function threeSessions() {
  const { project, view, id } = await setup();
  const names = ["a", "b", "c"];
  for (let index = 0; index < names.length; index += 1) {
    if (index > 0) await startSession(project.id, ["Design", "Review"][index - 1]);
    await save(view.id, names.slice(0, index + 1).map((name, position) => el(id(name), name.toUpperCase(), position * 100)));
  }
  const timeline = await getTimeline(project.id);
  assert.deepEqual(timeline.sessions.map((session) => session.name), ["Session 1", "Design", "Review"]);
  assert.deepEqual(timeline.steps.map((step) => step.sessionId), [timeline.sessions[0].id, timeline.sessions[0].id, timeline.sessions[1].id, timeline.sessions[2].id]);
  return { project, view, id, sessions: timeline.sessions, steps: timeline.steps };
}

describe("session groups", () => {
  test("sessions are grouped under a name and stay sessions of their own", async () => {
    const { project, sessions, steps: before } = await threeSessions();
    const group = await createSessionGroup(project.id, { name: "Workshop week", sessionIds: [sessions[0].id, sessions[1].id] });
    assert.equal(group.kind, "session-group");
    assert.equal(group.name, "Workshop week");
    assert.equal(group.parentId, null);

    const timeline = await getTimeline(project.id);
    assert.deepEqual(timeline.sessionGroups.map((entry) => [entry.id, entry.name]), [[group.id, "Workshop week"]]);
    assert.deepEqual(timeline.sessions.map((session) => [session.name, session.parentId]), [
      ["Session 1", group.id],
      ["Design", group.id],
      ["Review", null],
    ]);
    assert.deepEqual(timeline.steps, before, "the steps are untouched");
    assert.deepEqual(timeline.domains, []);
  });

  test("sessions that are apart can be grouped, and one session is a group too", async () => {
    const { project, sessions } = await threeSessions();
    const ends = await createSessionGroup(project.id, { name: "With the customer", sessionIds: [sessions[2].id, sessions[0].id] });
    const single = await createSessionGroup(project.id, { name: "Alone", sessionIds: [sessions[1].id] });
    const timeline = await getTimeline(project.id);
    assert.deepEqual(timeline.sessions.map((session) => session.parentId), [ends.id, single.id, ends.id]);
  });

  test("a session is in one group at a time; a group that loses all its sessions is gone", async () => {
    const { project, sessions } = await threeSessions();
    const first = await createSessionGroup(project.id, { name: "First", sessionIds: [sessions[0].id, sessions[1].id] });
    const second = await createSessionGroup(project.id, { name: "Second", sessionIds: [sessions[1].id, sessions[2].id] });
    let timeline = await getTimeline(project.id);
    assert.deepEqual(timeline.sessions.map((session) => session.parentId), [first.id, second.id, second.id]);
    assert.deepEqual(timeline.sessionGroups.map((entry) => entry.name), ["First", "Second"]);

    const third = await createSessionGroup(project.id, { name: "Third", sessionIds: [sessions[0].id] });
    timeline = await getTimeline(project.id);
    assert.deepEqual(timeline.sessionGroups.map((entry) => entry.name), ["Second", "Third"], "First lost its last session");
    assert.equal(timeline.sessions[0].parentId, third.id);
  });

  test("a session is put into a group, moved to another and taken out again", async () => {
    const { project, sessions } = await threeSessions();
    const one = await createSessionGroup(project.id, { name: "One", sessionIds: [sessions[0].id] });
    const two = await createSessionGroup(project.id, { name: "Two", sessionIds: [sessions[1].id] });

    assert.equal((await updateGroup(project.id, sessions[2].id, { sessionGroupId: one.id })).parentId, one.id);
    assert.equal((await updateGroup(project.id, sessions[2].id, { sessionGroupId: two.id, name: "Final review" })).parentId, two.id);
    let timeline = await getTimeline(project.id);
    assert.deepEqual(timeline.sessions.map((session) => [session.name, session.parentId]), [["Session 1", one.id], ["Design", two.id], ["Final review", two.id]]);

    assert.equal((await updateGroup(project.id, sessions[2].id, { sessionGroupId: null })).parentId, null);
    assert.equal((await getTimeline(project.id)).sessionGroups.length, 2, "Two still has a session");
    await updateGroup(project.id, sessions[1].id, { sessionGroupId: null });
    timeline = await getTimeline(project.id);
    assert.deepEqual(timeline.sessionGroups.map((entry) => entry.name), ["One"], "Two had only that session left");
    // Taking a session out that is in no group changes nothing.
    await updateGroup(project.id, sessions[1].id, { sessionGroupId: null });
    assert.deepEqual((await getTimeline(project.id)).sessionGroups.map((entry) => entry.name), ["One"]);
  });

  test("a group is renamed and dissolved; its sessions and their steps stay", async () => {
    const { project, sessions, steps: before } = await threeSessions();
    const group = await createSessionGroup(project.id, { name: "Sprint", sessionIds: sessions.map((session) => session.id) });
    assert.equal((await updateGroup(project.id, group.id, { name: "Sprint 12" })).name, "Sprint 12");

    await deleteGroup(project.id, group.id);
    const timeline = await getTimeline(project.id);
    assert.deepEqual(timeline.sessionGroups, []);
    assert.deepEqual(timeline.sessions.map((session) => [session.name, session.parentId]), [["Session 1", null], ["Design", null], ["Review", null]]);
    assert.deepEqual(timeline.steps, before);
  });

  test("new work is not put into a group by itself, and a group does not get in the way of sessions", async () => {
    const { project, view, id, sessions } = await threeSessions();
    const group = await createSessionGroup(project.id, { name: "All so far", sessionIds: sessions.map((session) => session.id) });
    // The open session is in the group: the next step still belongs to it.
    await save(view.id, [el(id("a"), "A"), el(id("b"), "B", 100), el(id("c"), "C", 200), el(id("d"), "D", 300)]);
    assert.equal((await lastStep(project.id)).sessionId, sessions[2].id);
    // After a break a new session starts, outside the group.
    await save(view.id, [el(id("a"), "A")], [], SESSION_IDLE_MS + 1000);
    const timeline = await getTimeline(project.id);
    assert.equal(timeline.sessions.length, 4);
    assert.equal(timeline.sessions[3].parentId, null);
    assert.equal(timeline.sessions[3].name, "Session 4");
    assert.equal(timeline.sessionGroups[0].id, group.id);
    assert.equal(timeline.sessionGroups[0].endedAt, null);
  });

  test("what a session group cannot do", async () => {
    const { project, sessions } = await threeSessions();
    const other = await threeSessions();
    const domain = await startDomain(project.id, { name: "Conceptual" });
    const group = await createSessionGroup(project.id, { name: "Mine", sessionIds: [sessions[0].id] });
    const theirs = await createSessionGroup(other.project.id, { name: "Theirs", sessionIds: [other.sessions[0].id] });
    const before = await getTimeline(project.id);

    // Only sessions of this project can be grouped: not a domain phase, not a group, not someone else's session.
    await rejects(() => createSessionGroup(project.id, { name: "X", sessionIds: [sessions[1].id, other.sessions[1].id] }), 404, /Session not found/);
    await rejects(() => createSessionGroup(project.id, { name: "X", sessionIds: [domain.id] }), 404, /Session not found/);
    await rejects(() => createSessionGroup(project.id, { name: "X", sessionIds: [group.id] }), 404, /Session not found/);
    await rejects(() => createSessionGroup(project.id, { name: "X", sessionIds: [987654321] }), 404, /Session not found/);
    await rejects(() => createSessionGroup(987654321, { name: "X", sessionIds: [sessions[1].id] }), 404, /Project not found/);
    // A session goes into a session group of its own project, nothing else.
    await rejects(() => updateGroup(project.id, sessions[1].id, { sessionGroupId: theirs.id }), 404, /Session group not found/);
    await rejects(() => updateGroup(project.id, sessions[1].id, { sessionGroupId: domain.id }), 404, /Session group not found/);
    await rejects(() => updateGroup(project.id, sessions[1].id, { sessionGroupId: sessions[0].id }), 404, /Session group not found/);
    await rejects(() => updateGroup(project.id, sessions[1].id, { sessionGroupId: 987654321 }), 404, /Session group not found/);
    // Only sessions go into groups.
    await rejects(() => updateGroup(project.id, domain.id, { sessionGroupId: group.id }), 400, /Only a session/);
    await rejects(() => updateGroup(project.id, group.id, { sessionGroupId: group.id }), 400, /Only a session/);
    await rejects(() => updateGroup(project.id, group.id, { color: "#112233" }), 400, /colour/);
    await rejects(() => endGroup(project.id, group.id), 400, /does not end/);
    await rejects(() => deleteGroup(other.project.id, group.id), 404);

    assert.deepEqual(await getTimeline(project.id), before, "a refused request changes nothing");
    assert.deepEqual((await getTimeline(other.project.id)).sessionGroups.map((entry) => entry.name), ["Theirs"]);
  });
});

describe("moving steps to another session", () => {
  test("steps move into an existing session and keep their place in the timeline", async () => {
    const { project, view, sessions, steps: before } = await threeSessions();
    const content = await stored(view.id);
    const result = await moveSteps(project.id, { stepIds: [before[1].id], sessionId: sessions[1].id });
    assert.equal(result.moved, 1);
    assert.equal(result.session.id, sessions[1].id);

    const timeline = await getTimeline(project.id);
    assert.deepEqual(timeline.steps.map((step) => step.id), before.map((step) => step.id), "same steps, same order");
    assert.deepEqual(timeline.steps.map((step) => step.sessionId), [sessions[0].id, sessions[1].id, sessions[1].id, sessions[2].id]);
    assert.deepEqual(timeline.steps.map((step) => [step.title, step.createdAt, step.domainId]), before.map((step) => [step.title, step.createdAt, step.domainId]));
    assert.deepEqual(await stored(view.id), content, "the model is untouched");
    // Earlier states are what they were: sessions are a grouping, not history.
    assert.deepEqual((await timelineFlowAt(project.id, view.id, before[1].id)).nodes.length, 1);
  });

  test("several steps move at once, also from different sessions; those already there do not count", async () => {
    const { project, sessions, steps: before } = await threeSessions();
    const result = await moveSteps(project.id, { stepIds: [before[3].id, before[0].id, before[2].id], sessionId: sessions[1].id });
    assert.equal(result.moved, 2);
    assert.deepEqual((await steps(project.id)).map((step) => step.sessionId), [sessions[1].id, sessions[0].id, sessions[1].id, sessions[1].id]);

    const again = await moveSteps(project.id, { stepIds: [before[2].id], sessionId: sessions[1].id });
    assert.equal(again.moved, 0);
  });

  test("a closed session that loses all its steps is removed; the open one stays and waits", async () => {
    const { project, view, id, sessions, steps: before } = await threeSessions();
    // "Design" is closed and has one step.
    await moveSteps(project.id, { stepIds: [before[2].id], sessionId: sessions[0].id });
    let timeline = await getTimeline(project.id);
    assert.deepEqual(timeline.sessions.map((session) => session.name), ["Session 1", "Review"]);

    // "Review" is open: emptied, it stays and takes the next step.
    await moveSteps(project.id, { stepIds: [before[3].id], sessionId: sessions[0].id });
    timeline = await getTimeline(project.id);
    assert.deepEqual(timeline.sessions.map((session) => session.name), ["Session 1", "Review"]);
    assert.ok(timeline.steps.every((step) => step.sessionId === sessions[0].id));
    await save(view.id, [el(id("a"), "A"), el(id("z"), "Z", 500)], [], SESSION_IDLE_MS * 3);
    assert.equal((await lastStep(project.id)).sessionId, sessions[2].id);
  });

  test("a session group that was only the removed session goes with it", async () => {
    const { project, sessions, steps: before } = await threeSessions();
    await createSessionGroup(project.id, { name: "Only design", sessionIds: [sessions[1].id] });
    const both = await createSessionGroup(project.id, { name: "Start", sessionIds: [sessions[0].id] });
    await moveSteps(project.id, { stepIds: [before[2].id], sessionId: sessions[0].id });
    const timeline = await getTimeline(project.id);
    assert.deepEqual(timeline.sessionGroups.map((entry) => entry.id), [both.id]);
    assert.deepEqual(timeline.sessions.map((session) => session.name), ["Session 1", "Review"]);
  });

  test("steps move into a new session made for them, which spans them and is closed", async () => {
    const { project, sessions, steps: before } = await threeSessions();
    const result = await moveSteps(project.id, { stepIds: [before[1].id, before[2].id], newSessionName: "Pairing with Rainer" });
    assert.equal(result.moved, 2);
    assert.equal(result.session.name, "Pairing with Rainer");
    assert.equal(result.session.kind, "session");
    assert.equal(result.session.startedAt, before[1].createdAt);
    assert.equal(result.session.endedAt, before[2].createdAt);

    const timeline = await getTimeline(project.id);
    // "Design" lost its only step and is gone; "Session 1" keeps the diagram's creation.
    assert.deepEqual(timeline.sessions.map((session) => session.name), ["Session 1", "Review", "Pairing with Rainer"]);
    assert.deepEqual(timeline.steps.map((step) => step.sessionId), [sessions[0].id, result.session.id, result.session.id, sessions[2].id]);
    assert.equal(timeline.sessions.filter((session) => session.endedAt === null).length, 1, "the open session is still the open one");
  });

  test("new steps go on into the open session after a move, and merge as before", async () => {
    const { project, view, id, sessions, steps: before } = await threeSessions();
    await moveSteps(project.id, { stepIds: [before[3].id], newSessionName: "Split off" });
    await save(view.id, [el(id("a"), "A", 7), el(id("b"), "B", 100), el(id("c"), "C", 200)], [], 2000);
    await save(view.id, [el(id("a"), "A", 9), el(id("b"), "B", 100), el(id("c"), "C", 200)], [], 2000);
    const timeline = await getTimeline(project.id);
    assert.equal(timeline.steps.length, before.length + 1, "the two moves of A are one step");
    assert.equal(timeline.steps.at(-1)!.sessionId, sessions[2].id);
  });

  test("restoring still works across moved steps", async () => {
    const { project, view, sessions, steps: before } = await threeSessions();
    const atSecond = await asOf(project.id, view.id, before[1].id);
    await moveSteps(project.id, { stepIds: [before[1].id, before[3].id], sessionId: sessions[1].id });
    await restoreTimeline(project.id, before[1].id);
    assert.deepEqual(await stored(view.id), atSecond);
    await assertProjectValid(project.id);
  });

  test("what moving steps cannot do", async () => {
    const { project, sessions, steps: before } = await threeSessions();
    const other = await threeSessions();
    const domain = await startDomain(project.id, { name: "Conceptual" });
    const group = await createSessionGroup(project.id, { name: "Group", sessionIds: [sessions[0].id] });
    const snapshot = await getTimeline(project.id);

    await rejects(() => moveSteps(project.id, { stepIds: [before[1].id, other.steps[1].id], sessionId: sessions[1].id }), 404, /Step not found/);
    await rejects(() => moveSteps(project.id, { stepIds: [987654321], sessionId: sessions[1].id }), 404, /Step not found/);
    await rejects(() => moveSteps(project.id, { stepIds: [before[1].id], sessionId: other.sessions[0].id }), 404, /Session not found/);
    await rejects(() => moveSteps(project.id, { stepIds: [before[1].id], sessionId: domain.id }), 404, /Session not found/);
    await rejects(() => moveSteps(project.id, { stepIds: [before[1].id], sessionId: group.id }), 404, /Session not found/);
    await rejects(() => moveSteps(project.id, { stepIds: [before[1].id], sessionId: 987654321 }), 404, /Session not found/);
    await rejects(() => moveSteps(project.id, { stepIds: [other.steps[0].id], newSessionName: "Stolen" }), 404, /Step not found/);
    await rejects(() => moveSteps(987654321, { stepIds: [before[1].id], sessionId: sessions[1].id }), 404, /Project not found/);

    assert.deepEqual(await getTimeline(project.id), snapshot, "a refused move moves nothing and makes no session");
    assert.deepEqual((await getTimeline(other.project.id)).steps, other.steps);
  });
});

// ---------------------------------------------------------------------------
// Domain phases
// ---------------------------------------------------------------------------

describe("domain groups", () => {
  test("steps belong to the phase that is open; starting the next one ends it", async () => {
    const { project, view, id } = await setup();
    const conceptual = await startDomain(project.id, { name: "Conceptual" });
    assert.equal(conceptual.kind, "domain");
    assert.equal(conceptual.color, "#6366f1", "a suggested phase has its colour");
    assert.equal((await getTimeline(project.id)).currentDomainId, conceptual.id);

    await save(view.id, [el(id("fn"), "Grip part")]);
    const mechanical = await startDomain(project.id, { name: "Mechanical", color: "#AABBCC" });
    assert.equal(mechanical.color, "#AABBCC");
    await save(view.id, [el(id("fn"), "Grip part"), el(id("jaw"), "Jaw", 100)]);

    const timeline = await getTimeline(project.id);
    assert.deepEqual(
      timeline.steps.map((step) => step.domainId),
      [null, conceptual.id, mechanical.id],
      "the diagram was created before any phase",
    );
    assert.deepEqual(timeline.domains.map((domain) => [domain.name, domain.endedAt !== null]), [["Conceptual", true], ["Mechanical", false]]);
    assert.equal(timeline.currentDomainId, mechanical.id);
  });

  test("ending a phase leaves the next steps outside any phase", async () => {
    const { project, view, id } = await setup();
    const conceptual = await startDomain(project.id, { name: "Conceptual" });
    await save(view.id, [el(id("a"), "A")]);
    await endGroup(project.id, conceptual.id);
    await save(view.id, [el(id("a"), "A"), el(id("b"), "B", 100)]);
    const timeline = await getTimeline(project.id);
    assert.equal(timeline.currentDomainId, null);
    assert.deepEqual(timeline.steps.slice(-2).map((step) => step.domainId), [conceptual.id, null]);
    await rejects(() => endGroup(project.id, conceptual.id), 409, /already ended/);
  });

  test("a phase can begin at an earlier step: that step and all after it move into it", async () => {
    const { project, view, id } = await setup();
    const conceptual = await startDomain(project.id, { name: "Conceptual" });
    await save(view.id, [el(id("a"), "A")]);
    await save(view.id, [el(id("a"), "A"), el(id("b"), "B", 100)]);
    const from = await lastStep(project.id);
    await save(view.id, [el(id("a"), "A"), el(id("b"), "B", 100), el(id("c"), "C", 200)]);

    const mechanical = await startDomain(project.id, { name: "Mechanical", fromStepId: from.id });
    const timeline = await getTimeline(project.id);
    assert.deepEqual(timeline.steps.map((step) => step.domainId), [null, conceptual.id, mechanical.id, mechanical.id]);
    assert.equal(mechanical.startedAt, from.createdAt, "the phase starts when its first step was made");
    const conceptualNow = timeline.domains.find((domain) => domain.id === conceptual.id)!;
    assert.equal(conceptualNow.endedAt, from.createdAt, "the phase before ends there");
    assert.equal(timeline.currentDomainId, mechanical.id);
  });

  test("a phase that loses all its steps that way is removed, one that keeps some stays", async () => {
    const { project, view, id } = await setup();
    const first = await steps(project.id);
    const conceptual = await startDomain(project.id, { name: "Conceptual" });
    await save(view.id, [el(id("a"), "A")]);
    const mechanical = await startDomain(project.id, { name: "Mechanical" });
    await save(view.id, [el(id("a"), "A"), el(id("b"), "B", 100)]);
    const electrical = await startDomain(project.id, { name: "Electrical" });
    await save(view.id, [el(id("a"), "A"), el(id("b"), "B", 100), el(id("c"), "C", 200)]);

    // From the "Mechanical" step on, everything is software.
    const [, , mechanicalStep] = await steps(project.id);
    const software = await startDomain(project.id, { name: "Software", fromStepId: mechanicalStep.id });
    let timeline = await getTimeline(project.id);
    assert.deepEqual(timeline.domains.map((domain) => domain.id), [conceptual.id, software.id]);
    assert.ok(!timeline.domains.some((domain) => domain.id === mechanical.id || domain.id === electrical.id));
    assert.deepEqual(timeline.steps.map((step) => step.domainId), [null, conceptual.id, software.id, software.id]);

    // From the very first step on: the phases before it are gone, also the step outside any phase moves in.
    const all = await startDomain(project.id, { name: "Everything", fromStepId: first[0].id });
    timeline = await getTimeline(project.id);
    assert.deepEqual(timeline.domains.map((domain) => domain.id), [all.id]);
    assert.ok(timeline.steps.every((step) => step.domainId === all.id));
  });

  test("a phase can be renamed, recoloured, uncoloured and removed; its steps stay", async () => {
    const { project, view, id } = await setup();
    const domain = await startDomain(project.id, { name: "Mech" });
    await save(view.id, [el(id("a"), "A")]);

    assert.equal((await updateGroup(project.id, domain.id, { name: "Mechanical" })).name, "Mechanical");
    assert.equal((await updateGroup(project.id, domain.id, { color: "#123456" })).color, "#123456");
    assert.equal((await updateGroup(project.id, domain.id, { name: "Mechanics", color: null })).color, null);
    assert.equal((await getTimeline(project.id)).domains[0].name, "Mechanics");

    const before = await steps(project.id);
    await deleteGroup(project.id, domain.id);
    const timeline = await getTimeline(project.id);
    assert.deepEqual(timeline.domains, []);
    assert.equal(timeline.currentDomainId, null);
    assert.deepEqual(timeline.steps, before.map((step) => ({ ...step, domainId: null })));
    await rejects(() => deleteGroup(project.id, domain.id), 404);
  });

  test("the same name can be used again for a later phase", async () => {
    const { project } = await setup();
    const first = await startDomain(project.id, { name: "Mechanical" });
    await startDomain(project.id, { name: "Electrical" });
    const again = await startDomain(project.id, { name: "Mechanical" });
    assert.notEqual(again.id, first.id);
    assert.equal((await getTimeline(project.id)).domains.length, 3);
  });

  test("what a domain phase cannot do", async () => {
    const { project, view, id } = await setup();
    const other = await setup();
    await save(other.view.id, [el(other.id("x"), "X")]);
    const foreignStep = await lastStep(other.project.id);
    const domain = await startDomain(project.id, { name: "Conceptual" });
    await save(view.id, [el(id("a"), "A")]);
    const before = await getTimeline(project.id);

    await rejects(() => startDomain(project.id, { name: "Mechanical", fromStepId: foreignStep.id }), 404, /Step not found/);
    await rejects(() => startDomain(project.id, { name: "Mechanical", fromStepId: 987654321 }), 404, /Step not found/);
    await rejects(() => startDomain(987654321, { name: "Mechanical" }), 404, /Project not found/);
    await rejects(() => deleteGroup(other.project.id, domain.id), 404);
    await rejects(() => updateGroup(other.project.id, domain.id, { name: "Stolen" }), 404);
    assert.deepEqual(await getTimeline(project.id), before, "a refused request changes nothing, also not the open phase");
    assert.deepEqual((await getTimeline(other.project.id)).domains, []);
  });
});

// ---------------------------------------------------------------------------
// Earlier states
// ---------------------------------------------------------------------------

/** A project built in several saves; `history` holds each diagram's content after every step. */
async function buildHistory() {
  const { project, view, id } = await setup();
  const second = await createView({ projectId: project.id, name: "Detail" });
  const history: Array<{ step: number; first: unknown; second: unknown }> = [];
  const remember = async () => history.push({ step: (await lastStep(project.id)).id, first: await stored(view.id), second: await stored(second.id) });
  await remember();

  const saves: Array<[number, SaveNodes, SaveEdges]> = [
    [view.id, [el(id("frame"), "Frame")], []],
    [view.id, [el(id("frame"), "Frame"), el(id("motor"), "Motor", 200)], [rel(id("fm"), id("frame"), id("motor"), "holds")]],
    [second.id, [el(id("motor"), "Motor", 10), el(id("rotor"), "Rotor", 150)], [rel(id("mr"), id("motor"), id("rotor"))]],
    // Renamed in the second diagram: the first one shows the same element.
    [second.id, [el(id("motor"), "Drive", 10), el(id("rotor"), "Rotor", 150)], [rel(id("mr"), id("motor"), id("rotor"))]],
    [view.id, [el(id("frame"), "Frame", 0, { description: "Carries everything" }), el(id("motor"), "Drive", 260)], [rel(id("fm"), id("motor"), id("frame"), "sits on")]],
    [view.id, [el(id("motor"), "Drive", 260), el(id("sensor"), "Sensor", 400)], [rel(id("ms"), id("motor"), id("sensor"))]],
    [second.id, [el(id("rotor"), "Rotor", 150)], []],
    [view.id, [], []],
  ];
  for (const [viewId, flowNodes, flowEdges] of saves) {
    await save(viewId, flowNodes, flowEdges);
    await remember();
  }
  return { project, view, second, id, history };
}

describe("a diagram as it was", () => {
  test("after the latest step it is the stored diagram", async () => {
    const { project, view, id } = await setup();
    await save(view.id, [el(id("a"), "A"), el(id("b"), "B", 100)], [rel(id("ab"), id("a"), id("b"))]);
    assert.deepEqual(await asOf(project.id, view.id, (await lastStep(project.id)).id), await stored(view.id));
  });

  test("after every step of a history it is what the diagram was then", async () => {
    const { project, view, second, history } = await buildHistory();
    assert.ok(history.length >= 9);
    for (const point of history) {
      assert.deepEqual(await asOf(project.id, view.id, point.step), point.first, `first diagram after step ${point.step}`);
      assert.deepEqual(await asOf(project.id, second.id, point.step), point.second, `second diagram after step ${point.step}`);
    }
  });

  test("every step in between is a valid diagram too", async () => {
    const { project, view, second } = await buildHistory();
    for (const step of await steps(project.id)) {
      for (const viewId of [view.id, second.id]) {
        const flow = await timelineFlowAt(project.id, viewId, step.id);
        if (!flow.exists) continue;
        const here = new Set(flow.nodes.map((node) => node.id));
        assert.equal(here.size, flow.nodes.length);
        for (const edge of flow.edges) assert.ok(here.has(edge.source) && here.has(edge.target), `step ${step.id}: ${edge.id}`);
      }
    }
  });

  test("looking back changes nothing", async () => {
    const { project, view, second, history } = await buildHistory();
    const before = { timeline: await getTimeline(project.id), first: await stored(view.id), second: await stored(second.id) };
    for (const point of history) await timelineFlowAt(project.id, view.id, point.step);
    await timelineFlowAt(project.id, view.id, 0);
    assert.deepEqual({ timeline: await getTimeline(project.id), first: await stored(view.id), second: await stored(second.id) }, before);
  });

  test("calculated values are those of that point, over every diagram of then (#200)", async () => {
    const { project, view, id } = await setup();
    const yard = await createView({ projectId: project.id, name: "Yard" });
    const crane = (capacity: string) =>
      el(id("crane"), "Crane", 200, {
        attributes: [
          { id: "cap", name: "capacity", type: "number", value: capacity, unit: "t" },
          { id: "twin", name: "twin lift", type: "derived", value: "", unit: "t", formula: "[attr:cap] * 2" },
        ],
      });
    const terminal = el(id("cta"), "CTA", 0, {
      attributes: [{ id: "total", name: "total capacity", type: "related", value: "", unit: "t", formula: 'sum([capacity] of "has")' }],
    });
    // The terminal alone here; its crane is related to it in the other diagram.
    await save(view.id, [terminal]);
    await save(yard.id, [terminal, crane("40")], [rel(id("has"), id("cta"), id("crane"), "has")]);
    const before = (await lastStep(project.id)).id;
    await save(yard.id, [terminal, crane("65")], [rel(id("has"), id("cta"), id("crane"), "has")]);
    const after = (await lastStep(project.id)).id;

    const then = await timelineFlowAt(project.id, view.id, before);
    assert.deepEqual(then.calculated, { [id("cta")]: { total: "40" } });
    assert.deepEqual((await timelineFlowAt(project.id, yard.id, before)).calculated?.[id("crane")], { twin: "80" });
    assert.deepEqual((await timelineFlowAt(project.id, view.id, after)).calculated, { [id("cta")]: { total: "65" } });
    assert.deepEqual((await timelineFlowAt(project.id, yard.id, after)).calculated?.[id("crane")], { twin: "130" });
  });

  test("a diagram does not exist before it was created, nor does one of another project", async () => {
    const { project, view, second } = await buildHistory();
    const all = await steps(project.id);
    assert.deepEqual(await timelineFlowAt(project.id, view.id, 0), { exists: false, nodes: [], edges: [] });
    // The second diagram was created in the second step.
    assert.equal((await timelineFlowAt(project.id, second.id, all[0].id)).exists, false);
    assert.equal((await timelineFlowAt(project.id, second.id, all[1].id)).exists, true);

    const other = await setup();
    assert.equal((await timelineFlowAt(project.id, other.view.id, all.at(-1)!.id)).exists, false);
    assert.equal((await timelineFlowAt(project.id, 987654321, all.at(-1)!.id)).exists, false);
  });

  test("a pattern is not shown through the timeline", async () => {
    const { project } = await setup();
    const [pattern] = await db.insert(views).values({ projectId: project.id, name: "Snippet", viewType: "pattern" }).returning();
    assert.equal((await timelineFlowAt(project.id, pattern.id, (await lastStep(project.id)).id)).exists, false);
  });

  test("a project that existed before its timeline keeps what it had as the state before the first step", async () => {
    // As if created by an older version: no steps for the diagram or its first elements.
    const project = await makeProject();
    const [view] = await db.insert(views).values({ projectId: project.id, name: "Legacy" }).returning();
    const prefix = randomUUID().slice(0, 8);
    await db.insert(nodes).values({ id: `${prefix}-old`, projectId: project.id, type: "part", data: { label: "Old" } });
    await db.insert(nodeViews).values({ nodeId: `${prefix}-old`, viewId: view.id, position: { x: 1, y: 2 } });
    const legacy = await stored(view.id);

    await save(view.id, [el(`${prefix}-old`, "Old renamed", 1), el(`${prefix}-new`, "New", 100)]);
    assert.deepEqual(await titles(project.id), ['Added "New"', 'Renamed "Old" to "Old renamed"', 'Moved "Old renamed"']);
    assert.deepEqual(await asOf(project.id, view.id, 0), legacy);
  });

  test("a step of another project, or one that does not exist, is not found", async () => {
    const { project, view } = await setup();
    const other = await setup();
    const foreign = await lastStep(other.project.id);
    await rejects(() => timelineFlowAt(project.id, view.id, foreign.id), 404, /Step not found/);
    await rejects(() => timelineFlowAt(project.id, view.id, 987654321), 404, /Step not found/);
    await rejects(() => timelineFlowAt(987654321, view.id, 0), 404, /Project not found/);
  });
});

// ---------------------------------------------------------------------------
// Restoring
// ---------------------------------------------------------------------------

describe("restoring an earlier state", () => {
  test("restoring to any step of a history gives the diagrams as they were, and can be undone", async () => {
    const { project, view, second, history } = await buildHistory();
    // Not the last point: there is nothing to restore there.
    for (const point of history.slice(0, -1).reverse()) {
      const before = { first: await stored(view.id), second: await stored(second.id) };
      const latest = (await lastStep(project.id)).id;

      advance(2 * MINUTE);
      const result = await restoreTimeline(project.id, point.step);
      assert.deepEqual(await stored(view.id), point.first, `first diagram restored to step ${point.step}`);
      assert.deepEqual(await stored(second.id), point.second, `second diagram restored to step ${point.step}`);
      await assertProjectValid(project.id);

      const restoreStep = await lastStep(project.id);
      assert.equal(restoreStep.id, result.step.id);
      assert.equal(restoreStep.kind, "restore");
      assert.equal(restoreStep.viewId, null);
      assert.equal(restoreStep.count, result.undoneSteps);

      // Undoing the restore: back to the step that was the latest before it.
      advance(2 * MINUTE);
      await restoreTimeline(project.id, latest);
      assert.deepEqual({ first: await stored(view.id), second: await stored(second.id) }, before, `restore to step ${point.step} undone`);
      await assertProjectValid(project.id);
    }
  });

  test("the restore step says what was restored and how many steps that undid", async () => {
    const { project, view, id } = await setup();
    await save(view.id, [el(id("a"), "A")]);
    const target = await lastStep(project.id);
    await save(view.id, [el(id("a"), "A"), el(id("b"), "B", 100)]);
    await save(view.id, [el(id("a"), "A"), el(id("b"), "B", 100), el(id("c"), "C", 200)]);

    const result = await restoreTimeline(project.id, target.id);
    assert.equal(result.undoneSteps, 2);
    assert.equal(result.step.title, 'Restored the state after: Added "A"');
    assert.equal(result.step.count, 2);
    assert.deepEqual(await titles(project.id), [
      'Created the diagram "Concept"',
      'Added "A"',
      'Added "B"',
      'Added "C"',
      'Restored the state after: Added "A"',
    ]);
    assert.deepEqual((await getFlow(view.id)).nodes.map((node) => node.id), [id("a")]);
  });

  test("the earlier steps stay in the timeline and can be looked at after a restore", async () => {
    const { project, view, id } = await setup();
    await save(view.id, [el(id("a"), "A")]);
    const one = await lastStep(project.id);
    await save(view.id, [el(id("a"), "A"), el(id("b"), "B", 100)]);
    const two = await lastStep(project.id);
    const withBoth = await stored(view.id);

    await restoreTimeline(project.id, one.id);
    assert.deepEqual(await asOf(project.id, view.id, two.id), withBoth, "the undone step still shows what it made");
    assert.deepEqual(await asOf(project.id, view.id, (await lastStep(project.id)).id), await stored(view.id));
  });

  test("restoring to before the first step empties the project, and that can be undone", async () => {
    const { project, view, second } = await buildHistory();
    const latest = (await lastStep(project.id)).id;
    const before = { first: await stored(view.id), second: await stored(second.id) };

    const result = await restoreTimeline(project.id, 0);
    assert.equal(result.step.title, "Restored the state before the first step");
    assert.equal((await db.select().from(views).where(eq(views.projectId, project.id))).length, 0);
    assert.equal((await db.select().from(nodes).where(eq(nodes.projectId, project.id))).length, 0);

    await restoreTimeline(project.id, latest);
    const viewRows = await db.select().from(views).where(eq(views.projectId, project.id));
    assert.deepEqual(viewRows.map((row) => [row.id, row.name]).sort(), [[view.id, "Concept"], [second.id, "Detail"]].sort());
    assert.deepEqual({ first: await stored(view.id), second: await stored(second.id) }, before);
  });

  test("a deleted diagram comes back as it was: same id, name, content; the model's rules stayed with the model", async () => {
    const { project, view, id } = await setup();
    const rule = { id: "r1", name: "Named", enabled: true, targetType: "all", expression: "", outcome: { kind: "tag" as const, label: "ok" } };
    await db.update(views).set({ description: "The big picture", modelRules: [rule] }).where(eq(views.id, view.id));
    const second = await createView({ projectId: project.id, name: "Detail" });
    await save(view.id, [el(id("a"), "A"), el(id("shared"), "Shared", 100)], [rel(id("as"), id("a"), id("shared"))]);
    await save(second.id, [el(id("shared"), "Shared", 5)]);
    const beforeDelete = await lastStep(project.id);
    const content = await stored(view.id);
    const [row] = await db.select().from(views).where(eq(views.id, view.id));

    advance(2 * MINUTE);
    await deleteView(view.id);
    assert.equal((await lastStep(project.id)).kind, "diagram-deleted");
    assert.equal((await db.select().from(nodes).where(eq(nodes.id, id("a")))).length, 0, "placed only there: deleted with the diagram");
    assert.equal((await db.select().from(nodes).where(eq(nodes.id, id("shared")))).length, 1, "shown in the other diagram: kept");
    assert.equal((await timelineFlowAt(project.id, view.id, (await lastStep(project.id)).id)).exists, false);
    assert.deepEqual(await asOf(project.id, view.id, beforeDelete.id), content, "the timeline still shows it");
    const rulesOf = async (id: number) => (await db.select().from(views).where(eq(views.id, id)))[0].modelRules;
    assert.deepEqual(await rulesOf(second.id), [rule], "a rule applies to the whole model (#530): kept with the other diagram");

    await restoreTimeline(project.id, beforeDelete.id);
    const [restored] = await db.select().from(views).where(eq(views.id, view.id));
    assert.deepEqual(restored, { ...row, modelRules: [] });
    assert.deepEqual(await rulesOf(second.id), [rule]);
    assert.deepEqual(await stored(view.id), content);
    await assertProjectValid(project.id);

    // New diagrams still get fresh ids afterwards.
    const third = await createView({ projectId: project.id, name: "Third" });
    assert.ok(third.id > second.id);
  });

  test("a diagram created after the step is removed by restoring, with what is only in it", async () => {
    const { project, view, id } = await setup();
    await save(view.id, [el(id("a"), "A")]);
    const target = await lastStep(project.id);
    const second = await createView({ projectId: project.id, name: "Later" });
    await save(second.id, [el(id("a"), "A", 5), el(id("late"), "Late", 100)]);

    await restoreTimeline(project.id, target.id);
    assert.equal((await db.select().from(views).where(eq(views.id, second.id))).length, 0);
    assert.deepEqual((await db.select().from(nodes).where(eq(nodes.projectId, project.id))).map((node) => node.id), [id("a")]);
    await assertProjectValid(project.id);
  });

  test("there is nothing to restore at the latest step, and an unknown step is not found", async () => {
    const { project, view, id } = await setup();
    const other = await setup();
    await save(view.id, [el(id("a"), "A")]);
    const before = await getTimeline(project.id);
    const content = await stored(view.id);

    await rejects(() => restoreTimeline(project.id, before.steps.at(-1)!.id), 409, /nothing to restore/);
    await rejects(() => restoreTimeline(project.id, 987654321), 404, /Step not found/);
    const foreign = await lastStep(other.project.id);
    await rejects(() => restoreTimeline(project.id, foreign.id), 404, /Step not found/);
    await rejects(() => restoreTimeline(987654321, 0), 404, /Project not found/);
    const empty = await makeProject();
    await rejects(() => restoreTimeline(empty.id, 0), 409, /nothing to restore/);

    assert.deepEqual(await getTimeline(project.id), before);
    assert.deepEqual(await stored(view.id), content);
  });

  test("a restore that would change nothing is refused and adds no step", async () => {
    const { project, view, id } = await setup();
    await save(view.id, [el(id("a"), "A")]);
    const target = await lastStep(project.id);
    await save(view.id, [el(id("a"), "A"), el(id("b"), "B", 100)]);
    // Taken back by hand, in a way the timeline did not see.
    await db.delete(nodes).where(eq(nodes.id, id("b")));
    const before = await steps(project.id);
    await rejects(() => restoreTimeline(project.id, target.id), 409, /already is as it was/);
    assert.deepEqual(await steps(project.id), before);
  });

  test("a restore belongs to the session and domain phase that are open, and updates the project's change date", async () => {
    const { project, view, id } = await setup();
    await save(view.id, [el(id("a"), "A")]);
    const target = await lastStep(project.id);
    await save(view.id, []);
    const domain = await startDomain(project.id, { name: "Mechanical" });
    const session = await startSession(project.id, "Cleanup");
    advance(5 * MINUTE);
    const { step } = await restoreTimeline(project.id, target.id);
    assert.equal(step.sessionId, session.id);
    assert.equal(step.domainId, domain.id);
    const [row] = await db.select().from(projects).where(eq(projects.id, project.id));
    assert.equal(new Date(row.updatedAt!).toISOString(), new Date(now).toISOString());
  });

  test("restoring undoes a restore that was itself made on top of other restores", async () => {
    const { project, view, id } = await setup();
    const states: Array<{ step: number; content: unknown }> = [];
    const remember = async () => states.push({ step: (await lastStep(project.id)).id, content: await stored(view.id) });
    await save(view.id, [el(id("a"), "A")]);
    await remember();
    await save(view.id, [el(id("a"), "A"), el(id("b"), "B", 100)], [rel(id("ab"), id("a"), id("b"))]);
    await remember();
    await restoreTimeline(project.id, states[0].step);
    await remember();
    await save(view.id, [el(id("a"), "A"), el(id("c"), "C", 200)]);
    await remember();
    await restoreTimeline(project.id, states[1].step);
    await remember();
    await restoreTimeline(project.id, states[3].step);
    await remember();

    assert.deepEqual(states[2].content, states[0].content);
    assert.deepEqual(states[4].content, states[1].content);
    assert.deepEqual(states[5].content, states[3].content);
    for (const state of states) assert.deepEqual(await asOf(project.id, view.id, state.step), state.content, `step ${state.step}`);
  });
});

describe("restoring when the model moved on outside the timeline", () => {
  test("an element of a referenced metamodel that was deleted since is left out", async () => {
    const metamodel = await setup({ projectType: "metamodel", name: "Types" });
    await save(metamodel.view.id, [{ ...el(metamodel.id("type"), "Actuator"), type: "partdef" }]);
    const { project, view, id } = await setup({ referencedMetamodels: [metamodel.project.id] });

    await save(view.id, [el(metamodel.id("type"), "ignored", 10)]);
    assert.equal((await lastStep(project.id)).title, 'Placed "Actuator" in the diagram');
    const withType = await lastStep(project.id);
    const shown = await asOf(project.id, view.id, withType.id);
    assert.equal((shown as { nodes: Array<{ projectId: number }> }).nodes[0].projectId, metamodel.project.id, "it stays the metamodel's element");
    await save(view.id, [el(metamodel.id("type"), "ignored", 10), el(id("a"), "A", 200)], [rel(id("ta"), metamodel.id("type"), id("a"))]);
    const connected = await lastStep(project.id);
    await save(view.id, [el(metamodel.id("type"), "ignored", 10), el(id("a"), "Arm", 200)], [rel(id("ta"), metamodel.id("type"), id("a"))]);

    // The metamodel is deleted: the type's placement and relationship in the model go with it.
    await db.delete(projects).where(eq(projects.id, metamodel.project.id));
    assert.deepEqual((await getFlow(view.id)).nodes.map((node) => node.id), [id("a")]);

    const then = await timelineFlowAt(project.id, view.id, connected.id);
    assert.deepEqual(then.nodes.map((node) => [node.id, (node.data as { label: string }).label]), [[id("a"), "A"]]);
    assert.deepEqual(then.edges, []);

    await restoreTimeline(project.id, connected.id);
    assert.deepEqual((await getFlow(view.id)).nodes.map((node) => (node.data as { label: string }).label), ["A"]);
    await restoreTimeline(project.id, withType.id);
    assert.deepEqual(await getFlow(view.id), { nodes: [], edges: [] });
    await assertProjectValid(project.id);
  });

  test("an element whose metamodel is no longer referenced is not placed again", async () => {
    const metamodel = await setup({ projectType: "metamodel", name: "Types" });
    await save(metamodel.view.id, [{ ...el(metamodel.id("type"), "Actuator"), type: "partdef" }]);
    const { project, view } = await setup({ referencedMetamodels: [metamodel.project.id] });
    await save(view.id, [el(metamodel.id("type"), "ignored", 10)]);
    const withType = await lastStep(project.id);
    await save(view.id, []);
    await db.update(projects).set({ referencedMetamodels: [] }).where(eq(projects.id, project.id));

    assert.deepEqual((await timelineFlowAt(project.id, view.id, withType.id)).nodes, []);
    await rejects(() => restoreTimeline(project.id, withType.id), 409, /already is as it was/);
    assert.equal((await db.select().from(nodeViews).where(eq(nodeViews.viewId, view.id))).length, 0);
  });

  test("ids taken by another project in the meantime are left alone", async () => {
    const { project, view, id } = await setup();
    await save(view.id, [el(id("a"), "A"), el(id("b"), "B", 100), el(id("c"), "C", 200)], [rel(id("ab"), id("a"), id("b")), rel(id("bc"), id("b"), id("c"))]);
    const full = await lastStep(project.id);
    await save(view.id, [el(id("b"), "B2", 100), el(id("c"), "C", 200)]);

    // Another project now uses the id of the deleted element and of a removed relationship.
    const other = await setup();
    await save(other.view.id, [el(id("a"), "Squatter"), el(other.id("z"), "Z", 100)], [rel(id("bc"), id("a"), other.id("z"))]);
    const theirs = await stored(other.view.id);

    await restoreTimeline(project.id, full.id);
    const flow = await getFlow(view.id);
    assert.deepEqual(flow.nodes.map((node) => node.id).sort(), [id("b"), id("c")].sort(), "the element is not taken from the other project");
    assert.deepEqual(flow.edges, [], "neither relationship fits: one end is missing, the other id is taken");
    assert.deepEqual(flow.nodes.map((node) => (node.data as { label: string }).label).sort(), ["B", "C"], "what can be restored is");
    assert.deepEqual(await stored(other.view.id), theirs, "the other project is untouched");
    await assertProjectValid(project.id);
  });

  test("a damaged step is passed over instead of stopping the restore", async () => {
    const { project, view, id } = await setup();
    await save(view.id, [el(id("a"), "A")]);
    const target = await lastStep(project.id);
    await save(view.id, [el(id("a"), "A"), el(id("b"), "B", 100)]);
    const [session] = await db.select().from(timelineGroups).where(eq(timelineGroups.projectId, project.id));
    await db.insert(timelineSteps).values([
      { projectId: project.id, kind: "layout", title: "Damaged", sessionId: session.id, ops: [{ op: "node-explode" }, null, 7, { op: "placement-move", viewId: view.id }] as unknown as TimelineOp[] },
      { projectId: project.id, kind: "layout", title: "Not a list", sessionId: session.id, ops: { op: "node-create" } as unknown as TimelineOp[] },
    ]);

    assert.deepEqual((await timelineFlowAt(project.id, view.id, target.id)).nodes.map((node) => node.id), [id("a")]);
    const result = await restoreTimeline(project.id, target.id);
    assert.equal(result.undoneSteps, 3);
    assert.deepEqual((await getFlow(view.id)).nodes.map((node) => node.id), [id("a")]);
  });

  test("data edited behind the timeline's back is what a restore step records", async () => {
    const { project, view, id } = await setup();
    await save(view.id, [el(id("a"), "A")]);
    const target = await lastStep(project.id);
    await save(view.id, [el(id("a"), "A"), el(id("b"), "B", 100)]);
    const withB = await lastStep(project.id);
    // Changed without a step (as a data repair would).
    await db.update(nodes).set({ data: { label: "B repaired" } }).where(eq(nodes.id, id("b")));

    await restoreTimeline(project.id, target.id);
    const afterRestore = await lastStep(project.id);
    assert.equal(afterRestore.kind, "restore");
    await restoreTimeline(project.id, withB.id);
    const flow = await getFlow(view.id);
    const b = flow.nodes.find((node) => node.id === id("b"));
    assert.equal((b?.data as { label: string }).label, "B repaired", "undoing the restore brings back what it removed, not what the old step knew");
  });
});
