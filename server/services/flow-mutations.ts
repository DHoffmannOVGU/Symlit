import { createHash, randomUUID } from "node:crypto";
import { withoutCalculatedValues } from "@shared/related-formula";
import { normalizeRelationship } from "@shared/relationships";
import { copyOfRelationship, hiddenRelationships, relationshipKey, sameRelationshipData, withSharedData } from "@shared/relationship-copies";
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
import { changedTypeAttributes, followTypeAttributeChanges, type TypeAttributeChange } from "@shared/type-attributes";
import { isMagicNodeType } from "@shared/metamodel-setup";
import { canonical } from "./timeline-engine";
import { chunks } from "./chunks";
import { linkedProjectIds, rehomeElements } from "./link-group";
import { setNodesData } from "./node-data";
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
 * The flows of several diagrams, by view id, in two queries however many
 * diagrams there are (a whole project for export and Validate). Each flow is
 * checked as `getFlow` checks it; a view without content gets an empty flow.
 */
export async function getFlows(viewIds: number[], reader: Reader = db): Promise<Map<number, Flow>> {
  const byView = new Map<number, Flow>(viewIds.map((id) => [id, { nodes: [], edges: [] }]));
  if (viewIds.length === 0) return byView;

  const nodeRows = await reader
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
    .where(inArray(nodeViews.viewId, viewIds));
  for (const { viewId, ...node } of nodeRows) byView.get(viewId)!.nodes.push(node as FlowNodeWithPosition);

  const edgeRows = await reader.select().from(edges).where(inArray(edges.viewId, viewIds));
  for (const edge of edgeRows) byView.get(edge.viewId)!.edges.push(edge);

  for (const flow of Array.from(byView.values())) {
    const result = flowResponseSchema.safeParse(flow);
    if (!result.success) throw result.error;
  }
  return byView;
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
      canonical(withoutCalculatedValues(edge.data) ?? null),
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
 * ids are considered, so unrelated rows are never touched. One that only a
 * linked project shows from now on belongs to that project.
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
  await rehomeElements(tx, ids);
  return deleted.length;
}

const labelOf = (data: unknown) => {
  const label = data && typeof data === "object" && !Array.isArray(data) ? (data as { label?: unknown }).label : undefined;
  return typeof label === "string" ? label.trim() : "";
};

/**
 * The relationships of a metamodel diagram whose name a save changes: their
 * id and new name. A relationship that is new or removed is not renamed.
 */
export function renamedRelationships(
  stored: Array<{ id: string; data?: unknown }>,
  saved: Array<{ id: string; data?: unknown }>,
): Map<string, string> {
  const before = new Map(stored.map((edge) => [edge.id, labelOf(edge.data)]));
  const renamed = new Map<string, string>();
  for (const edge of saved) {
    const previous = before.get(edge.id);
    if (previous !== undefined && previous !== labelOf(edge.data)) renamed.set(edge.id, labelOf(edge.data));
  }
  return renamed;
}

/**
 * Gives the model relationships that record a renamed metamodel relationship
 * (`data.relationId`) its new name, in the projects of the metamodel's owner.
 * Returns how many changed.
 */
async function relabelModelRelationships(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  renamed: Map<string, string>,
  userId: number,
): Promise<number> {
  let relabeled = 0;
  for (const [relationId, label] of Array.from(renamed)) {
    const rows = await tx
      .select({ id: edges.id, data: edges.data })
      .from(edges)
      .innerJoin(views, eq(edges.viewId, views.id))
      .innerJoin(projects, eq(views.projectId, projects.id))
      .where(and(eq(projects.userId, userId), sql`${edges.data}->>'relationId' = ${relationId}`));
    for (const row of rows) {
      if (labelOf(row.data) === label) continue;
      const { label: _previous, ...rest } = (row.data ?? {}) as Record<string, unknown>;
      await tx
        .update(edges)
        .set({ data: label ? { ...rest, label } : rest })
        .where(eq(edges.id, row.id));
      relabeled += 1;
    }
  }
  return relabeled;
}

/** Elements in models that took over a type's changed formula, unit or range, by project. */
export type FollowedTypeChanges = Map<number, string[]>;

/**
 * Gives the elements made from a type the formulas, units (#280) and ranges
 * (#308) a metamodel save changed on it, where they still have the type's
 * previous one; an element whose formula or range differs was changed on purpose and keeps its own.
 * A subtype that took over the change passes it on in turn, to its own
 * subtypes and to the elements made from it. Only projects of the metamodel's
 * owner are looked through. Only model elements are
 * reported: the subtypes are types, not elements in models.
 */
