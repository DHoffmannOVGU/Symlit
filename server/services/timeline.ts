import { and, asc, count, desc, eq, gt, gte, inArray, isNull, max, notInArray } from "drizzle-orm";
import {
  edges,
  nodes,
  nodeViews,
  projects,
  timelineGroups,
  timelineSteps,
  views,
  type FlowEdge,
  type FlowNodeWithPosition,
  type TimelineGroupRow,
  type TimelineStepRow,
  type View,
} from "@shared/schema";
import {
  defaultDomainColor,
  SESSION_IDLE_MS,
  STEP_MERGE_WINDOW_MS,
  TIMELINE_STEP_LIMIT,
  timelineOpSchema,
  type TimelineEdge,
  type TimelineGroup,
  type TimelineGroupKind,
  type TimelineOp,
  type TimelinePlacement,
  type TimelineResponse,
  type TimelineStep,
  type TimelineStepKind,
  type TimelineView,
} from "@shared/timeline";
import { modelRulesOf } from "@shared/model-rules";
import { db, dbDriver } from "../db";
import { keepModelRulesOf } from "./model-rule-store";
import { carryRestoreToModels, type FollowedTypeChanges } from "./metamodel-changes";
import { chunks } from "./chunks";
import { jsonBytes, readInSteps, readNodes } from "./read-steps";
import { readBalanceSpaces, type BalanceSpace } from "@shared/balance-spaces";
import { type FlowLike, graphFromFlows, isCalculatedAttribute, linkRelationships, RelatedCalculator } from "@shared/related-formula";
import { metamodelKnowledge } from "./relationship-links";
import {
  applyOps,
  copyProjectState,
  describeStep,
  diffView,
  emptyProjectState,
  introducedIds,
  invertOps,
  labelOfData,
  MERGEABLE_STEP_KINDS,
  mergeOps,
  netOps,
  type LabelLookup,
  type ProjectState,
  type StepDraft,
  type ViewSnapshot,
} from "./timeline-engine";

/*
 * The modeling timeline on the database: recording steps, listing them,
 * showing a diagram as it was after a step, restoring the project to a step,
 * and the session and domain groups. The rules are in shared/timeline.ts and
 * timeline-engine.ts.
 */

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** The time steps and groups are stamped with. Tests set it to move through sessions. */
export const timelineClock = { now: () => new Date() };

/** How large one step may be in the embedded database: it breaks on a statement of more than 16 MB. */
const STEP_LIMIT_MB = 12;

export class TimelineError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 | 413,
  ) {
    super(message);
  }
}

/** Only diagrams have a timeline. Patterns are libraries, edited apart from the model. */
export const isTimelineView = (view: { viewType: string }) => view.viewType === "view";

// ---------------------------------------------------------------------------
// Reading what a step needs
// ---------------------------------------------------------------------------

const toPlacement = (row: { position: unknown; parentId: string | null }): TimelinePlacement => ({
  position: row.position as TimelinePlacement["position"],
  parentId: row.parentId ?? null,
});

const toEdge = (row: {
  id: string;
  source: string;
  target: string;
  edgeType: string;
  sourceHandle: string | null;
  targetHandle: string | null;
  data: unknown;
}): TimelineEdge => ({
  id: row.id,
  source: row.source,
  target: row.target,
  edgeType: row.edgeType,
  sourceHandle: row.sourceHandle ?? null,
  targetHandle: row.targetHandle ?? null,
  data: row.data ?? null,
});

const toTimelineView = (view: View): TimelineView => ({
  id: view.id,
  name: view.name,
  description: view.description ?? null,
  viewType: view.viewType,
  modelRules: view.modelRules ?? [],
  createdAt: view.createdAt ? new Date(view.createdAt).toISOString() : null,
});

/**
 * A diagram as stored, for comparing before and after a save. `candidateIds`
 * are further elements the save may touch; `labels` collects the names of
 * all of them (also those of referenced metamodels) for the steps' titles.
 */
export async function readViewSnapshot(
  tx: Transaction,
  view: { id: number; projectId: number },
  candidateIds: Iterable<string>,
  labels: Map<string, string>,
): Promise<ViewSnapshot> {
  const placementRows = await tx
    .select({ nodeId: nodeViews.nodeId, position: nodeViews.position, parentId: nodeViews.parentId })
    .from(nodeViews)
    .where(eq(nodeViews.viewId, view.id))
    .orderBy(asc(nodeViews.nodeId));
  // In a fixed order, so that the steps of one save always come out the same way.
  const edgeRows = await tx.select().from(edges).where(eq(edges.viewId, view.id)).orderBy(asc(edges.id));
  const ids = Array.from(new Set([...placementRows.map((row) => row.nodeId), ...Array.from(candidateIds)]));
  const nodeRows = ids.length ? await tx.select().from(nodes).where(inArray(nodes.id, ids)) : [];

  const snapshot: ViewSnapshot = { nodes: new Map(), placements: new Map(), edges: new Map() };
  for (const row of nodeRows) {
    labels.set(row.id, labelOfData(row.data));
    if (row.projectId === view.projectId) snapshot.nodes.set(row.id, { id: row.id, type: row.type, data: row.data });
  }
  for (const row of placementRows) snapshot.placements.set(row.nodeId, toPlacement(row));
  for (const row of edgeRows) snapshot.edges.set(row.id, toEdge(row));
  return snapshot;
}

