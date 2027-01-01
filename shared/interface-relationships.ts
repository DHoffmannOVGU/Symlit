/*
 * A relationship at an interface is also one of the part that has the
 * interface: the charger charges the bus by its cable. Formulas, rules, sheets
 * and balance spaces of the part read it so (#217), whether its interfaces are
 * drawn or folded. At the interface itself it stays what it is.
 */
import { getTypeAncestors } from "./metamodel-inheritance";
import { isTypeLevelRelationType } from "./metamodel-setup";
import { leadsToPart } from "./relationships";

interface Ends {
  source: string;
  target: string;
  kind?: string;
}

/** Which elements (or types) are interfaces; for types, with which specialize which. */
export interface InterfaceSource {
  isInterface: (id: string) => boolean;
  /** The ends are types, not elements. */
  types?: Map<string, Set<string>>;
}

/** A relationship at one of a part's interfaces, as the part has it. */
export interface PartRelationship<R extends Ends> {
  part: string;
  /** Which end of it the part is at. */
  end: "source" | "target";
  /** With the part at that end and, at the other, what the part is related to. */
  relationship: R;
  /** As it is drawn, from interface to interface. */
  drawn: R;
}

/** Who has an interface: the part, and above an interface of an interface all the way up. */
function ownersIn<R extends Ends>(relationships: readonly R[], { isInterface, types }: InterfaceSource) {
  const direct = new Map<string, Set<string>>();
  for (const { source, target, kind } of relationships) {
    if (source === target || !leadsToPart({ kind }) || !isInterface(target)) continue;
    const known = direct.get(target);
    if (known) known.add(source);
    else direct.set(target, new Set([source]));
  }
  const having = new Map<string, string[]>();
  return {
    none: direct.size === 0,
    of(id: string): string[] {
      let found = having.get(id);
      if (!found) {
        // A relationship of the general type is one of the specialised type's elements, and the part may be said to have either.
        const same = types
          ? Array.from(direct.keys()).filter((each) => getTypeAncestors(each, types).has(id) || getTypeAncestors(id, types).has(each))
          : [id];
        found = Array.from(new Set(same.flatMap((each) => Array.from(direct.get(each) ?? []))));
        having.set(id, found);
      }
      return found;
    },
  };
}

/**
 * The relationships of these that parts have by their interfaces. A part is
 * related to the part at the other end, not to that one's interface; an
 * interface with interfaces of its own (a connector with its pins) to the
 * interface as far up. What connects two interfaces of one part is inside it,
 * and none of its relationships.
 */
export function partRelationships<R extends Ends>(relationships: readonly R[], source: InterfaceSource): PartRelationship<R>[] {
  const owners = ownersIn(relationships, source);
  if (owners.none) return [];
  const { isInterface, types } = source;
  /** What stands for `id` so many levels up; a part is never passed. */
  const lifted = (id: string, levels: number, toPart: boolean): string[] => {
    let at = [id];
    const seen = new Set(at);
    for (let level = 0; level < levels; level += 1) {
      let moved = false;
      at = at.flatMap((each) => {
        const above = isInterface(each) ? owners.of(each).filter((owner) => !seen.has(owner) && (toPart || isInterface(owner))) : [];
        if (above.length === 0) return [each];
        moved = true;
        above.forEach((owner) => seen.add(owner));
        return above;
      });
      if (!moved) break;
    }
    return Array.from(new Set(at));
  };
  const result: PartRelationship<R>[] = [];
  for (const drawn of relationships) {
    if (leadsToPart(drawn) || isTypeLevelRelationType(drawn.kind)) continue;
    for (const end of ["source", "target"] as const) {
      const other = end === "source" ? "target" : "source";
      if (!isInterface(drawn[end])) continue;
      const seen = new Set([drawn[end]]);
      for (let [level, ring] = [1, owners.of(drawn[end])]; ring.length > 0; level += 1) {
        const next: string[] = [];
        for (const part of ring) {
          if (seen.has(part)) continue;
          seen.add(part);
          const toPart = !isInterface(part);
          if (!toPart) next.push(...owners.of(part));
          for (const far of lifted(drawn[other], toPart ? Infinity : level, toPart)) {
            // Two chargers can be connected to each other, so their type is to itself.
            if (far === part && !types) continue;
            result.push({ part, end, drawn, relationship: { ...drawn, [end]: part, [other]: far } });
          }
        }
        ring = next;
      }
    }
  }
  return result;
}

/** The part that stands for an interface: the one that has it, all the way up; anything else for itself. */
export function topOwners<R extends Ends>(relationships: readonly R[], source: InterfaceSource): (id: string) => string {
  const owners = ownersIn(relationships, source);
  return (id) => {
    const seen = new Set<string>();
    let at = id;
    while (source.isInterface(at) && !seen.has(at)) {
      seen.add(at);
      const [above] = owners.of(at);
      if (above === undefined) break;
      at = above;
    }
    return at;
  };
}
