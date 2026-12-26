/*
 * One relationship, shown in several diagrams (#130).
 *
 * Relationships are stored per diagram. To show one in a second diagram, the
 * second diagram gets a linked copy: its own id, with `data.copyOf` naming the
 * relationship it shows. All copies of a relationship are the same
 * relationship: they share its key (the first one's id), their values are
 * kept in step when any of them is saved, and formulas, rules, multiplicity,
 * the relationships CSV and the XMI count the relationship once. How a copy is
 * drawn (its line, anchors and handles) stays its diagram's own.
 */

type RelationshipLike = {
  id: string;
  source: string;
  target: string;
  edgeType?: string | null;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  data?: unknown;
};

const recordOf = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/** What says how a copy is drawn in its diagram: never shared between copies. */
export const DRAWING_KEYS = [
  "copyOf",
  "strokeWidth",
  "strokeColor",
  "lineStyle",
  "pathType",
  "animated",
  "sourceAnchor",
  "targetAnchor",
  "route",
] as const;
const drawingKeys = new Set<string>(DRAWING_KEYS);

/** Which relationship an edge is: the one it is a copy of, else its own id. */
export function relationshipKey(edge: { id: string; data?: unknown }): string {
  const copyOf = recordOf(edge.data).copyOf;
  return typeof copyOf === "string" && copyOf ? copyOf : edge.id;
}

/** A relationship's data without how it is drawn: what all its copies share. */
export function sharedDataOf(data: unknown): Record<string, unknown> {
  return Object.fromEntries(Object.entries(recordOf(data)).filter(([key]) => !drawingKeys.has(key)));
}

/** Whether two copies say the same about the relationship (drawing aside). */
export function sameRelationshipData(a: unknown, b: unknown): boolean {
  return stableJson(sharedDataOf(a)) === stableJson(sharedDataOf(b));
}

/** A copy's data with the relationship's shared values taken from `from`. */
export function withSharedData(copy: unknown, from: unknown): Record<string, unknown> {
  const own = Object.fromEntries(Object.entries(recordOf(copy)).filter(([key]) => drawingKeys.has(key)));
  return { ...sharedDataOf(from), ...own };
}

/** Each relationship once: the first copy of each. */
export function uniqueRelationships<T extends { id: string; data?: unknown }>(edges: Iterable<T>): T[] {
  const seen = new Set<string>();
  const result: T[] = [];
  for (const edge of edges) {
    const key = relationshipKey(edge);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(edge);
  }
  return result;
}

/** A copy of a relationship for another diagram. */
export function copyOfRelationship<T extends RelationshipLike>(edge: T, id: string) {
  return {
    id,
    source: edge.source,
    target: edge.target,
    edgeType: edge.edgeType ?? undefined,
    sourceHandle: edge.sourceHandle ?? null,
    targetHandle: edge.targetHandle ?? null,
    data: { ...sharedDataOf(edge.data), copyOf: relationshipKey(edge) },
  };
}

/**
 * The relationships of other diagrams that a diagram could show but does not:
 * both ends are in it, and no copy of the relationship is. Each once, with the
 * diagrams it is shown in. `nodeId` keeps those of one element.
 */
export function hiddenRelationships<T extends RelationshipLike>(
  diagram: { nodeIds: Iterable<string>; edges: Array<{ id: string; data?: unknown }> },
  others: Array<{ viewId: number; edges: T[] }>,
  nodeId?: string,
): Array<{ key: string; edge: T; viewIds: number[] }> {
  const placed = new Set(diagram.nodeIds);
  const shown = new Set(diagram.edges.map(relationshipKey));
  const found = new Map<string, { key: string; edge: T; viewIds: number[] }>();
  for (const other of others) {
    for (const edge of other.edges) {
      const key = relationshipKey(edge);
      if (shown.has(key) || !placed.has(edge.source) || !placed.has(edge.target)) continue;
      if (nodeId !== undefined && edge.source !== nodeId && edge.target !== nodeId) continue;
      const known = found.get(key);
      if (known) {
        if (!known.viewIds.includes(other.viewId)) known.viewIds.push(other.viewId);
      } else {
        found.set(key, { key, edge, viewIds: [other.viewId] });
      }
    }
  }
  return Array.from(found.values());
}

export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}