// ---------------------------------------------------------------------------
// Groups
// ---------------------------------------------------------------------------

/**
 * The session and domain phase the next step belongs to. A session that was
 * left alone for `SESSION_IDLE_MS` is closed at its last step and a new one
 * started; a session without steps waits for its first.
 */
async function currentGroups(tx: Transaction, projectId: number, now: Date) {
  const open = await tx
    .select()
    .from(timelineGroups)
    .where(and(eq(timelineGroups.projectId, projectId), isNull(timelineGroups.endedAt)))
    .orderBy(desc(timelineGroups.id));
  let session = open.find((group) => group.kind === "session");
  const domain = open.find((group) => group.kind === "domain");

  if (session) {
    const [{ last }] = await tx
      .select({ last: max(timelineSteps.createdAt) })
      .from(timelineSteps)
      .where(eq(timelineSteps.sessionId, session.id));
    if (last && now.getTime() - new Date(last).getTime() > SESSION_IDLE_MS) {
      await tx.update(timelineGroups).set({ endedAt: new Date(last) }).where(eq(timelineGroups.id, session.id));
      session = undefined;
    }
  }
  if (!session) session = await createSession(tx, projectId, undefined, now);
  return { sessionId: session.id, domainId: domain?.id ?? null };
}

async function createSession(tx: Transaction, projectId: number, name: string | undefined, now: Date) {
  const [{ total }] = await tx
    .select({ total: count() })
    .from(timelineGroups)
    .where(and(eq(timelineGroups.projectId, projectId), eq(timelineGroups.kind, "session")));
  const [session] = await tx
    .insert(timelineGroups)
    .values({ projectId, kind: "session", name: name ?? `Session ${Number(total) + 1}`, startedAt: now })
    .returning();
  return session;
}

/** Ends the open groups of one kind: at most one is open at a time. */
async function endOpenGroups(tx: Transaction, projectId: number, kind: TimelineGroupKind, now: Date) {
  await tx
    .update(timelineGroups)
    .set({ endedAt: now })
    .where(and(eq(timelineGroups.projectId, projectId), eq(timelineGroups.kind, kind), isNull(timelineGroups.endedAt)));
}

// ---------------------------------------------------------------------------
// Recording
// ---------------------------------------------------------------------------

/**
 * Adds steps to a project's timeline. A single change to the element,
 * relationship or layout the last step was about is taken into that step
 * (typing a name with automatic saving is one step, not one per pause); a
 * change that takes the last step back removes it.
 */
export async function recordSteps(
  tx: Transaction,
  projectId: number,
  view: { id: number; name: string } | null,
  drafts: StepDraft[],
  labelOf: LabelLookup,
  options: { title?: string } = {},
): Promise<TimelineStepRow[]> {
  if (drafts.length === 0) return [];
  const now = timelineClock.now();
  const { sessionId, domainId } = await currentGroups(tx, projectId, now);

  if (drafts.length === 1 && MERGEABLE_STEP_KINDS.includes(drafts[0].kind)) {
    const [draft] = drafts;
    const [last] = await tx
      .select()
      .from(timelineSteps)
      .where(eq(timelineSteps.projectId, projectId))
      .orderBy(desc(timelineSteps.id))
      .limit(1);
    const fits =
      last &&
      last.kind === draft.kind &&
      last.viewId === (view?.id ?? null) &&
      last.subjectId === draft.subjectId &&
      last.sessionId === sessionId &&
      last.domainId === domainId &&
      (draft.kind === "layout" || now.getTime() - new Date(last.createdAt).getTime() <= STEP_MERGE_WINDOW_MS);
    const merged = fits ? mergeOps(draft.kind, last.ops, draft.ops) : null;
    if (last && merged) {
      if (merged.length === 0) {
        await tx.delete(timelineSteps).where(eq(timelineSteps.id, last.id));
        return [];
      }
      const size = draft.kind === "layout" ? Math.max(1, merged.filter((op) => op.op === "placement-move").length) : 1;
      const [updated] = await tx
        .update(timelineSteps)
        .set({ ops: merged, count: size, title: describeStep(draft.kind, merged, size, labelOf), createdAt: now })
        .where(eq(timelineSteps.id, last.id))
        .returning();
      return [updated];
    }
  }

  const steps = drafts.map((draft) => ({
    projectId,
    viewId: view?.id ?? null,
    viewName: view?.name ?? null,
    kind: draft.kind,
    title: options.title ?? describeStep(draft.kind, draft.ops, draft.count, labelOf),
    subjectId: draft.subjectId,
    count: draft.count,
    ops: draft.ops,
    sessionId,
    domainId,
    createdAt: now,
  }));
  const rows: TimelineStepRow[] = [];
  for (const chunk of chunks(steps)) {
    // A step is one row, however much it changes, and the embedded database breaks on a very large one.
    if (dbDriver === "pglite" && chunk.length === 1 && Buffer.byteLength(JSON.stringify(chunk[0].ops)) > STEP_LIMIT_MB * 1024 * 1024) {
      throw new TimelineError(
        `This changes more than ${STEP_LIMIT_MB} MB of the project at once, which is too much for the built-in database. Nothing was changed.`,
        413,
      );
    }
    rows.push(...(await tx.insert(timelineSteps).values(chunk).returning()));
  }
  return rows;
}

