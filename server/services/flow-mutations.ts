import { createHash, randomUUID } from "node:crypto";
import { withoutCalculatedValues } from "@shared/related-formula";
import { isQualifiedRelationId, normalizeRelationship } from "@shared/relationships";
import { copyOfRelationship, hiddenRelationships, relationshipKey, sameRelationshipData, withSharedData } from "@shared/relationship-copies";
import { interfaceTypeIds } from "@shared/interfaces";
import { db } from "../db";
import { NotFoundError } from "../errors";
import {
  edges,
  nodes,
  nodeViews,
  projects,
  views,
  type FlowEdge,
  type FlowNodeWithPosition,
} from "@shared/schema";
import type {
  FlowEdgeInput,
  SyncFlowNodeInput,
} from "@shared/flow-inputs";
import {
  flowEdgeSchema,
  flowNodeInputSchema,
  flowResponseSchema,
  flowSyncInputSchema,
} from "@shared/routes";
import { and, eq, inArray, ne, notExists, or, sql } from "drizzle-orm";
import { changedTypeAttributes, type TypeAttributeChange } from "@shared/type-attributes";
import { canonical } from "./timeline-engine";
import { chunks } from "./chunks";
import { jsonBytes, readInSteps } from "./read-steps";
import { followTypeChanges, relabelModelRelationships, renamedRelationships, type FollowedTypeChanges } from "./metamodel-changes";
import { metamodelTypesOf } from "./view-layout";
import { isTimelineView, readViewSnapshot, recordPlacement, recordViewChanges } from "./timeline";

/**
 * Validate flow identity and geometry before any records are written or
 * exposed to the canvas. Route parsing provides the same protection for HTTP
 * callers, but this guard also covers seed data and direct service callers.
 */
export function validateFlowRecords(
  flowNodes: SyncFlowNodeInput[],
  flowEdges: FlowEdgeInput[],
) {
  const result = flowSyncInputSchema.safeParse({
    nodes: flowNodes,
    edges: flowEdges,
  });
  if (!result.success) throw result.error;
}

type Flow = { nodes: FlowNodeWithPosition[]; edges: FlowEdge[] };
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
/** The database, or a transaction to read inside it. */
type Reader = Pick<Transaction, "select">;

export async function getFlow(viewId: number): Promise<Flow> {
  return (await getFlows([viewId])).get(viewId)!;
}

/**
 * The flows of several diagrams, by view id, all as they are at one moment
 * (a whole project for export and Validate). The number of queries does not
 * depend on the number of diagrams, only a very large project is read in
 * steps. Each flow is checked as `getFlow` checks it; a view without content
 * gets an empty flow.
 */
export async function getFlows(viewIds: number[], reader?: Reader): Promise<Map<number, Flow>> {
  if (viewIds.length === 0) return new Map();
  if (reader) return readFlows(viewIds, reader);
  return db.transaction((tx) => readFlows(viewIds, tx), { isolationLevel: "repeatable read", accessMode: "read only" });
}

