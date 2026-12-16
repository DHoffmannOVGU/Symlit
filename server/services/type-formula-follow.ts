import { RelatedCalculator, isCalculatedAttribute } from "@shared/related-formula";
import { nodes } from "@shared/schema";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { storage } from "../storage";
import type { FollowedTypeChanges } from "./flow-mutations";
import { projectRuleGraph } from "./model-validation";

/**
 * After elements took over a type's changed formula or unit (#280): brings
 * the stored calculated values of their projects up to date, since the table,
 * rules and exports read them. All calculated values of such a project are
 * refreshed, because other elements' Related Formulas read the changed ones.
 * Returns how many elements took over the type's change.
 */
export async function refreshFollowedProjects(followed: FollowedTypeChanges): Promise<number> {
  let count = 0;
  for (const [projectId, elementIds] of Array.from(followed)) {
    count += elementIds.length;
    const project = await storage.getProject(projectId);
    if (!project) continue;
    const calculator = new RelatedCalculator(await projectRuleGraph(project));
    const rows = await db.select({ id: nodes.id, data: nodes.data }).from(nodes).where(eq(nodes.projectId, projectId));
    for (const row of rows) {
      const data = (row.data ?? {}) as { attributes?: unknown };
      if (!Array.isArray(data.attributes)) continue;
      const attributes = data.attributes as Array<{ id?: unknown; type?: string; value?: unknown }>;
      if (!attributes.some((attribute) => attribute && isCalculatedAttribute(attribute))) continue;
      let values: Map<string, string>;
      try {
        values = calculator.calculatedValues(row.id);
      } catch {
        continue;
      }
      let changed = false;
      const next = attributes.map((attribute) => {
        if (!attribute || !isCalculatedAttribute(attribute) || typeof attribute.id !== "string") return attribute;
        const value = values.get(attribute.id) ?? "";
        if (value === String(attribute.value ?? "")) return attribute;
        changed = true;
        return { ...attribute, value };
      });
      if (changed) await db.update(nodes).set({ data: { ...data, attributes: next } }).where(eq(nodes.id, row.id));
    }
  }
  return count;
}