/** Records what a save changed in a diagram, from its state before and after. */
export async function recordViewChanges(
  tx: Transaction,
  view: { id: number; projectId: number; name: string },
  before: ViewSnapshot,
  after: ViewSnapshot,
  labels: Map<string, string>,
) {
  return recordSteps(tx, view.projectId, view, diffView(view.id, before, after), (id) => labels.get(id));
}

/** Records that an element was placed in a diagram (from the sidebar: stored at once). */
export async function recordPlacement(
  tx: Transaction,
  view: { id: number; projectId: number; name: string },
  node: { id: string; data: unknown },
  placement: TimelinePlacement,
) {
  return recordSteps(
    tx,
    view.projectId,
    view,
    [{ kind: "element-placed", subjectId: node.id, count: 1, ops: [{ op: "placement-add", viewId: view.id, nodeId: node.id, placement }] }],
    () => labelOfData(node.data),
  );
}

export async function recordViewCreated(tx: Transaction, view: View) {
  if (!isTimelineView(view)) return [];
  return recordSteps(
    tx,
    view.projectId,
    view,
    [{ kind: "diagram-created", subjectId: null, count: 1, ops: [{ op: "view-create", view: toTimelineView(view) }] }],
    () => undefined,
  );
}

/**
 * Records a deleted diagram with everything that went with it, so that it
 * can be brought back: `contents` is the diagram before, `deletedNodes` the
 * elements that were only placed there.
 */
export async function recordViewDeleted(tx: Transaction, view: View, contents: ViewSnapshot, deletedNodeIds: Iterable<string>) {
  if (!isTimelineView(view)) return [];
  const ops: TimelineOp[] = [];
  for (const edge of Array.from(contents.edges.values())) ops.push({ op: "edge-remove", viewId: view.id, edge });
  for (const [nodeId, placement] of Array.from(contents.placements)) ops.push({ op: "placement-remove", viewId: view.id, nodeId, placement });
  for (const nodeId of Array.from(deletedNodeIds)) {
    const node = contents.nodes.get(nodeId);
    if (node) ops.push({ op: "node-delete", node });
  }
  ops.push({ op: "view-delete", view: toTimelineView(view) });
  return recordSteps(tx, view.projectId, view, [{ kind: "diagram-deleted", subjectId: null, count: 1, ops }], () => undefined);
}

// ---------------------------------------------------------------------------
// Listing
// ---------------------------------------------------------------------------

const toStep = (row: Omit<TimelineStepRow, "ops">, viewNames: Map<number, string>): TimelineStep => ({
  id: row.id,
  kind: row.kind as TimelineStepKind,
  title: row.title,
  count: row.count,
  viewId: row.viewId,
  // A diagram renamed since is listed under its present name.
  viewName: (row.viewId !== null ? viewNames.get(row.viewId) : undefined) ?? row.viewName,
  sessionId: row.sessionId,
  domainId: row.domainId,
  createdAt: new Date(row.createdAt).toISOString(),
});

const toGroup = (row: TimelineGroupRow): TimelineGroup => ({
  id: row.id,
  kind: row.kind as TimelineGroupKind,
  name: row.name,
  color: row.color,
  parentId: row.parentId,
  startedAt: new Date(row.startedAt).toISOString(),
  endedAt: row.endedAt ? new Date(row.endedAt).toISOString() : null,
});

const stepColumns = {
  id: timelineSteps.id,
  projectId: timelineSteps.projectId,
  viewId: timelineSteps.viewId,
  viewName: timelineSteps.viewName,
  kind: timelineSteps.kind,
  title: timelineSteps.title,
  subjectId: timelineSteps.subjectId,
  count: timelineSteps.count,
  sessionId: timelineSteps.sessionId,
  domainId: timelineSteps.domainId,
  createdAt: timelineSteps.createdAt,
};

export async function getTimeline(projectId: number): Promise<TimelineResponse> {
  const newest = await db
    .select(stepColumns)
    .from(timelineSteps)
    .where(eq(timelineSteps.projectId, projectId))
    .orderBy(desc(timelineSteps.id))
    .limit(TIMELINE_STEP_LIMIT);
  const [{ total }] = await db.select({ total: count() }).from(timelineSteps).where(eq(timelineSteps.projectId, projectId));
  const groups = await db.select().from(timelineGroups).where(eq(timelineGroups.projectId, projectId)).orderBy(asc(timelineGroups.id));
  const viewRows = await db.select({ id: views.id, name: views.name }).from(views).where(eq(views.projectId, projectId));
  const viewNames = new Map(viewRows.map((view) => [view.id, view.name]));
  const domains = groups.filter((group) => group.kind === "domain");
  return {
    steps: newest.reverse().map((row) => toStep(row, viewNames)),
    totalSteps: Number(total),
    sessions: groups.filter((group) => group.kind === "session").map(toGroup),
    sessionGroups: groups.filter((group) => group.kind === "session-group").map(toGroup),
    domains: domains.map(toGroup),
    currentDomainId: [...domains].reverse().find((group) => group.endedAt === null)?.id ?? null,
  };
}

// ---------------------------------------------------------------------------
// Earlier states
// ---------------------------------------------------------------------------

