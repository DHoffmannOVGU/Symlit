import { ATTRIBUTE_KIND_LABELS } from "./attribute-kinds";
import { getTypeAncestors } from "./metamodel-inheritance";
import type { ValidationIssue, ValidationTypeNode } from "./model-validation";

const labelOf = (kind: string | undefined) =>
  ATTRIBUTE_KIND_LABELS[(kind ?? "string") as keyof typeof ATTRIBUTE_KIND_LABELS] ?? kind ?? "Text";
const isCalculated = (kind: string | undefined) => kind === "derived" || kind === "related" || kind === "stock";

/**
 * Types that have an entered attribute where a supertype calculates one of
 * the same name (#255). An entered "N removal" on Treatment plant hides the
 * one Regulated discharger calculates, and that type's rules then read
 * whatever was typed. A subtype that calculates a value its supertype leaves
 * to be entered, or calculates it another way, is meant to.
 */
export function redefinedAttributeIssues(
  types: ValidationTypeNode[],
  parentMap: Map<string, Set<string>>,
  shownIds: Iterable<string>,
): ValidationIssue[] {
  const shown = new Set(shownIds);
  const typeById = new Map(types.map((type) => [type.id, type]));
  const issues: ValidationIssue[] = [];
  for (const type of Array.from(typeById.values())) {
    if (!shown.has(type.id)) continue;
    const ancestors = Array.from(getTypeAncestors(type.id, parentMap)).filter((id) => id !== type.id);
    for (const attribute of type.attributes ?? []) {
      const name = attribute.name?.trim().toLowerCase();
      if (!name) continue;
      for (const ancestorId of ancestors) {
        const ancestor = typeById.get(ancestorId);
        const inherited = ancestor?.attributes?.find((candidate) => candidate.name?.trim().toLowerCase() === name);
        if (!ancestor || !inherited) continue;
        if (isCalculated(inherited.type) && !isCalculated(attribute.type)) {
          issues.push({
            type: "node",
            id: type.id,
            message: `"${attribute.name!.trim()}" of ${type.label} (${labelOf(attribute.type)}) takes the place of the one ${ancestor.label} calculates (${labelOf(inherited.type)}): its elements hold what is entered there, and the rules for ${ancestor.label} read that. Give it another name if it means something else.`,
          });
        }
        break;
      }
    }
  }
  return issues;
}
