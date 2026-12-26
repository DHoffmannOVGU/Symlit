import { and, eq, sql } from "drizzle-orm";
import { isMagicNodeType } from "@shared/metamodel-setup";
import { edges, nodes, projects, views } from "@shared/schema";
import type { TimelineOp } from "@shared/timeline";
import { changedTypeAttributes, followTypeAttributeChanges, type TypeAttributeChange } from "@shared/type-attributes";
import { db } from "../db";
import { setNodesData } from "./node-data";

/*
 * What a change to a metamodel does to the models made from it: a renamed
 * relationship renames theirs, and a type's changed formula, unit or range
 * reaches its elements (#280, #308). A save of a metamodel diagram and a
 * restore on a metamodel's timeline both go through here.
 */

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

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
export async function relabelModelRelationships(
  tx: Transaction,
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
export async function followTypeChanges(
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

/** Carries what a restore changed in a metamodel (`ops`, as applied) to the models made from it, as saving it would. */
export async function carryRestoreToModels(
  tx: Transaction,
  metamodel: { id: number; userId: number },
  ops: TimelineOp[],
): Promise<{ relabeled: number; followed: FollowedTypeChanges }> {
  const relationships = ops.flatMap((op) => (op.op === "edge-update" ? [op] : []));
  const renamed = renamedRelationships(relationships.map((op) => op.before), relationships.map((op) => op.after));
  const typeChanges = ops.flatMap((op) =>
    op.op === "node-update" ? changedTypeAttributes(metamodel.id, op.id, op.before.data, op.after.data) : [],
  );
  return {
    relabeled: renamed.size > 0 ? await relabelModelRelationships(tx, renamed, metamodel.userId) : 0,
    followed: typeChanges.length > 0 ? await followTypeChanges(tx, typeChanges, metamodel.userId) : new Map(),
  };
}