type LoadedState = {
  state: ProjectState;
  /** The project each element of a referenced metamodel belongs to. */
  externalProjectIds: Map<string, number>;
};

/**
 * The project's model as stored, for applying operations to. `introduced`
 * are the ids the operations may bring back: they are looked up, so that
 * ones taken by another project in the meantime are left alone.
 */
async function loadProjectState(
  tx: Transaction,
  project: { id: number; referencedMetamodels: number[] | null },
  introduced: { nodeIds: string[]; edgeIds: string[] },
): Promise<LoadedState> {
  const state = emptyProjectState();
  const externalProjectIds = new Map<string, number>();
  const referenced = new Set(project.referencedMetamodels ?? []);

  const viewRows = await tx.select().from(views).where(eq(views.projectId, project.id));
  for (const view of viewRows) state.views.set(view.id, { view: toTimelineView(view), placements: new Map(), edges: new Map() });
  const viewIds = viewRows.map((view) => view.id);

  const placementRows = viewIds.length ? await tx.select().from(nodeViews).where(inArray(nodeViews.viewId, viewIds)) : [];
  for (const row of placementRows) state.views.get(row.viewId)?.placements.set(row.nodeId, toPlacement(row));
  const edgeSizes = viewIds.length
    ? await tx.select({ key: edges.id, bytes: jsonBytes(edges.data) }).from(edges).where(inArray(edges.viewId, viewIds))
    : [];
  const edgeRows = await readInSteps(edgeSizes, (ids) =>
    tx.select().from(edges).where(ids ? inArray(edges.id, ids) : inArray(edges.viewId, viewIds)),
  );
  for (const row of edgeRows) state.views.get(row.viewId)?.edges.set(row.id, toEdge(row));

  const ownRows = await readNodes(tx, eq(nodes.projectId, project.id));
  for (const row of ownRows) state.nodes.set(row.id, { id: row.id, type: row.type, data: row.data });

  const foreignIds = Array.from(new Set([...placementRows.map((row) => row.nodeId), ...introduced.nodeIds])).filter(
    (id) => !state.nodes.has(id),
  );
  const foreignRows = foreignIds.length ? await readNodes(tx, inArray(nodes.id, foreignIds)) : [];
  for (const row of foreignRows) {
    if (referenced.has(row.projectId)) {
      state.external.set(row.id, { id: row.id, type: row.type, data: row.data });
      externalProjectIds.set(row.id, row.projectId);
    } else {
      state.blockedNodeIds.add(row.id);
    }
  }

  if (introduced.edgeIds.length > 0) {
    const taken = await tx
      .select({ id: edges.id })
      .from(edges)
      .where(and(inArray(edges.id, introduced.edgeIds), viewIds.length ? notInArray(edges.viewId, viewIds) : undefined));
    for (const row of taken) state.blockedEdgeIds.add(row.id);
  }
  return { state, externalProjectIds };
}

/** A step's operations as far as they can be read: damaged ones are passed over, like ones that no longer fit. */
function readableOps(ops: unknown): TimelineOp[] {
  if (!Array.isArray(ops)) return [];
  return ops.flatMap((op) => {
    const parsed = timelineOpSchema.safeParse(op);
    return parsed.success ? [parsed.data] : [];
  });
}

/**
 * The operations that take the project from now back to how it was after
 * step `target` (`0`: before the first step), and how many steps that undoes.
 */
async function undoOpsTo(tx: Transaction, projectId: number, target: number) {
  if (target !== 0) {
    const [step] = await tx
      .select({ id: timelineSteps.id })
      .from(timelineSteps)
      .where(and(eq(timelineSteps.id, target), eq(timelineSteps.projectId, projectId)));
    if (!step) throw new TimelineError("Step not found", 404);
  }
  const laterSteps = and(eq(timelineSteps.projectId, projectId), gt(timelineSteps.id, target));
  const sizes = await tx
    .select({ key: timelineSteps.id, bytes: jsonBytes(timelineSteps.ops) })
    .from(timelineSteps)
    .where(laterSteps)
    .orderBy(desc(timelineSteps.id));
  const later = await readInSteps(sizes, (ids) =>
    tx
      .select({ id: timelineSteps.id, ops: timelineSteps.ops })
      .from(timelineSteps)
      .where(ids ? inArray(timelineSteps.id, ids) : laterSteps)
      .orderBy(desc(timelineSteps.id)),
  );
  return { ops: later.flatMap((step) => invertOps(readableOps(step.ops))), undoneSteps: later.length };
}

async function requireProject(tx: Transaction, projectId: number) {
  const [project] = await tx
    .select()
    .from(projects)
    .where(eq(projects.id, projectId));
  if (!project) throw new TimelineError("Project not found", 404);
  return project;
}

export type TimelineFlow = {
  /** False when the diagram did not exist at that point. */
  exists: boolean;
  nodes: FlowNodeWithPosition[];
  edges: FlowEdge[];
  /** Calculated values at that point: element id → attribute id → value (#200). */
  calculated?: Record<string, Record<string, string>>;
};

/** A diagram as it was after step `target` (`0`: before the first step). */
/** A diagram as it is now, with its calculated values (the live view of a share link). */
export async function currentFlowWithValues(projectId: number, viewId: number): Promise<TimelineFlow> {
  const [latest] = await db
    .select({ id: max(timelineSteps.id) })
    .from(timelineSteps)
    .where(eq(timelineSteps.projectId, projectId));
  return timelineFlowAt(projectId, viewId, latest?.id ?? 0);
}

