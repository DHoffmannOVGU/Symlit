/*
 * Which types a metamodel type specializes. A metamodel says it in two ways: a
 * Generalization relationship from the special type to the general one, or
 * the special type's own `typeId`. Both end up in one parent map, which
 * `getTypeAncestors` walks.
 */

/** Which types each type specializes directly: type id → its parents' ids. */
export type ParentMap = Map<string, Set<string>>;

/** A metamodel relationship, as far as inheritance needs it. */
export type MetamodelEdgeLike = {
  edgeType?: string | null;
  sourceTypeId?: string;
  targetTypeId?: string;
};

/** A metamodel type, as far as inheritance needs it: its id and its own `data.typeId`. */
export type MetamodelNodeLike = {
  id: string;
  data?: unknown;
};

/**
 * How a model names a type of a metamodel: `mm:<metamodel>:<type>`. In a
 * metamodel, `data.typeId` names one of its own types by its plain id, and a
 * type of a metamodel it builds on in this way already.
 */
export const qualifiedTypeId = (typeId: string, ownerProjectId: number) =>
  typeId.startsWith("mm:") ? typeId : `mm:${ownerProjectId}:${typeId}`;

/** The type's plain id, as the metamodel that defines it has it. */
export const plainTypeId = (typeId: string) => /^mm:\d+:(.+)$/.exec(typeId)?.[1] ?? typeId;

const typeIdOf = (data: unknown) => {
  const typeId = data && typeof data === "object" ? (data as { typeId?: unknown }).typeId : undefined;
  return typeof typeId === "string" ? typeId : undefined;
};

/**
 * The parent map of a metamodel (or of several, with ids as the caller uses
 * them): from its Generalization relationships and from the types that name
 * their parent in `data.typeId`.
 */
export function typeParentMap(edges: Iterable<MetamodelEdgeLike>, nodes: Iterable<MetamodelNodeLike> = []): ParentMap {
  const parentMap: ParentMap = new Map();
  const add = (childId: string, parentId: string) => {
    const parents = parentMap.get(childId);
    if (parents) parents.add(parentId);
    else parentMap.set(childId, new Set([parentId]));
  };
  for (const edge of Array.from(edges)) {
    if (edge.edgeType !== "generalization" || !edge.sourceTypeId || !edge.targetTypeId) continue;
    add(edge.sourceTypeId, edge.targetTypeId);
  }
  for (const node of Array.from(nodes)) {
    const parentId = typeIdOf(node.data);
    if (parentId && parentId !== node.id) add(node.id, parentId);
  }
  return parentMap;
}

/** A type and every type it specializes, directly or further up (each once). */
export const getTypeAncestors = (typeId: string, parentMap: ParentMap) => {
  const ancestors = new Set<string>();
  const stack = [typeId];

  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) continue;
    if (ancestors.has(current)) continue;
    ancestors.add(current);
    const parents = parentMap.get(current);
    if (!parents) continue;
    parents.forEach((parent) => {
      if (!ancestors.has(parent)) {
        stack.push(parent);
      }
    });
  }

  return ancestors;
};