async function followTypeChanges(
  tx: Transaction,
  changes: TypeAttributeChange[],
  userId: number,
): Promise<FollowedTypeChanges> {
  // Each element's attributes as changed so far: a later round reads these, not the stored ones.
  const changed = new Map<string, { projectId: number; type: string; data: Record<string, unknown> }>();
  let pending = changes;
  while (pending.length > 0) {
    const passedOn: TypeAttributeChange[] = [];
    for (const attrId of Array.from(new Set(pending.map((change) => change.attrId)))) {
      const rows = await tx
        .select({ id: nodes.id, projectId: nodes.projectId, type: nodes.type, data: nodes.data })
        .from(nodes)
        .innerJoin(projects, eq(nodes.projectId, projects.id))
        .where(and(eq(projects.userId, userId), sql`${nodes.data}->'attributes' @> ${JSON.stringify([{ inheritedFrom: { attrId } }])}::jsonb`));
      for (const row of rows) {
        const data = changed.get(row.id)?.data ?? ((row.data ?? {}) as Record<string, unknown>);
        const attributes = followTypeAttributeChanges(data.attributes, pending);
        if (!attributes) continue;
        const next = { ...data, attributes };
        changed.set(row.id, { projectId: row.projectId, type: row.type, data: next });
        // A subtype passes the change on. Each round only changes formulas
        // and ranges that still are the change's previous ones, so this ends.
        if (isMagicNodeType(row.type)) passedOn.push(...changedTypeAttributes(row.projectId, row.id, data, next));
      }
    }
    pending = passedOn;
  }
  const followed: FollowedTypeChanges = new Map();
  const updates: Array<{ id: string; data: unknown }> = [];
  for (const [id, { projectId, type, data }] of Array.from(changed)) {
    updates.push({ id, data });
    if (isMagicNodeType(type)) continue;
    const ids = followed.get(projectId) ?? [];
    ids.push(id);
    followed.set(projectId, ids);
  }
  await setNodesData(tx, updates);
  return followed;
}

export async function syncFlow(
  viewId: number,
  newNodes: SyncFlowNodeInput[],
  newEdges: FlowEdgeInput[],
  options: { baseRevision?: string } = {},
): Promise<{ revision: string | null; relabeled: number; followed: FollowedTypeChanges }> {
  validateFlowRecords(newNodes, newEdges);

  const [view] = await db.select().from(views).where(eq(views.id, viewId));
  if (!view) throw new NotFoundError("View not found");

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

  // Elements it can show without owning them: its metamodels' types and the elements of linked projects.
  const allowedExternalProjectIds = new Set([
    ...(project.referencedMetamodels ?? []),
    ...(await linkedProjectIds(db, project.id)),
  ]);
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
    const [locked] = await tx.select({ projectId: views.projectId }).from(views).where(eq(views.id, viewId)).for("no key update");
    if (!locked) throw new NotFoundError("View not found");
    // Moved to another project since it was read above: its elements belong there now.
    if (locked.projectId !== view.projectId) throw new FlowConflictError();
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
      (await tx.select({ id: edges.id, edgeType: edges.edgeType, data: edges.data }).from(edges).where(eq(edges.viewId, viewId)))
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

      // Elements of a referenced metamodel or a linked project are only placed here, never written.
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
      const edgesWithView = newEdges.map((edge) => ({ ...normalizeRelationship(edge), viewId }));
      for (const chunk of chunks(edgesWithView)) await tx.insert(edges).values(chunk);
      // A relationship this diagram changed is changed in the other diagrams that show it (#130).
      const changed = edgesWithView.filter((edge) => {
        const stored = storedEdges.get(edge.id);
        if (!stored) return relationshipKey(edge) !== edge.id;
        return stored.edgeType !== edge.edgeType || !sameRelationshipData(stored.data, edge.data);
      });
      if (changed.length > 0) await updateLinkedCopies(tx, view, changed);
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
 * the project and of those linked to it) the changed values, keeping how each copy is drawn. Each
 * diagram changed this way is a step of the modeling timeline.
 */
