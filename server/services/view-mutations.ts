import { eq, inArray } from "drizzle-orm";
import { nodes, nodeViews, projects, views, type InsertView, type View } from "@shared/schema";
import { db } from "../db";
import { deleteUnplacedNodes } from "./flow-mutations";
import { keepModelRulesOf } from "./model-rule-store";
import { isTimelineView, readViewSnapshot, recordViewCreated, recordViewDeleted } from "./timeline";

/*
 * Creating and deleting diagrams. Both are steps of the modeling timeline,
 * written in the same transaction as the change itself.
 */

export async function createView(insertView: InsertView): Promise<View> {
  return db.transaction(async (tx) => {
    const [view] = await tx.insert(views).values(insertView).returning();
    await recordViewCreated(tx, view);
    await tx.update(projects).set({ updatedAt: new Date() }).where(eq(projects.id, view.projectId));
    return view;
  });
}

/**
 * Deletes a diagram and the elements that were placed nowhere else. The
 * timeline keeps what went with it, so restoring an earlier step brings the
 * diagram back. A model's rules that were written in it stay with the model.
 */
export async function deleteView(id: number): Promise<void> {
  await db.transaction(async (tx) => {
    const [stored] = await tx.select().from(views).where(eq(views.id, id));
    if (!stored) return;
    // Rules that moved to another diagram do not come back with this one.
    const view = (await keepModelRulesOf(tx, stored.projectId, [id])) ? { ...stored, modelRules: [] } : stored;
    const contents = isTimelineView(view) ? await readViewSnapshot(tx, view, [], new Map()) : null;
    const placed = await tx.select({ nodeId: nodeViews.nodeId }).from(nodeViews).where(eq(nodeViews.viewId, id));
    const placedIds = placed.map((row) => row.nodeId);
    // Placements and relationships of the view cascade in the database.
    await tx.delete(views).where(eq(views.id, id));
    await deleteUnplacedNodes(tx, placedIds);
    if (contents) {
      const kept = placedIds.length ? await tx.select({ id: nodes.id }).from(nodes).where(inArray(nodes.id, placedIds)) : [];
      const left = new Set(kept.map((row) => row.id));
      await recordViewDeleted(tx, view, contents, placedIds.filter((nodeId) => !left.has(nodeId)));
    }
    await tx.update(projects).set({ updatedAt: new Date() }).where(eq(projects.id, view.projectId));
  });
}
