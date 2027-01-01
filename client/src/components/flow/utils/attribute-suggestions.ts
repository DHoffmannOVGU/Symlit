import { isCalculatedKind } from "@shared/attribute-kinds";
import { isWithoutType } from "@shared/model-validation";
import type { DiagramNode, NodeAttribute } from "../types";

const nameKey = (attribute: Pick<NodeAttribute, "name">) => attribute.name?.trim().toLowerCase() ?? "";

/** Made by hand, and set up the same elsewhere: a formula reads what is around it, and a table is its content. */
const isOffered = (attribute: NodeAttribute) =>
  nameKey(attribute) !== "" && !attribute.inheritedFrom && !isCalculatedKind(attribute.type) && attribute.type !== "table";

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
    if (taken.has(name) || !isOffered(attribute)) continue;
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

/**
 * For the elements without a type: what the others of their kind (Object,
 * Performer, ...) have, empty, each name once in the order it first appears.
 * An element's copy has the attribute's id, as one from a type does.
 */
export function attributesByKind(nodes: DiagramNode[]): (node: DiagramNode) => NodeAttribute[] {
  const kindOf = (node: DiagramNode) => (node.data?.type || "Object").trim().toLowerCase();
  const byKind = new Map<string, Map<string, NodeAttribute>>();
  for (const node of nodes) {
    if (node.type !== "part" || !isWithoutType(node.data)) continue;
    const kind = kindOf(node);
    const known = byKind.get(kind) ?? new Map<string, NodeAttribute>();
    byKind.set(kind, known);
    for (const attribute of node.data?.attributes ?? []) {
      if (isOffered(attribute) && !known.has(nameKey(attribute))) known.set(nameKey(attribute), attributeLike(attribute, attribute.id));
    }
  }
  const lists = new Map(Array.from(byKind, ([kind, attributes]) => [kind, Array.from(attributes.values())]));
  return (node) => lists.get(kindOf(node)) ?? [];
}
