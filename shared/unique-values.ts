import { isPerEntry } from "./value-lists";
import { getTypeAncestors } from "./metamodel-inheritance";
import type { ValidationAttribute, ValidationIssue } from "./model-validation";

/** A type as the uniqueness check reads it: its attributes, some marked unique (#190). */
export interface UniqueCheckType {
  id: string;
  label?: string;
  attributes?: Array<ValidationAttribute & { unique?: boolean }>;
}

/** An element of the model: its type and attributes. */
export interface UniqueCheckElement {
  id: string;
  name: string;
  typeId?: string;
  attributes: ValidationAttribute[];
}

/** The kinds of attribute whose value can be required to be unique. */
export const UNIQUE_ATTRIBUTE_TYPES = ["string", "number", "date", "list"] as const;

export const canBeUnique = (type: string | undefined) => (UNIQUE_ATTRIBUTE_TYPES as readonly string[]).includes(type ?? "string");

const key = (value: unknown, type: string | undefined) => {
  const raw = value == null ? "" : String(value).trim();
  if (raw === "") return null;
  // 27 and 27.0 are the same number; texts compare without case.
  if (type === "number" && Number.isFinite(Number(raw))) return String(Number(raw));
  return raw.toLowerCase();
};

/**
 * Values that a type's attribute marked *unique within type* has more than
 * once among the model's elements of that type and of the types that
 * specialize it, in all diagrams (#190). Empty values are not compared.
 * One issue per element shown (`shownIds`), naming the others.
 */
export function duplicateValueIssues(
  types: UniqueCheckType[],
  parentMap: Map<string, Set<string>>,
  elements: UniqueCheckElement[],
  shownIds: Iterable<string>,
): ValidationIssue[] {
  const shown = new Set(shownIds);
  const issues: ValidationIssue[] = [];
  const seen = new Set<string>();
  for (const type of types) {
    for (const definition of type.attributes ?? []) {
      if (definition.unique !== true || isPerEntry(definition) || !definition.id || !canBeUnique(definition.type)) continue;
      const name = (definition.name ?? "").trim();
      const byValue = new Map<string, Array<{ element: UniqueCheckElement; value: string }>>();
      for (const element of elements) {
        if (!element.typeId || !getTypeAncestors(element.typeId, parentMap).has(type.id)) continue;
        const attribute =
          element.attributes.find((candidate) => candidate.inheritedFrom?.attrId === definition.id || candidate.id === definition.id) ??
          element.attributes.find((candidate) => (candidate.name ?? "").trim().toLowerCase() === name.toLowerCase());
        if (!attribute) continue;
        const k = key(attribute.value, definition.type);
        if (k === null) continue;
        const group = byValue.get(k) ?? [];
        group.push({ element, value: String(attribute.value).trim() });
        byValue.set(k, group);
      }
      for (const group of Array.from(byValue.values())) {
        if (group.length < 2) continue;
        for (const { element, value } of group) {
          if (!shown.has(element.id)) continue;
          const others = group.filter((other) => other.element !== element);
          const marker = `${element.id}\u0000${type.id}\u0000${definition.id}`;
          if (seen.has(marker)) continue;
          seen.add(marker);
          const listed = others.slice(0, 3).map((other) => other.element.name.trim() || "an unnamed element");
          const more = others.length > 3 ? ` and ${others.length - 3} more` : "";
          issues.push({
            type: "node",
            id: element.id,
            message: `"${name}" ${value} is not unique among ${type.label ?? "this type"} elements: ${listed.join(", ")}${more} ${others.length === 1 ? "has" : "have"} it too.`,
            relatedNodeIds: others.map((other) => other.element.id),
          });
        }
      }
    }
  }
  return issues;
}
