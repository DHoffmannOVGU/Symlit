import { and, eq, inArray, isNotNull, ne, notExists, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { nodes, nodeViews, projects, views } from "@shared/schema";
import type { db } from "../db";
import { chunks } from "./chunks";

/*
 * Linked projects (docs/decisions/linked-projects.md): parts of one model in
 * projects of their own. An element belongs to one of them, its home, and the
 * others can show it. What reads or changes that inside a transaction is here;
 * linked-projects.ts holds what a user does with linked projects.
 */

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Reader = Pick<Transaction, "select">;

/** The projects linked to this one, without itself, oldest first. Only projects of the same owner are linked. */
export async function linkedProjectIds(reader: Reader, projectId: number): Promise<number[]> {
  const self = alias(projects, "self");
  const rows = await reader
    .select({ id: projects.id })
    .from(projects)
    .innerJoin(self, and(eq(self.linkGroup, projects.linkGroup), eq(self.userId, projects.userId)))
    .where(and(eq(self.id, projectId), ne(projects.id, projectId)))
    .orderBy(projects.id);
  return rows.map((row) => row.id);
}

/**
 * Gives elements that no diagram of their home shows any more a new home: a
 * linked project that does show them, `preferred` first, then the oldest.
 * Otherwise they could be edited nowhere. Elements shown nowhere, or only by
 * projects that are not linked, are left alone. Returns the elements that
 * moved, with their data.
 */
export async function rehomeElements(
  tx: Transaction,
  candidateIds: Iterable<string>,
  options: { preferred?: number; leaving?: number } = {},
): Promise<Array<{ id: string; projectId: number; data: unknown }>> {
  const home = alias(projects, "home");
  const ownViews = alias(views, "own_views");
  const ownPlacements = alias(nodeViews, "own_placements");
  const moved: Array<{ id: string; projectId: number; data: unknown }> = [];
  for (const ids of chunks(Array.from(new Set(candidateIds)))) {
    const rows = await tx
      .selectDistinct({ id: nodes.id, showing: views.projectId })
      .from(nodes)
      .innerJoin(home, eq(home.id, nodes.projectId))
      .innerJoin(nodeViews, eq(nodeViews.nodeId, nodes.id))
      .innerJoin(views, eq(views.id, nodeViews.viewId))
      .innerJoin(projects, and(eq(projects.id, views.projectId), eq(projects.linkGroup, home.linkGroup), eq(projects.userId, home.userId)))
      .where(
        and(
          inArray(nodes.id, ids),
          isNotNull(home.linkGroup),
          ne(projects.id, home.id),
          // A project about to be deleted keeps nothing, whether it shows the element or not.
          options.leaving !== undefined
            ? eq(home.id, options.leaving)
            : notExists(
                tx
                  .select({ one: sql`1` })
                  .from(ownPlacements)
                  .innerJoin(ownViews, eq(ownViews.id, ownPlacements.viewId))
                  .where(and(eq(ownPlacements.nodeId, nodes.id), eq(ownViews.projectId, home.id))),
              ),
        ),
      );
    const homes = new Map<string, number>();
    for (const { id, showing } of rows) {
      const known = homes.get(id);
      if (known === undefined || showing === options.preferred || (known !== options.preferred && showing < known)) homes.set(id, showing);
    }
    const byHome = new Map<number, string[]>();
    for (const [id, projectId] of Array.from(homes)) byHome.set(projectId, [...(byHome.get(projectId) ?? []), id]);
    for (const [projectId, elementIds] of Array.from(byHome)) {
      moved.push(
        ...(await tx
          .update(nodes)
          .set({ projectId })
          .where(inArray(nodes.id, elementIds))
          .returning({ id: nodes.id, projectId: nodes.projectId, data: nodes.data })),
      );
    }
  }
  return moved;
}