async function readFlows(viewIds: number[], reader: Reader): Promise<Map<number, Flow>> {
  const byView = new Map<number, Flow>(viewIds.map((id) => [id, { nodes: [], edges: [] }]));

  const nodeSizes = await reader
    .select({ key: { viewId: nodeViews.viewId, nodeId: nodeViews.nodeId }, bytes: jsonBytes(nodes.data) })
    .from(nodeViews)
    .innerJoin(nodes, eq(nodeViews.nodeId, nodes.id))
    .where(inArray(nodeViews.viewId, viewIds));
  const nodeRows = await readInSteps(nodeSizes, (keys) => reader
    .select({
      viewId: nodeViews.viewId,
      id: nodes.id,
      projectId: nodes.projectId,
      type: nodes.type,
      data: nodes.data,
      createdAt: nodes.createdAt,
      position: nodeViews.position,
      parentId: nodeViews.parentId,
    })
    .from(nodeViews)
    .innerJoin(nodes, eq(nodeViews.nodeId, nodes.id))
    .where(
      keys
        ? // One parameter for all keys: a list of pairs becomes one condition per pair, too deep for the embedded database.
          sql`(${nodeViews.viewId}, ${nodeViews.nodeId}) in (
            select (key->>'viewId')::int, key->>'nodeId' from jsonb_array_elements(${JSON.stringify(keys)}::jsonb) as key)`
        : inArray(nodeViews.viewId, viewIds),
    ));
  for (const { viewId, ...node } of nodeRows) byView.get(viewId)!.nodes.push(node as FlowNodeWithPosition);

  const edgeSizes = await reader.select({ key: edges.id, bytes: jsonBytes(edges.data) }).from(edges).where(inArray(edges.viewId, viewIds));
  const edgeRows = await readInSteps(edgeSizes, (ids) =>
    reader.select().from(edges).where(ids ? inArray(edges.id, ids) : inArray(edges.viewId, viewIds)),
  );
  for (const edge of edgeRows) byView.get(edge.viewId)!.edges.push(edge);

  for (const flow of Array.from(byView.values())) {
    const result = flowResponseSchema.safeParse(flow);
    if (!result.success) throw result.error;
  }
  return byView;
}

const recordOf = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/** Without which metamodel relationship it stands for: Symlit works that out itself (`recordRelationshipLinks`). */
const withoutRelationLink = (data: unknown): unknown => {
  if (recordOf(data).relationId === undefined) return data;
  const { relationId: _relationId, ...rest } = recordOf(data);
  return rest;
};

/**
 * A save from before Symlit recorded which metamodel relationship a relationship
 * stands for does not know it: it is kept while ends, kind and name are the same.
 */
function keepRelationLink<T extends { source: string; target: string; edgeType: string; data: Record<string, unknown> }>(
  edge: T,
  stored: { source: string; target: string; edgeType: string; data: unknown } | undefined,
): T {
  const sent = edge.data.relationId;
  const recorded = recordOf(stored?.data).relationId;
  if (!stored || typeof recorded !== "string" || !recorded) return edge;
  if (typeof sent === "string" && sent && !isQualifiedRelationId(sent)) return edge;
  const same =
    stored.source === edge.source &&
    stored.target === edge.target &&
    stored.edgeType === edge.edgeType &&
    (recordOf(stored.data).label ?? "") === (edge.data.label ?? "");
  return same ? { ...edge, data: { ...edge.data, relationId: recorded } } : edge;
}

/**
 * A fingerprint of everything a diagram shows: its elements' data (shared
 * with other diagrams), their placement here and its relationships. A save
 * names the revision it was based on, so a diagram that changed in between
 * (in another tab, or through an element edited in another diagram) is not
 * overwritten unnoticed.
 */