export async function timelineFlowAt(projectId: number, viewId: number, target: number): Promise<TimelineFlow> {
  const earlier = await db.transaction(async (tx) => {
    const project = await requireProject(tx, projectId);
    const { ops } = await undoOpsTo(tx, projectId, target);
    const { state, externalProjectIds } = await loadProjectState(tx, project, introducedIds(ops));
    applyOps(state, ops);

    const flowOf = (id: number) => {
      const view = state.views.get(id)!;
      const flowNodes: FlowNodeWithPosition[] = [];
      for (const [nodeId, placement] of Array.from(view.placements)) {
        const node = state.nodes.get(nodeId) ?? state.external.get(nodeId);
        if (!node) continue;
        flowNodes.push({
          id: node.id,
          projectId: externalProjectIds.get(nodeId) ?? projectId,
          type: node.type,
          data: node.data,
          createdAt: null,
          position: placement.position,
          parentId: placement.parentId,
        });
      }
      const flowEdges: FlowEdge[] = Array.from(view.edges.values()).map((edge) => ({ ...edge, data: edge.data ?? null, viewId: id, createdAt: null }));
      return { id, nodes: flowNodes, edges: flowEdges };
    };
    const view = state.views.get(viewId);
    if (!view || !isTimelineView(view.view)) return null;
    // Every diagram of that point, so that calculated values count relationships of all of them.
    const all = Array.from(state.views.entries())
      .filter(([, other]) => isTimelineView(other.view))
      .map(([id]) => flowOf(id));
    return { project, all };
  });
  if (!earlier) return { exists: false, nodes: [], edges: [] };
  const flow = earlier.all.find((candidate) => candidate.id === viewId)!;
  const calculated = await calculatedValuesOf(earlier.all, flow, earlier.project);
  return { exists: true, nodes: flow.nodes, edges: flow.edges, ...(Object.keys(calculated).length > 0 ? { calculated } : {}) };
}

const hasCalculatedAttribute = (data: unknown) => {
  const attributes = (data as { attributes?: unknown } | null)?.attributes;
  return Array.isArray(attributes) && attributes.some((attribute) => isCalculatedAttribute(attribute as { type?: string }));
};

/**
 * The calculated values of a diagram's elements as the editor would show
 * them, over every diagram given (#200). Only those that differ from the
 * stored value are listed; none when nothing is calculated.
 */
async function calculatedValuesOf(
  flows: FlowLike[],
  flow: FlowLike,
  project: { referencedMetamodels: number[] | null; balanceSpaces: BalanceSpace[] },
): Promise<Record<string, Record<string, string>>> {
  const result: Record<string, Record<string, string>> = {};
  if (!flow.nodes.some((node) => hasCalculatedAttribute(node.data))) return result;
  try {
    const knowledge = await metamodelKnowledge(project.referencedMetamodels ?? []);
    const calculator = new RelatedCalculator(
      linkRelationships({ ...graphFromFlows(flows), spaces: readBalanceSpaces(project.balanceSpaces) }, knowledge.relations, knowledge.parentMap, knowledge.typeNames, knowledge.sameAs, knowledge.lists),
    );
    for (const node of flow.nodes) {
      const values = calculator.calculatedValues(node.id);
      if (values.size > 0) result[node.id] = Object.fromEntries(values);
    }
  } catch {
    // Values that cannot be worked out are left out; the stored ones are shown.
  }
  return result;
}

type OpOf<K extends TimelineOp["op"]> = Extract<TimelineOp, { op: K }>;

/** Neighbouring operations of the same kind: one statement (per chunk) writes each run. */
function runsOf(ops: TimelineOp[]): TimelineOp[][] {
  const runs: TimelineOp[][] = [];
  for (const op of ops) {
    const last = runs[runs.length - 1];
    if (last && last[0].op === op.op) last.push(op);
    else runs.push([op]);
  }
  return runs;
}

/** Operations by the diagram they are in, for deleting a diagram's rows together. */
function byView<T extends { viewId: number }>(ops: T[]): T[][] {
  const groups = new Map<number, T[]>();
  for (const op of ops) groups.set(op.viewId, [...(groups.get(op.viewId) ?? []), op]);
  return Array.from(groups.values()).flatMap((group) => chunks(group));
}

/**
 * Writes the operations `applyOps` took to the database, in their order.
 * Creations and deletions of one kind that follow each other are one
 * statement per chunk: a restore that brings back a large diagram writes
 * thousands of rows. Changes (`*-update`, `placement-move`) are one each.
 */
