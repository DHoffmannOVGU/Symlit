import type { TypeUsage } from "@shared/routes";

/** How many models are named; the rest are counted. */
const NAMED = 3;

/**
 * What deleting these elements of a metamodel's diagram leaves behind in
 * models (#491): the elements of types that are on no other diagram. Null
 * when there are none.
 */
export function deletedTypeConsequence(nodeIds: readonly string[], usage: readonly TypeUsage[]): string | null {
  const deleted = new Set(nodeIds);
  const models = new Map<number, { name: string; elements: number }>();
  for (const { nodeId, diagrams, projectId, projectName, elements } of usage) {
    if (!deleted.has(nodeId) || diagrams > 1) continue;
    const model = models.get(projectId) ?? { name: projectName, elements: 0 };
    model.elements += elements;
    models.set(projectId, model);
  }
  const found = Array.from(models.values()).sort((a, b) => b.elements - a.elements);
  if (found.length === 0) return null;
  const total = found.reduce((sum, { elements }) => sum + elements, 0);
  const named = found.slice(0, NAMED).map(({ name, elements }) => (found.length > 1 ? `${name} (${elements})` : name));
  const rest = found.length - named.length;
  const where = [...named, ...(rest > 0 ? [`${rest} more`] : [])].join(", ");
  return `Used by ${total} ${total === 1 ? "element" : "elements"} in ${found.length === 1 ? "the model" : `${found.length} models:`} ${where}. ${total === 1 ? "It stays, but has" : "They stay, but have"} no type any more.`;
}