export function flowRevision(flow: { nodes: FlowNodeWithPosition[]; edges: FlowEdge[] }): string {
  const byId = <T extends { id: string }>(items: T[]) =>
    [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const content = {
    nodes: byId(flow.nodes).map((node) => [
      node.id,
      node.type,
      // Calculated values follow from the rest and from other elements: not a change of this diagram.
      canonical(withoutCalculatedValues(node.data)),
      canonical(node.position),
      node.parentId ?? null,
    ]),
    edges: byId(flow.edges).map((edge) => [
      edge.id,
      edge.source,
      edge.target,
      edge.edgeType,
      edge.sourceHandle ?? null,
      edge.targetHandle ?? null,
      canonical(withoutRelationLink(withoutCalculatedValues(edge.data)) ?? null),
    ]),
  };
  return createHash("sha1").update(JSON.stringify(content)).digest("hex").slice(0, 16);
}

/** A relationship id of the save already belongs to a relationship in another diagram. */
export class RelationshipIdTakenError extends Error {
  readonly status = 400;
  constructor(readonly ids: string[]) {
    super(
      ids.length === 1
        ? "A relationship in this diagram has the same id as one in another diagram. Remove it and draw it again."
        : `${ids.length} relationships in this diagram have the same ids as relationships in another diagram. Remove them and draw them again.`,
    );
  }
}

/** An element of a project that the diagram's project neither is nor references. */
export class ForeignElementError extends Error {
  readonly status = 400;
}

/** The diagram changed since the revision a save was based on. */
export class FlowConflictError extends Error {
  readonly status = 409;
  constructor() {
    super("This diagram was changed somewhere else since you opened it.");
  }
}

/** The revision of a diagram as it is stored now (or in `reader`'s transaction); null for a damaged one. */
export async function currentRevision(viewId: number, reader: Reader = db): Promise<string | null> {
  try {
    return flowRevision((await getFlows([viewId], reader)).get(viewId)!);
  } catch {
    // A damaged diagram has no revision; saving a repaired copy must work.
    return null;
  }
}

export type FlowRecoveryIssue = {
  type: "node" | "edge";
  id: string;
  index: number;
  field: string;
  message: string;
};

const appendSchemaIssues = (
  issues: FlowRecoveryIssue[],
  type: FlowRecoveryIssue["type"],
  id: string,
  index: number,
  result: { success: false; error: { issues: Array<{ path: PropertyKey[]; message: string }> } },
) => {
  for (const issue of result.error.issues) {
    issues.push({
      type,
      id,
      index,
      field: issue.path.length > 0 ? issue.path.map(String).join(".") : "record",
      message: issue.message,
    });
  }
};

/**
 * Read the saved records without hydrating them into React Flow. This is the
 * recovery-only counterpart to getFlow: malformed geometry and endpoints are
 * returned as inspectable records instead of being rejected by the response
 * schema.
 */
export async function getFlowRecovery(viewId: number) {
  const [view] = await db.select().from(views).where(eq(views.id, viewId));
  if (!view) return null;

  const flowNodes = await db
    .select({
      id: nodes.id,
      type: nodes.type,
      data: nodes.data,
      position: nodeViews.position,
      parentId: nodeViews.parentId,
    })
    .from(nodeViews)
    .innerJoin(nodes, eq(nodeViews.nodeId, nodes.id))
    .where(eq(nodeViews.viewId, viewId));

  const flowEdges = await db
    .select({
      id: edges.id,
      source: edges.source,
      target: edges.target,
      edgeType: edges.edgeType,
      sourceHandle: edges.sourceHandle,
      targetHandle: edges.targetHandle,
      data: edges.data,
    })
    .from(edges)
    .where(eq(edges.viewId, viewId));

  const issues: FlowRecoveryIssue[] = [];
  flowNodes.forEach((node, index) => {
    const result = flowNodeInputSchema.safeParse(node);
    if (!result.success) {
      appendSchemaIssues(issues, "node", node.id, index, result);
    }
  });

  const nodeIds = new Set(flowNodes.map((node) => node.id));
  const edgeIds = new Set<string>();
  flowEdges.forEach((edge, index) => {
    const result = flowEdgeSchema.safeParse(edge);
    if (!result.success) {
      appendSchemaIssues(issues, "edge", edge.id, index, result);
    }

    if (edgeIds.has(edge.id)) {
      issues.push({
        type: "edge",
        id: edge.id,
        index,
        field: "id",
        message: `Duplicate edge ID: ${edge.id}`,
      });
    }
    edgeIds.add(edge.id);

    if (!nodeIds.has(edge.source)) {
      issues.push({
        type: "edge",
        id: edge.id,
        index,
        field: "source",
        message: `Edge source does not reference a node: ${edge.source}`,
      });
    }
    if (!nodeIds.has(edge.target)) {
      issues.push({
        type: "edge",
        id: edge.id,
        index,
        field: "target",
        message: `Edge target does not reference a node: ${edge.target}`,
      });
    }
  });

  return {
    nodes: flowNodes,
    edges: flowEdges,
    issues,
  };
}

/**
 * Elements live at project scope and are placed in diagrams through
 * `node_views`. An element is deleted once it is no longer placed in any
 * diagram (including pattern and internal views). Only the given candidate
 * ids are considered, so unrelated rows are never touched.
 */
export async function deleteUnplacedNodes(
  tx: Transaction,
  candidateIds: Iterable<string>,
): Promise<number> {
  const ids = Array.from(new Set(candidateIds));
  if (ids.length === 0) return 0;
  const deleted = await tx
    .delete(nodes)
    .where(
      and(
        inArray(nodes.id, ids),
        notExists(
          tx
            .select({ one: sql`1` })
            .from(nodeViews)
            .where(eq(nodeViews.nodeId, nodes.id)),
        ),
      ),
    )
    .returning({ id: nodes.id });
  return deleted.length;
}

export async function syncFlow(
  viewId: number,
  newNodes: SyncFlowNodeInput[],
  newEdges: FlowEdgeInput[],
  options: { baseRevision?: string } = {},
): Promise<{ revision: string | null; relabeled: number; followed: FollowedTypeChanges }> {
  validateFlowRecords(newNodes, newEdges);

  const [view] = await db.select().from(views).where(eq(views.id, viewId));
  if (!view) throw new NotFoundError("Diagram not found");

  const [project] = await db
    .select({
      id: projects.id,
      userId: projects.userId,
      projectType: projects.projectType,
      referencedMetamodels: projects.referencedMetamodels,
    })
    .from(projects)
    .where(eq(projects.id, view.projectId));
  if (!project) throw new NotFoundError("Project not found");

  // Relationship ids are unique across all diagrams (they are the primary
  // key). Say so instead of failing on the constraint.
  if (newEdges.length > 0) {
    const taken = await db
      .select({ id: edges.id })
      .from(edges)
      .where(and(inArray(edges.id, newEdges.map((edge) => edge.id)), ne(edges.viewId, viewId)));
    if (taken.length > 0) throw new RelationshipIdTakenError(taken.map((row) => row.id));
  }

  const allowedExternalProjectIds = new Set(
    project.referencedMetamodels ?? [],
  );
  const nodeIds = newNodes.map((node) => node.id);
  const existingNodes = nodeIds.length
    ? await db
        .select({ id: nodes.id, projectId: nodes.projectId })
        .from(nodes)
        .where(inArray(nodes.id, nodeIds))
    : [];
  const existingNodeById = new Map(
    existingNodes.map((node) => [node.id, node]),
  );

  let relabeled = 0;
  let followed: FollowedTypeChanges = new Map();
  let revision: string | null = null;
  await db.transaction(async (tx) => {
    // Saves of one diagram take turns from here (#74): two saves based on the
    // same revision both passed the check when it ran before the transaction,
    // and the second overwrote the first. NO KEY UPDATE still lets elements
    // be placed in the diagram meanwhile (that only needs a key-share lock).
    const [locked] = await tx.select({ id: views.id }).from(views).where(eq(views.id, viewId)).for("no key update");
    if (!locked) throw new NotFoundError("Diagram not found");
    if (options.baseRevision !== undefined) {
      const stored = await currentRevision(viewId, tx);
      if (stored !== null && stored !== options.baseRevision) throw new FlowConflictError();
    }

    // In a metamodel, a renamed relationship renames the model relationships made from it.
    const renamed =
      project.projectType === "metamodel"
        ? renamedRelationships(
            await tx.select({ id: edges.id, data: edges.data }).from(edges).where(eq(edges.viewId, viewId)),
            newEdges,
          )
        : new Map<string, string>();
    // In a metamodel, a type's changed formula, unit or range reaches the elements made from it (#280, #308).
    const typeChanges: TypeAttributeChange[] = [];
    if (project.projectType === "metamodel" && nodeIds.length > 0) {
      const saved = new Map(newNodes.map((node) => [node.id, node.data]));
      const stored = await tx
        .select({ id: nodes.id, data: nodes.data })
        .from(nodes)
        .where(and(inArray(nodes.id, nodeIds), eq(nodes.projectId, view.projectId)));
      for (const row of stored) typeChanges.push(...changedTypeAttributes(view.projectId, row.id, row.data, saved.get(row.id)));
    }
    const previouslyPlaced = await tx
      .select({ nodeId: nodeViews.nodeId })
      .from(nodeViews)
      .where(eq(nodeViews.viewId, viewId));
    // The modeling timeline records what the save changes: the diagram is read before and after it.
    const labels = new Map<string, string>();
    const before = isTimelineView(view) ? await readViewSnapshot(tx, view, nodeIds, labels) : null;
    const storedEdges = new Map(
      (await tx.select({ id: edges.id, source: edges.source, target: edges.target, edgeType: edges.edgeType, data: edges.data }).from(edges).where(eq(edges.viewId, viewId)))
        .map((row) => [row.id, row]),
    );
    await tx.delete(nodeViews).where(eq(nodeViews.viewId, viewId));
    await tx.delete(edges).where(eq(edges.viewId, viewId));

    if (newNodes.length > 0) {
      const canonicalNodes = newNodes.map((node) => ({
        id: node.id,
        projectId: view.projectId,
        type: node.type ?? "default",
        data: node.data,
      }));

      // Elements of a referenced metamodel are only placed here, never written.
      const ownNodes = canonicalNodes.filter((canonicalNode) => {
        const existingNode = existingNodeById.get(canonicalNode.id);
        if (!existingNode || existingNode.projectId === view.projectId) return true;
        if (!allowedExternalProjectIds.has(existingNode.projectId)) {
          throw new ForeignElementError("The diagram contains an element of a project this one does not reference.");
        }
        return false;
      });
      // One statement per chunk instead of one per element: saving a large diagram took seconds.
      for (const chunk of chunks(ownNodes)) {
        await tx
          .insert(nodes)
          .values(chunk)
          .onConflictDoUpdate({
            target: nodes.id,
            set: {
              projectId: sql`excluded.project_id`,
              type: sql`excluded.type`,
              data: sql`excluded.data`,
            },
          });
      }

      const viewNodes = newNodes.map((node) => ({
        nodeId: node.id,
        viewId,
        position: node.position,
        parentId: node.parentId ?? null,
      }));
      for (const chunk of chunks(viewNodes)) await tx.insert(nodeViews).values(chunk);
    }

    if (newEdges.length > 0) {
      const edgesWithView = newEdges.map((edge) => ({ ...keepRelationLink(normalizeRelationship(edge), storedEdges.get(edge.id)), viewId }));
      for (const chunk of chunks(edgesWithView)) await tx.insert(edges).values(chunk);
      // A relationship this diagram changed is changed in the other diagrams that show it (#130).
      // So is one that leads elsewhere now, or the other way round: of copies with different ends only one is counted (#658).
      const endsMoved = (edge: (typeof edgesWithView)[number]) => {
        const stored = storedEdges.get(edge.id);
        return stored !== undefined && (stored.source !== edge.source || stored.target !== edge.target);
      };
      const changed = edgesWithView.filter((edge) => {
        const stored = storedEdges.get(edge.id);
        if (!stored) return relationshipKey(edge) !== edge.id;
        return stored.edgeType !== edge.edgeType || !sameRelationshipData(stored.data, edge.data) || endsMoved(edge);
      });
      if (changed.length > 0) await updateLinkedCopies(tx, view, changed, new Set(changed.filter(endsMoved).map(relationshipKey)));
    }

    const keptIds = new Set(nodeIds);
    await deleteUnplacedNodes(
      tx,
      previouslyPlaced
        .map((row) => row.nodeId)
        .filter((id) => !keptIds.has(id)),
    );
    await tx.update(projects).set({ updatedAt: new Date() }).where(eq(projects.id, view.projectId));
    if (renamed.size > 0) relabeled = await relabelModelRelationships(tx, renamed, project.userId);
    if (typeChanges.length > 0) followed = await followTypeChanges(tx, typeChanges, project.userId);
    if (before) {
      const touched = [...previouslyPlaced.map((row) => row.nodeId), ...nodeIds];
      await recordViewChanges(tx, view, before, await readViewSnapshot(tx, view, touched, labels), labels);
    }
    // Read before committing: a change committed right after this one must
    // not be part of the revision this save hands back.
    revision = await currentRevision(viewId, tx);
  });
  return { revision, relabeled, followed };
}

/**
 * Gives the other copies of the changed relationships (in other diagrams of
 * the project) the changed values, keeping how each copy is drawn. Those of a
 * `moved` one lead where it does now; a diagram without one of its elements
 * no longer shows it. Each diagram changed this way is a step of the modeling
 * timeline.
 */
async function updateLinkedCopies(
  tx: Transaction,
  view: { id: number; projectId: number },
  changed: Array<{ id: string; source: string; target: string; edgeType: string; data: Record<string, unknown> }>,
  moved: ReadonlySet<string>,
) {
  const byKey = new Map(changed.map((edge) => [relationshipKey(edge), edge]));
  const keys = Array.from(byKey.keys());
  const copies = await tx
    .select({ id: edges.id, viewId: edges.viewId, source: edges.source, target: edges.target, sourceHandle: edges.sourceHandle, targetHandle: edges.targetHandle, edgeType: edges.edgeType, data: edges.data })
    .from(edges)
    .innerJoin(views, eq(edges.viewId, views.id))
    .where(
      and(
        eq(views.projectId, view.projectId),
        ne(edges.viewId, view.id),
        or(inArray(edges.id, keys), inArray(sql<string>`${edges.data}->>'copyOf'`, keys)),
      ),
    );
  const elsewhere = copies.filter((copy) => {
    const from = moved.has(relationshipKey(copy)) ? byKey.get(relationshipKey(copy)) : undefined;
    return from && (copy.source !== from.source || copy.target !== from.target);
  });
  const placed = new Set<string>();
  if (elsewhere.length > 0) {
    const ends = elsewhere.flatMap((copy) => [byKey.get(relationshipKey(copy))!.source, byKey.get(relationshipKey(copy))!.target]);
    const rows = await tx
      .select({ viewId: nodeViews.viewId, nodeId: nodeViews.nodeId })
      .from(nodeViews)
      .where(and(inArray(nodeViews.viewId, elsewhere.map((copy) => copy.viewId)), inArray(nodeViews.nodeId, ends)));
    for (const row of rows) placed.add(`${row.viewId} ${row.nodeId}`);
  }
  const removed = elsewhere.filter((copy) => {
    const from = byKey.get(relationshipKey(copy))!;
    return !placed.has(`${copy.viewId} ${from.source}`) || !placed.has(`${copy.viewId} ${from.target}`);
  });
  const updates = copies.flatMap((copy) => {
    const from = byKey.get(relationshipKey(copy));
    if (!from || removed.includes(copy)) return [];
    const ends = elsewhere.includes(copy) ? redrawnEnds(copy, from) : undefined;
    if (!ends && copy.edgeType === from.edgeType && sameRelationshipData(copy.data, from.data)) return [];
    const data = withSharedData(copy.data, from.data);
    return [{ ...copy, ...ends, edgeType: from.edgeType, data: ends ? { ...data, sourceAnchor: ends.sourceAnchor, targetAnchor: ends.targetAnchor, route: undefined } : data }];
  });
  if (updates.length === 0 && removed.length === 0) return;
  const viewIds = Array.from(new Set([...updates, ...removed].map((copy) => copy.viewId)));
  const otherViews = await tx.select().from(views).where(inArray(views.id, viewIds));
  const labels = new Map<string, string>();
  const before = new Map<number, Awaited<ReturnType<typeof readViewSnapshot>>>();
  for (const other of otherViews) if (isTimelineView(other)) before.set(other.id, await readViewSnapshot(tx, other, [], labels));
  for (const update of updates) {
    const { source, target, sourceHandle, targetHandle, edgeType, data } = update;
    await tx.update(edges).set({ source, target, sourceHandle, targetHandle, edgeType, data }).where(eq(edges.id, update.id));
  }
  if (removed.length > 0) await tx.delete(edges).where(inArray(edges.id, removed.map((copy) => copy.id)));
  for (const other of otherViews) {
    const snapshot = before.get(other.id);
    if (snapshot) await recordViewChanges(tx, other, snapshot, await readViewSnapshot(tx, other, [], labels), labels);
  }
}

/** Where a copy that leads elsewhere now is drawn: an element it keeps keeps its place on it, also when it is the other end now. */
function redrawnEnds(
  copy: { source: string; target: string; sourceHandle: string | null; targetHandle: string | null; data: unknown },
  from: { source: string; target: string },
) {
  const drawn = (copy.data ?? {}) as Record<string, unknown>;
  const places = new Map([
    [copy.target, { handle: copy.targetHandle, anchor: drawn.targetAnchor }],
    [copy.source, { handle: copy.sourceHandle, anchor: drawn.sourceAnchor }],
  ]);
  const [source, target] = [places.get(from.source), places.get(from.target)];
  return {
    source: from.source,
    target: from.target,
    sourceHandle: source ? source.handle : copy.sourceHandle,
    targetHandle: target ? target.handle : copy.targetHandle,
    sourceAnchor: source?.anchor,
    targetAnchor: target?.anchor,
  };
}

export async function insertNodeIntoView(
  viewId: number,
  nodeId: string,
  position: { x: number; y: number },
): Promise<{ interfaces: SyncFlowNodeInput[]; relationships: FlowEdge[] }> {
  const [view] = await db.select().from(views).where(eq(views.id, viewId));
  if (!view) throw new NotFoundError("Diagram not found");

  const [project] = await db
    .select({
      id: projects.id,
      referencedMetamodels: projects.referencedMetamodels,
    })
    .from(projects)
    .where(eq(projects.id, view.projectId));
  if (!project) throw new NotFoundError("Project not found");

  const [node] = await db.select().from(nodes).where(eq(nodes.id, nodeId));
  if (!node) throw new NotFoundError("Element not found");
  const canReference =
    node.projectId === view.projectId ||
    (project.referencedMetamodels ?? []).includes(node.projectId);
  if (!canReference) {
    throw new ForeignElementError("Element does not belong to this project or a referenced metamodel");
  }

  const interfaceTypes = interfaceTypeIds(await metamodelTypesOf(view.projectId));
  return db.transaction(async (tx) => {
    const placed = await tx
      .insert(nodeViews)
      .values({ nodeId, viewId, position })
      .onConflictDoNothing()
      .returning({ nodeId: nodeViews.nodeId });
    // Already in the diagram: nothing happened, so nothing is recorded.
    if (placed.length === 0) return { interfaces: [], relationships: [] };
    const along = await interfacesToPlace(tx, view, nodeId, interfaceTypes);
    for (const chunk of chunks(along.interfaces)) {
      await tx.insert(nodeViews).values(chunk.map((each) => ({ nodeId: each.id, viewId, position })));
    }
    for (const chunk of chunks(along.relationships)) await tx.insert(edges).values(chunk.map((each) => ({ ...each, viewId })));
    if (isTimelineView(view)) {
      await recordPlacement(tx, view, node, { position, parentId: null }, [
        ...along.interfaces.map((each) => ({ op: "placement-add" as const, viewId, nodeId: each.id, placement: { position, parentId: null } })),
        ...along.relationships.map((each) => ({ op: "edge-add" as const, viewId, edge: each })),
      ]);
    }
    return { interfaces: along.interfaces.map((each) => ({ ...each, position })), relationships: along.relationships.map((each) => ({ ...each, viewId, createdAt: null })) };
  });
}

/**
 * The interfaces an element has in the project's other diagrams that this one
 * does not show, with copies of its relationships to them: placed along with
 * the element, folded into it, so that it is the same part here (#217).
 */
async function interfacesToPlace(tx: Transaction, view: { id: number; projectId: number; viewType: string }, partId: string, interfaceTypes: Set<string>) {
  const rows = await tx
    .select({ edge: edges, element: { id: nodes.id, type: nodes.type, data: nodes.data, projectId: nodes.projectId } })
    .from(edges)
    .innerJoin(views, eq(edges.viewId, views.id))
    .innerJoin(nodes, eq(edges.target, nodes.id))
    .where(and(eq(views.projectId, view.projectId), eq(views.viewType, view.viewType), inArray(edges.edgeType, ["composition", "aggregation"])))
    .orderBy(edges.viewId, edges.id);
  const here = new Set(
    (await tx.select({ nodeId: nodeViews.nodeId }).from(nodeViews).where(eq(nodeViews.viewId, view.id))).map((row) => row.nodeId),
  );
  const isInterface = ({ element }: (typeof rows)[number]) => interfaceTypes.has(String(recordOf(element.data).typeId ?? "")) && element.projectId === view.projectId;
  const interfaces: Array<{ id: string; type: string; data: Record<string, unknown> }> = [];
  const relationships: Array<ReturnType<typeof linkedCopy>> = [];
  const parts = [partId];
  for (let part = parts.shift(); part !== undefined; part = parts.shift()) {
    for (const row of rows) {
      if (row.edge.source !== part || here.has(row.element.id) || !isInterface(row)) continue;
      here.add(row.element.id);
      interfaces.push({ id: row.element.id, type: row.element.type, data: recordOf(row.element.data) });
      relationships.push(linkedCopy(row.edge));
      parts.push(row.element.id);
    }
  }
  return { interfaces, relationships };
}

const linkedCopy = (edge: FlowEdge) => {
  const copy = normalizeRelationship(copyOfRelationship(edge, `edge_${randomUUID()}`));
  return { ...copy, sourceHandle: copy.sourceHandle ?? null, targetHandle: copy.targetHandle ?? null };
};

/**
 * The relationships of the project's other diagrams between elements this
 * diagram shows that it does not show, each as a linked copy for it (#130).
 */
export async function hiddenRelationshipsOf(viewId: number, nodeId?: string) {
  const [view] = await db.select().from(views).where(eq(views.id, viewId));
  if (!view) return null;
  const placed = await db.select({ nodeId: nodeViews.nodeId }).from(nodeViews).where(eq(nodeViews.viewId, viewId));
  const own = await db.select({ id: edges.id, data: edges.data }).from(edges).where(eq(edges.viewId, viewId));
  // Relationships of other kinds of diagram (patterns, internal ones) are not this diagram's to show.
  const rows = await db
    .select({ edge: edges })
    .from(edges)
    .innerJoin(views, eq(edges.viewId, views.id))
    .where(and(eq(views.projectId, view.projectId), ne(edges.viewId, viewId), eq(views.viewType, view.viewType)));
  const byView = new Map<number, FlowEdge[]>();
  for (const { edge } of rows) byView.set(edge.viewId, [...(byView.get(edge.viewId) ?? []), edge]);
  const hidden = hiddenRelationships(
    { nodeIds: placed.map((row) => row.nodeId), edges: own },
    Array.from(byView.entries())
      .sort(([a], [b]) => a - b)
      .map(([id, viewEdges]) => ({ viewId: id, edges: viewEdges.sort((a, b) => a.id.localeCompare(b.id)) })),
    nodeId,
  );
  return hidden.map(({ key, viewIds, edge }) => {
    return { key, viewIds, copy: linkedCopy(edge) };
  });
}