async function writeOps(tx: Transaction, projectId: number, ops: TimelineOp[]) {
  for (const run of runsOf(ops)) {
    switch (run[0].op) {
      case "node-create":
        for (const chunk of chunks(run as OpOf<"node-create">[])) {
          await tx.insert(nodes).values(chunk.map(({ node }) => ({ id: node.id, projectId, type: node.type, data: node.data })));
        }
        break;
      case "node-delete":
        for (const chunk of chunks(run as OpOf<"node-delete">[])) {
          await tx.delete(nodes).where(and(inArray(nodes.id, chunk.map(({ node }) => node.id)), eq(nodes.projectId, projectId)));
        }
        break;
      case "placement-add":
        for (const chunk of chunks(run as OpOf<"placement-add">[])) {
          await tx
            .insert(nodeViews)
            .values(chunk.map((op) => ({ nodeId: op.nodeId, viewId: op.viewId, position: op.placement.position, parentId: op.placement.parentId })));
        }
        break;
      case "placement-remove":
        for (const chunk of byView(run as OpOf<"placement-remove">[])) {
          await tx
            .delete(nodeViews)
            .where(and(eq(nodeViews.viewId, chunk[0].viewId), inArray(nodeViews.nodeId, chunk.map((op) => op.nodeId))));
        }
        break;
      case "edge-add":
        for (const chunk of chunks(run as OpOf<"edge-add">[])) {
          await tx.insert(edges).values(chunk.map((op) => ({ ...op.edge, viewId: op.viewId })));
        }
        break;
      case "edge-remove":
        for (const chunk of byView(run as OpOf<"edge-remove">[])) {
          await tx.delete(edges).where(and(eq(edges.viewId, chunk[0].viewId), inArray(edges.id, chunk.map((op) => op.edge.id))));
        }
        break;
      case "view-create":
        // With their old ids: earlier steps name the diagrams by them.
        await tx.insert(views).values(
          (run as OpOf<"view-create">[]).map(({ view }) => ({
            id: view.id,
            projectId,
            name: view.name,
            description: view.description,
            viewType: view.viewType,
            modelRules: view.modelRules as View["modelRules"],
            createdAt: view.createdAt ? new Date(view.createdAt) : null,
          })),
        );
        break;
      case "view-delete":
        await tx
          .delete(views)
          .where(and(inArray(views.id, (run as OpOf<"view-delete">[]).map(({ view }) => view.id)), eq(views.projectId, projectId)));
        break;
      default:
        for (const op of run) await writeChange(tx, projectId, op as OpOf<"node-update" | "placement-move" | "edge-update">);
    }
  }
}

/** A change to a row that stays: each has values of its own, so one statement each. */
async function writeChange(tx: Transaction, projectId: number, op: OpOf<"node-update" | "placement-move" | "edge-update">) {
  switch (op.op) {
    case "node-update":
      await tx
        .update(nodes)
        .set({ type: op.after.type, data: op.after.data })
        .where(and(eq(nodes.id, op.id), eq(nodes.projectId, projectId)));
      break;
    case "placement-move":
      await tx
        .update(nodeViews)
        .set({ position: op.after.position, parentId: op.after.parentId })
        .where(and(eq(nodeViews.nodeId, op.nodeId), eq(nodeViews.viewId, op.viewId)));
      break;
    case "edge-update":
      await tx
        .update(edges)
        .set({
          source: op.after.source,
          target: op.after.target,
          edgeType: op.after.edgeType,
          sourceHandle: op.after.sourceHandle,
          targetHandle: op.after.targetHandle,
          data: op.after.data,
        })
        .where(and(eq(edges.id, op.after.id), eq(edges.viewId, op.viewId)));
      break;
  }
}

/**
 * Makes the project what it was after step `target` (`0`: before the first
 * step) by undoing the later steps. The restore is a step itself, so it can
 * be undone the same way. What it changes in a metamodel reaches the models
 * made from it, as a save does: `relabeled` relationships, and the elements
 * that `followed` a type, whose values the caller refreshes.
 */
export async function restoreTimeline(
  projectId: number,
  target: number,
): Promise<{ step: TimelineStep; undoneSteps: number; relabeled: number; followed: FollowedTypeChanges }> {
  return db.transaction(async (tx) => {
    const project = await requireProject(tx, projectId);
    const { ops, undoneSteps } = await undoOpsTo(tx, projectId, target);
    if (undoneSteps === 0) throw new TimelineError("This is the latest step: there is nothing to restore.", 409);

    const { state } = await loadProjectState(tx, project, introducedIds(ops));
    const before = copyProjectState(state);
    applyOps(state, ops);
    // Only what differs is written and recorded, not every change of the undone steps (see netOps).
    const applied = netOps(before, state);
    if (applied.length === 0) throw new TimelineError("The model already is as it was at this step.", 409);
    // A model's rules apply to all its diagrams: they stay when the one they were written in goes (#530).
    const leaving = applied.flatMap((op) => (op.op === "view-delete" ? [op.view] : []));
    const home = applied.flatMap((op) => (op.op === "view-create" && isTimelineView(op.view) ? [op.view] : [])).at(0);
    if (await keepModelRulesOf(tx, projectId, leaving.map((view) => view.id))) {
      for (const view of leaving) view.modelRules = [];
    } else if (project.projectType === "instance" && home) {
      // No present diagram stays: the first one that comes back takes the rules of all that go.
      home.modelRules = modelRulesOf([home, ...leaving] as View[]);
      for (const view of leaving) view.modelRules = [];
    }
    await writeOps(tx, projectId, applied);
    await tx.update(projects).set({ updatedAt: timelineClock.now() }).where(eq(projects.id, projectId));
    const carried =
      project.projectType === "metamodel" ? await carryRestoreToModels(tx, project, applied) : { relabeled: 0, followed: new Map() };

    let title = "Restored the state before the first step";
    if (target !== 0) {
      const [to] = await tx.select({ title: timelineSteps.title }).from(timelineSteps).where(eq(timelineSteps.id, target));
      title = `Restored the state after: ${to.title}`;
    }
    const [step] = await recordSteps(
      tx,
      projectId,
      null,
      [{ kind: "restore", subjectId: null, count: undoneSteps, ops: applied }],
      () => undefined,
      { title },
    );
    return { step: toStep(step, new Map()), undoneSteps, ...carried };
  });
}