async function updateLinkedCopies(
  tx: Transaction,
  view: { id: number; projectId: number },
  changed: Array<{ id: string; edgeType: string; data: Record<string, unknown> }>,
) {
  const byKey = new Map(changed.map((edge) => [relationshipKey(edge), edge]));
  const keys = Array.from(byKey.keys());
  const projectIds = [view.projectId, ...(await linkedProjectIds(tx, view.projectId))];
  const copies = await tx
    .select({ id: edges.id, viewId: edges.viewId, edgeType: edges.edgeType, data: edges.data })
    .from(edges)
    .innerJoin(views, eq(edges.viewId, views.id))
    .where(
      and(
        inArray(views.projectId, projectIds),
        ne(edges.viewId, view.id),
        or(inArray(edges.id, keys), inArray(sql<string>`${edges.data}->>'copyOf'`, keys)),
      ),
    );
  const updates = copies.flatMap((copy) => {
    const from = byKey.get(relationshipKey(copy));
    if (!from) return [];
    if (copy.edgeType === from.edgeType && sameRelationshipData(copy.data, from.data)) return [];
    return [{ ...copy, edgeType: from.edgeType, data: withSharedData(copy.data, from.data) }];
  });
  if (updates.length === 0) return;
  const viewIds = Array.from(new Set(updates.map((update) => update.viewId)));
  const otherViews = await tx.select().from(views).where(inArray(views.id, viewIds));
  const labels = new Map<string, string>();
  const before = new Map<number, Awaited<ReturnType<typeof readViewSnapshot>>>();
  for (const other of otherViews) if (isTimelineView(other)) before.set(other.id, await readViewSnapshot(tx, other, [], labels));
  for (const update of updates) {
    await tx.update(edges).set({ edgeType: update.edgeType, data: update.data }).where(eq(edges.id, update.id));
  }
  for (const other of otherViews) {
    const snapshot = before.get(other.id);
    if (snapshot) await recordViewChanges(tx, other, snapshot, await readViewSnapshot(tx, other, [], labels), labels);
  }
}

export async function insertNodeIntoView(
  viewId: number,
  nodeId: string,
  position: { x: number; y: number },
): Promise<void> {
  const [view] = await db.select().from(views).where(eq(views.id, viewId));
  if (!view) throw new NotFoundError("View not found");

  const [project] = await db
    .select({
      id: projects.id,
      referencedMetamodels: projects.referencedMetamodels,
    })
    .from(projects)
    .where(eq(projects.id, view.projectId));
  if (!project) throw new NotFoundError("Project not found");

  const [node] = await db.select().from(nodes).where(eq(nodes.id, nodeId));
  if (!node) throw new NotFoundError("Node not found");
  const canReference =
    node.projectId === view.projectId ||
    (project.referencedMetamodels ?? []).includes(node.projectId) ||
    (await linkedProjectIds(db, project.id)).includes(node.projectId);
  if (!canReference) {
    throw new ForeignElementError("Node does not belong to this project, a referenced metamodel or a linked project");
  }

  await db.transaction(async (tx) => {
    const placed = await tx
      .insert(nodeViews)
      .values({ nodeId, viewId, position })
      .onConflictDoNothing()
      .returning({ nodeId: nodeViews.nodeId });
    // Already in the diagram: nothing happened, so nothing is recorded.
    if (placed.length > 0 && isTimelineView(view)) {
      await recordPlacement(tx, view, node, { position, parentId: null });
    }
  });
}

/**
 * The relationships of the project's other diagrams, and of those of linked
 * projects, between elements this diagram shows that it does not show, each as a linked copy for it (#130).
 */
export async function hiddenRelationshipsOf(viewId: number, nodeId?: string) {
  const [view] = await db.select().from(views).where(eq(views.id, viewId));
  if (!view) return null;
  const placed = await db.select({ nodeId: nodeViews.nodeId }).from(nodeViews).where(eq(nodeViews.viewId, viewId));
  const own = await db.select({ id: edges.id, data: edges.data }).from(edges).where(eq(edges.viewId, viewId));
  const projectIds = [view.projectId, ...(await linkedProjectIds(db, view.projectId))];
  // Relationships of other kinds of diagram (patterns, internal ones) are not this diagram's to show.
  const rows = await db
    .select({ edge: edges })
    .from(edges)
    .innerJoin(views, eq(edges.viewId, views.id))
    .where(and(inArray(views.projectId, projectIds), ne(edges.viewId, viewId), eq(views.viewType, view.viewType)));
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
    const copy = normalizeRelationship(copyOfRelationship(edge, `edge_${randomUUID()}`));
    return { key, viewIds, copy };
  });
}
