import { RelatedCalculator, isCalculatedAttribute } from "@shared/related-formula";
import { withCalculated } from "@shared/value-lists";
import { nodes } from "@shared/schema";
import { linkedProjectIds } from "./link-group";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { storage } from "../storage";
import type { FollowedTypeChanges } from "./flow-mutations";
import { projectRuleGraph } from "./model-validation";
import { setNodesData } from "./node-data";

/**
 * After elements took over a type's changed formula or unit (#280): brings
 * the stored calculated values of their projects up to date, since the table,
 * rules and exports read them. All calculated values of such a project are
 * refreshed, because other elements' Related Formulas read the changed ones.
 * Returns how many elements took over the type's change.
 */
export async function refreshFollowedProjects(followed: FollowedTypeChanges): Promise<number> {
  let count = 0;
  const affected = new Set<number>();
  for (const [projectId, elementIds] of Array.from(followed)) {
    count += elementIds.length;
    affected.add(projectId);
    // Elements of linked projects can calculate with the changed ones.
    for (const id of await linkedProjectIds(db, projectId)) affected.add(id);
  }
  for (const projectId of Array.from(affected)) {
    try {
      await refreshCalculatedValues(projectId);
    } catch (err) {
      // The type's change is saved already. A project whose values cannot be
      // worked out (a damaged diagram, say) keeps its stored ones, as when a
      // single element's cannot, and the other projects are still refreshed.
      console.error(`Calculated values of project ${projectId} were not refreshed:`, err instanceof Error ? err.message : err);
    }
  }
  return count;
}

/** Writes the calculated values of a project's elements where they differ from the stored ones. */
async function refreshCalculatedValues(projectId: number) {
  const project = await storage.getProject(projectId);
  if (!project) return;
  const calculator = new RelatedCalculator(await projectRuleGraph(project));
  const rows = await db.select({ id: nodes.id, data: nodes.data }).from(nodes).where(eq(nodes.projectId, projectId));
  const updates: Array<{ id: string; data: unknown }> = [];
  for (const row of rows) {
    const data = (row.data ?? {}) as { attributes?: unknown };
    if (!Array.isArray(data.attributes)) continue;
    const attributes = data.attributes as Array<{ id?: unknown; type?: string; value?: unknown; values?: unknown; per?: unknown }>;
    if (!attributes.some((attribute) => attribute && isCalculatedAttribute(attribute))) continue;
    let values: Map<string, string>;
    try {
      values = calculator.calculatedValues(row.id);
    } catch {
      continue;
    }
    const next = attributes.map((attribute) =>
      attribute && isCalculatedAttribute(attribute) && typeof attribute.id === "string" ? withCalculated(attribute as typeof attribute & { id: string }, values) : attribute,
    );
    if (next.some((attribute, index) => attribute !== attributes[index])) updates.push({ id: row.id, data: { ...data, attributes: next } });
  }
  await setNodesData(db, updates);
}