// ---------------------------------------------------------------------------
// Sessions and domain phases
// ---------------------------------------------------------------------------

async function requireGroup(tx: Transaction, projectId: number, groupId: number) {
  const [group] = await tx
    .select()
    .from(timelineGroups)
    .where(and(eq(timelineGroups.id, groupId), eq(timelineGroups.projectId, projectId)));
  if (!group) throw new TimelineError("Group not found", 404);
  return group;
}

/** Starts a session now; the one that was open ends. */
export async function startSession(projectId: number, name?: string): Promise<TimelineGroup> {
  return db.transaction(async (tx) => {
    await requireProject(tx, projectId);
    const now = timelineClock.now();
    await endOpenGroups(tx, projectId, "session", now);
    return toGroup(await createSession(tx, projectId, name, now));
  });
}

/**
 * Starts a domain phase; the one that was open ends. With `fromStepId` the
 * phase begins at that step: it and all later steps move into it, and phases
 * that lose all their steps this way are removed.
 */
export async function startDomain(
  projectId: number,
  input: { name: string; color?: string; fromStepId?: number },
): Promise<TimelineGroup> {
  return db.transaction(async (tx) => {
    await requireProject(tx, projectId);
    const now = timelineClock.now();
    let startedAt = now;
    if (input.fromStepId !== undefined) {
      const [from] = await tx
        .select({ createdAt: timelineSteps.createdAt })
        .from(timelineSteps)
        .where(and(eq(timelineSteps.id, input.fromStepId), eq(timelineSteps.projectId, projectId)));
      if (!from) throw new TimelineError("Step not found", 404);
      startedAt = new Date(from.createdAt);
    }
    // Ended where the new phase starts, which may lie in the past.
    await endOpenGroups(tx, projectId, "domain", startedAt);
    const [domain] = await tx
      .insert(timelineGroups)
      .values({ projectId, kind: "domain", name: input.name, color: input.color ?? defaultDomainColor(input.name), startedAt })
      .returning();

    if (input.fromStepId !== undefined) {
      const inRange = and(eq(timelineSteps.projectId, projectId), gte(timelineSteps.id, input.fromStepId));
      const moved = await tx.selectDistinct({ domainId: timelineSteps.domainId }).from(timelineSteps).where(inRange);
      await tx.update(timelineSteps).set({ domainId: domain.id }).where(inRange);
      for (const { domainId } of moved) {
        if (domainId === null) continue;
        const [{ left }] = await tx.select({ left: count() }).from(timelineSteps).where(eq(timelineSteps.domainId, domainId));
        if (Number(left) === 0) await tx.delete(timelineGroups).where(eq(timelineGroups.id, domainId));
      }
    }
    return toGroup(domain);
  });
}

export async function updateGroup(
  projectId: number,
  groupId: number,
  input: { name?: string; color?: string | null; sessionGroupId?: number | null },
): Promise<TimelineGroup> {
  return db.transaction(async (tx) => {
    const group = await requireGroup(tx, projectId, groupId);
    if (input.color !== undefined && group.kind !== "domain") throw new TimelineError("Only domain phases have a colour", 400);
    if (input.sessionGroupId !== undefined && group.kind !== "session") {
      throw new TimelineError("Only a session can be put in a session group", 400);
    }
    if (input.sessionGroupId != null) await requireSessionGroup(tx, projectId, input.sessionGroupId);
    const [updated] = await tx
      .update(timelineGroups)
      .set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.color !== undefined ? { color: input.color } : {}),
        ...(input.sessionGroupId !== undefined ? { parentId: input.sessionGroupId } : {}),
      })
      .where(eq(timelineGroups.id, groupId))
      .returning();
    // A session group is its sessions: the one this session left is gone when it was the last.
    if (input.sessionGroupId !== undefined) await removeEmptySessionGroups(tx, projectId, [group.parentId]);
    return toGroup(updated);
  });
}

/** Ends a group: the next step starts a new session, or belongs to no domain phase. */
export async function endGroup(projectId: number, groupId: number): Promise<TimelineGroup> {
  return db.transaction(async (tx) => {
    const group = await requireGroup(tx, projectId, groupId);
    if (group.kind === "session-group") throw new TimelineError("A session group does not end: remove it to dissolve it", 400);
    if (group.endedAt) throw new TimelineError(`This ${group.kind === "domain" ? "domain phase" : "session"} has already ended`, 409);
    const [updated] = await tx
      .update(timelineGroups)
      .set({ endedAt: timelineClock.now() })
      .where(eq(timelineGroups.id, groupId))
      .returning();
    return toGroup(updated);
  });
}

/**
 * Removes a domain phase (its steps stay, outside any phase) or a session
 * group (its sessions stay, outside any group). Sessions cannot be removed.
 */
