import { isCalculatedKind } from "@shared/attribute-kinds";
import type { NodeAttribute } from "../types";

const nameKey = (attribute: Pick<NodeAttribute, "name">) => attribute.name?.trim().toLowerCase() ?? "";

/**
 * The attributes made by hand on other relationships (or elements) of the
 * diagram that this one does not have, the most frequent first, so that the
 * same value on several lines is not set up from nothing each time (#567).
 * Those from a metamodel come with it; formulas read what is around them, and
 * a table is its content, so these are not offered.
 */
export function attributeSuggestions(own: NodeAttribute[], others: Array<NodeAttribute[] | undefined>, limit = 5): NodeAttribute[] {
  const taken = new Set(own.map(nameKey));
  const found = new Map<string, { count: number; attribute: NodeAttribute }>();
  for (const attribute of others.flatMap((attributes) => attributes ?? [])) {
    const name = nameKey(attribute);
    if (!name || taken.has(name) || attribute.inheritedFrom || isCalculatedKind(attribute.type) || attribute.type === "table") continue;
    // The same name with another unit is another offer: which of them is meant, only the modeller knows.
    const key = JSON.stringify([name, attribute.type, attribute.unit?.trim() ?? ""]);
    const known = found.get(key);
    if (known) known.count += 1;
    else found.set(key, { count: 1, attribute });
  }
  return Array.from(found.values())
    .sort((a, b) => b.count - a.count || a.attribute.name.localeCompare(b.attribute.name))
    .slice(0, limit)
    .map(({ attribute }) => attribute);
}

/** A new attribute set up as this one, without its value and what is said about that value. */
export function attributeLike(attribute: NodeAttribute, id: string): NodeAttribute {
  const { metadata: _metadata, inheritedFrom: _from, values: _values, ...rest } = attribute;
  return {
    ...rest,
    id,
    name: attribute.name.trim(),
    value: attribute.type === "boolean" ? "false" : "",
    ...(attribute.per ? { values: {} } : {}),
  };
}
