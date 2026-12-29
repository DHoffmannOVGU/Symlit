/**
 * Two types that are "Same as" each other, usually of metamodels made
 * separately (#68): elements of one count as elements of the other, for the
 * relationships and slots they fit and the rules that look at them. The
 * attributes said to be the same ("similar" ones are not) are read by either
 * name in a rule (#382); attributes are not inherited, and nothing is converted.
 */
import { isEquivalenceEdgeType, type AttributeCorrespondence } from "./equivalence";
import { getTypeAncestors, type ParentMap } from "./metamodel-inheritance";

type NamedAttribute = { id: string; name: string };

/** One Same as: the two types, what each has (its own and what it inherits), and which attributes are the same (the first type's id, the second's). */
export interface SameAs {
  types: readonly [string, string];
  attributes: readonly [NamedAttribute[], NamedAttribute[]];
  same: Array<readonly [string, string]>;
}

/** A metamodel relationship, as far as Same as needs it. */
interface RelationLike {
  edgeType?: string | null;
  sourceTypeId?: string;
  targetTypeId?: string;
  correspondences?: AttributeCorrespondence[];
}

/** The Same as among a metamodel's relationships; `parentMap` says what a type inherits from. */
export function sameAsOf(relations: RelationLike[], attributesOf: (typeId: string) => NamedAttribute[] | undefined, parentMap: ParentMap): SameAs[] {
  const allOf = (typeId: string) => Array.from(getTypeAncestors(typeId, parentMap)).flatMap((type) => attributesOf(type) ?? []);
  return relations.flatMap(({ edgeType, sourceTypeId: a, targetTypeId: b, correspondences = [] }) => {
    if (!isEquivalenceEdgeType(edgeType) || !a || !b || a === b) return [];
    const same = correspondences
      .filter((pair) => pair.match === "same")
      .map((pair) => [pair.sourceAttributeId, pair.targetAttributeId] as const);
    return [{ types: [a, b] as const, attributes: [allOf(a), allOf(b)] as const, same }];
  });
}

/**
 * Which types an element of a type fits: those it specializes
 * (`parentMap`), and those that are Same as one of them. What a type
 * inherits is read from `parentMap` alone.
 */
export function withSameAs(parentMap: ParentMap, sameAs: ReadonlyArray<Pick<SameAs, "types">> = []): ParentMap {
  if (sameAs.length === 0) return parentMap;
  const merged: ParentMap = new Map(Array.from(parentMap, ([type, parents]) => [type, new Set(parents)] as const));
  const add = (type: string, other: string) => merged.set(type, (merged.get(type) ?? new Set<string>()).add(other));
  for (const { types: [a, b] } of sameAs) {
    add(a, b);
    add(b, a);
  }
  return merged;
}

/** Which types an element of a type fits, from a metamodel's relationships. */
export const fittingTypes = (relations: RelationLike[], parentMap: ParentMap): ParentMap =>
  withSameAs(parentMap, sameAsOf(relations, () => undefined, parentMap));