export async function deleteGroup(projectId: number, groupId: number): Promise<void> {
  await db.transaction(async (tx) => {
    const group = await requireGroup(tx, projectId, groupId);
    if (group.kind === "session") throw new TimelineError("A session cannot be removed: every step belongs to one", 400);
    await tx.delete(timelineGroups).where(eq(timelineGroups.id, groupId));
  });
}

// ---------------------------------------------------------------------------
// Session groups and moving steps
// ---------------------------------------------------------------------------

async function requireSessionGroup(tx: Transaction, projectId: number, groupId: number) {
  const [group] = await tx
    .select()
    .from(timelineGroups)
    .where(and(eq(timelineGroups.id, groupId), eq(timelineGroups.projectId, projectId), eq(timelineGroups.kind, "session-group")));
  if (!group) throw new TimelineError("Session group not found", 404);
  return group;
}

/** The sessions with these ids, all of them, or a 404: none may be missing or belong elsewhere. */
async function requireSessions(tx: Transaction, projectId: number, sessionIds: number[]) {
  const found = await tx
    .select()
    .from(timelineGroups)
    .where(and(inArray(timelineGroups.id, sessionIds), eq(timelineGroups.projectId, projectId), eq(timelineGroups.kind, "session")));
  if (found.length !== new Set(sessionIds).size) throw new TimelineError("Session not found", 404);
  return found;
}

/** Removes the session groups among `groupIds` that have no session left. */
async function removeEmptySessionGroups(tx: Transaction, projectId: number, groupIds: Array<number | null>) {
  for (const groupId of Array.from(new Set(groupIds))) {
    if (groupId === null) continue;
    const [{ left }] = await tx.select({ left: count() }).from(timelineGroups).where(eq(timelineGroups.parentId, groupId));
    if (Number(left) > 0) continue;
    await tx
      .delete(timelineGroups)
      .where(and(eq(timelineGroups.id, groupId), eq(timelineGroups.projectId, projectId), eq(timelineGroups.kind, "session-group")));
  }
}

/**
 * Groups sessions under a name. A session that is in another group moves
 * into this one; a group that loses all its sessions that way is removed.
 */
export async function createSessionGroup(projectId: number, input: { name: string; sessionIds: number[] }): Promise<TimelineGroup> {
  return db.transaction(async (tx) => {
    await requireProject(tx, projectId);
    const sessions = await requireSessions(tx, projectId, input.sessionIds);
    const [group] = await tx
      .insert(timelineGroups)
      .values({ projectId, kind: "session-group", name: input.name, startedAt: timelineClock.now() })
      .returning();
    await tx.update(timelineGroups).set({ parentId: group.id }).where(inArray(timelineGroups.id, input.sessionIds));
    await removeEmptySessionGroups(tx, projectId, sessions.map((session) => session.parentId));
    return toGroup(group);
  });
}

/**
 * Moves steps into another session: an existing one, or a new one made for
 * them (it spans from the first to the last of the moved steps and takes no
 * further steps). The steps keep their place in the timeline; only the
 * session they count to changes. A closed session that loses all its steps
 * is removed, and with it a session group that was only that session.
 */
export async function moveSteps(
  projectId: number,
  input: { stepIds: number[]; sessionId?: number; newSessionName?: string },
): Promise<{ session: TimelineGroup; moved: number }> {
  return db.transaction(async (tx) => {
    await requireProject(tx, projectId);
    const steps = await tx
      .select({ id: timelineSteps.id, sessionId: timelineSteps.sessionId, createdAt: timelineSteps.createdAt })
      .from(timelineSteps)
      .where(and(inArray(timelineSteps.id, input.stepIds), eq(timelineSteps.projectId, projectId)))
      .orderBy(asc(timelineSteps.id));
    if (steps.length !== new Set(input.stepIds).size) throw new TimelineError("Step not found", 404);

    let target: TimelineGroupRow;
    if (input.sessionId !== undefined) {
      [target] = await requireSessions(tx, projectId, [input.sessionId]);
    } else {
      [target] = await tx
        .insert(timelineGroups)
        .values({
          projectId,
          kind: "session",
          name: input.newSessionName!,
          startedAt: new Date(steps[0].createdAt),
          endedAt: new Date(steps[steps.length - 1].createdAt),
        })
        .returning();
    }

    const moving = steps.filter((step) => step.sessionId !== target.id);
    if (moving.length > 0) {
      await tx.update(timelineSteps).set({ sessionId: target.id }).where(inArray(timelineSteps.id, moving.map((step) => step.id)));
    }
    const left = Array.from(new Set(moving.map((step) => step.sessionId)));
    const leftRows = left.length ? await tx.select().from(timelineGroups).where(inArray(timelineGroups.id, left)) : [];
    for (const session of leftRows) {
      // The open session waits for its next step; a closed one without steps is nothing.
      if (session.endedAt === null) continue;
      const [{ remaining }] = await tx.select({ remaining: count() }).from(timelineSteps).where(eq(timelineSteps.sessionId, session.id));
      if (Number(remaining) > 0) continue;
      await tx.delete(timelineGroups).where(eq(timelineGroups.id, session.id));
      await removeEmptySessionGroups(tx, projectId, [session.parentId]);
    }
    return { session: toGroup(target), moved: moving.length };
  });
}
