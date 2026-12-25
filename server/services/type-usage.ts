import { and, countDistinct, eq, sql } from "drizzle-orm";
import type { TypeUsage } from "@shared/routes";
import { nodes, nodeViews, projects } from "@shared/schema";
import { db } from "../db";

/**
 * How many elements of which of this user's models are of each type of a
 * metamodel, as saved: what deleting the type would leave without one
 * (#491). `diagrams`: how many diagrams show the type; taken off one of
 * several, it stays.
 */
export async function typeUsage(metamodelId: number, userId: number): Promise<TypeUsage[]> {
  const typeId = sql<string>`${nodes.data} ->> 'typeId'`;
  const prefix = `mm:${metamodelId}:`;
  const [used, shown] = await Promise.all([
    db
      .select({ typeId, projectId: projects.id, projectName: projects.name, elements: countDistinct(nodes.id) })
      .from(nodes)
      .innerJoin(projects, eq(nodes.projectId, projects.id))
      .where(and(eq(projects.userId, userId), eq(projects.projectType, "instance"), sql`starts_with(${typeId}, ${prefix})`))
      .groupBy(typeId, projects.id, projects.name),
    db
      .select({ id: nodes.id, diagrams: countDistinct(nodeViews.viewId) })
      .from(nodes)
      .innerJoin(nodeViews, eq(nodeViews.nodeId, nodes.id))
      .where(eq(nodes.projectId, metamodelId))
      .groupBy(nodes.id),
  ]);
  const diagramsOf = new Map(shown.map(({ id, diagrams }) => [id, Number(diagrams)]));
  return used
    .map(({ typeId: stored, projectId, projectName, elements }) => {
      const nodeId = stored.slice(prefix.length);
      return { nodeId, diagrams: diagramsOf.get(nodeId) ?? 0, projectId, projectName, elements: Number(elements) };
    })
    .sort((a, b) => b.elements - a.elements || a.projectName.localeCompare(b.projectName));
}
