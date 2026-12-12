import { getTypeAncestors } from "./metamodel-inheritance";

/** An attribute as stored on a type or an element. */
export type StoredAttribute = Record<string, unknown> & { id?: unknown; name?: unknown; inheritedFrom?: unknown };

const nameKey = (attribute: StoredAttribute) => (typeof attribute.name === "string" ? attribute.name.trim().toLowerCase() : "");

/**
 * Copies of the attributes an element's type (and the types it specializes,
 * nearest first) defines that the element does not have, matched by id, by
 * the type attribute it was copied from, or by name (ignoring case), as the
 * element panel's "Add" offers them. Each copy keeps the type attribute's id
 * and value and records where it came from (`inheritedFrom`), as an element
 * made in the editor gets them. An element imported without them would
 * otherwise be left out of every formula and rule that reads them (#52).
 */
export function missingTypeAttributeCopies(
  own: unknown,
  typeId: string,
  attributesByType: Map<string, unknown>,
  parentMap: Map<string, Set<string>>,
): StoredAttribute[] {
  const attributes = Array.isArray(own)
    ? own.filter((attribute): attribute is StoredAttribute => !!attribute && typeof attribute === "object")
    : [];
  const ids = new Set<unknown>(
    attributes.flatMap((attribute) => [attribute.id, (attribute.inheritedFrom as { attrId?: unknown } | null | undefined)?.attrId]),
  );
  const names = new Set(attributes.map(nameKey).filter(Boolean));
  const copies: StoredAttribute[] = [];
  for (const ancestor of Array.from(getTypeAncestors(typeId, parentMap))) {
    const defined = attributesByType.get(ancestor);
    if (!Array.isArray(defined)) continue;
    for (const attribute of defined as StoredAttribute[]) {
      if (!attribute || typeof attribute !== "object" || typeof attribute.id !== "string") continue;
      const key = nameKey(attribute);
      if (!key || ids.has(attribute.id) || names.has(key)) continue;
      ids.add(attribute.id);
      names.add(key);
      copies.push({
        ...attribute,
        value: typeof attribute.value === "string" ? attribute.value : attribute.value == null ? "" : String(attribute.value),
        inheritedFrom: { nodeId: ancestor, attrId: attribute.id },
      });
    }
  }
  return copies;
}
