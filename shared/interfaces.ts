/*
 * Interfaces: where a part is connected to others (a port, a plug, a flange).
 * An interface is an element like any other. The part that has it is related to
 * it by a composition (or an aggregation), and other relationships lead from
 * interface to interface. What makes it special is how a model's diagrams show
 * it: folded into its part, unless the part is unfolded there. Folded, its
 * relationships are drawn at the part.
 *
 * What fits an interface, and how many it must or can be connected to, is what
 * the metamodel says: the relationships between its type and others, and their
 * multiplicities. Nothing of it is stored with the interface.
 */
import { getTypeAncestors } from "./metamodel-inheritance";
import { magicNodeTypeCatalog } from "./metamodel-setup";
import { parseRelationshipMultiplicity, type MultiplicityRange } from "./multiplicity";
import { metaRelationIdOf } from "./relationships";

export const INTERFACE_KIND = "interfacedef";
const BUILT_IN_INTERFACE = magicNodeTypeCatalog.find((kind) => kind.id === INTERFACE_KIND)!.builtInTypeId;

/** Relationships by which a whole has a part; the whole is their source. */
const HAS = new Set(["composition", "aggregation"]);

/** The ids of the types whose elements are interfaces, of these types of the metamodels. */
export function interfaceTypeIds(types: Iterable<{ id: string; type?: string | null }>): Set<string> {
  const ids = new Set([BUILT_IN_INTERFACE]);
  for (const type of Array.from(types)) if (type.type === INTERFACE_KIND) ids.add(type.id);
  return ids;
}

type Element = { id: string; data?: unknown };
type Line = { id: string; source: string; target: string; type?: string | null; edgeType?: string | null; data?: unknown };

const typeIdOfElement = (element: Element): string | undefined => {
  const typeId = (element.data as { typeId?: unknown } | null | undefined)?.typeId;
  return typeof typeId === "string" ? typeId : undefined;
};
const kindOfLine = (line: Pick<Line, "type" | "edgeType" | "data">) =>
  ((line.data as { edgeType?: string } | null | undefined)?.edgeType || line.edgeType || line.type) ?? "";

/** How a diagram folds the interfaces it contains. */
export interface Folding {
  /** An interface → the part that has it, in this diagram. */
  ownerOf: ReadonlyMap<string, string>;
  /** A part → its interfaces. */
  interfacesOf: ReadonlyMap<string, readonly string[]>;
  /** A folded interface → the element shown in its place. Those not in here are shown themselves. */
  shownAt: ReadonlyMap<string, string>;
}

export const NO_FOLDING: Folding = { ownerOf: new Map(), interfacesOf: new Map(), shownAt: new Map() };

/**
 * Which of a diagram's elements are interfaces folded into the part that has
 * them. An interface no part of the diagram has is shown, and so are those of
 * an unfolded part.
 */
export function foldingOf(
  elements: readonly Element[],
  lines: readonly Line[],
  interfaceTypes: ReadonlySet<string>,
  isUnfolded: (elementId: string) => boolean,
): Folding {
  const interfaces = new Set(elements.filter((element) => interfaceTypes.has(typeIdOfElement(element) ?? "")).map((element) => element.id));
  if (interfaces.size === 0) return NO_FOLDING;
  const placed = new Set(elements.map((element) => element.id));
  const ownerOf = new Map<string, string>();
  const interfacesOf = new Map<string, string[]>();
  for (const line of lines) {
    if (!HAS.has(kindOfLine(line)) || !interfaces.has(line.target) || ownerOf.has(line.target)) continue;
    if (line.source === line.target || !placed.has(line.source)) continue;
    // An interface can have interfaces of its own (a connector with its pins), but not itself.
    let above: string | undefined = line.source;
    while (above !== undefined && above !== line.target) above = ownerOf.get(above);
    if (above === line.target) continue;
    ownerOf.set(line.target, line.source);
    interfacesOf.set(line.source, [...(interfacesOf.get(line.source) ?? []), line.target]);
  }
  const shownAt = new Map<string, string>();
  const shownIn = (id: string): string => {
    const owner = ownerOf.get(id);
    if (owner === undefined) return id;
    const shownOwner = shownIn(owner);
    return shownOwner === owner && isUnfolded(owner) ? id : shownOwner;
  };
  for (const id of Array.from(ownerOf.keys())) {
    const shown = shownIn(id);
    if (shown !== id) shownAt.set(id, shown);
  }
  return { ownerOf, interfacesOf, shownAt };
}

/** The elements a diagram draws. */
export const shownElements = <E extends { id: string }>(elements: E[], { shownAt }: Folding): E[] =>
  shownAt.size === 0 ? elements : elements.filter((element) => !shownAt.has(element.id));

/** Where a diagram draws a relationship: between which elements. Null for one inside a folded part, such as the one to its interface. */
export function shownEnds(line: Pick<Line, "source" | "target">, { shownAt }: Folding): { source: string; target: string } | null {
  const source = shownAt.get(line.source) ?? line.source;
  const target = shownAt.get(line.target) ?? line.target;
  return source === target && line.source !== line.target ? null : { source, target };
}

/** The relationships a diagram draws, each with the ends it is drawn at. */
export function shownLines<L extends Line>(lines: L[], folding: Folding): L[] {
  if (folding.shownAt.size === 0) return lines;
  return lines.flatMap((line) => {
    const ends = shownEnds(line, folding);
    if (!ends) return [];
    return ends.source === line.source && ends.target === line.target ? [line] : [{ ...line, ...ends }];
  });
}

/** These elements and the interfaces folded into them: what is copied or deleted with a part. */
export function withFoldedInterfaces(ids: Iterable<string>, { shownAt }: Folding): Set<string> {
  const all = new Set(ids);
  shownAt.forEach((shown, id) => {
    if (all.has(shown)) all.add(id);
  });
  return all;
}

// ---------------------------------------------------------------------------
// What the metamodel says about them
// ---------------------------------------------------------------------------

/** A relationship of the metamodels, as the editor and Validate know it. */
export interface TypeRelation {
  id: string;
  edgeType: string;
  label?: string;
  multiplicity?: string;
  sourceTypeId: string;
  targetTypeId: string;
}

type TypeParentMap = Map<string, Set<string>>;

export interface InterfaceTypes<R extends TypeRelation = TypeRelation> {
  relations: R[];
  /** Which types specialize which. */
  parentMap: TypeParentMap;
  /** With Same as: which types an element fits. */
  fitMap: TypeParentMap;
  /** The types whose elements are interfaces. */
  interfaceTypes: ReadonlySet<string>;
}

const ANY: MultiplicityRange = { min: 0, max: null };

/** The interfaces an element of a type has by the metamodel: of which type, and how many it must and can have. */
export function interfacesOfType<R extends TypeRelation>(
  typeId: string,
  { relations, parentMap, interfaceTypes }: InterfaceTypes<R>,
): Array<{ relation: R; typeId: string; range: MultiplicityRange }> {
  const own = getTypeAncestors(typeId, parentMap);
  const found = new Map<string, { relation: R; typeId: string; range: MultiplicityRange }>();
  for (const relation of relations) {
    if (!HAS.has(relation.edgeType) || !own.has(relation.sourceTypeId) || !interfaceTypes.has(relation.targetTypeId)) continue;
    // One shown in several diagrams of the metamodel is one relationship.
    const key = JSON.stringify([relation.edgeType, relation.label ?? "", relation.targetTypeId]);
    if (!found.has(key)) found.set(key, { relation, typeId: relation.targetTypeId, range: parseRelationshipMultiplicity(relation.multiplicity).target ?? ANY });
  }
  return Array.from(found.values());
}

/** One kind of connection an interface can have. */
export interface InterfaceConnection<R extends TypeRelation = TypeRelation> {
  relation: R;
  /** Which end of it the interface is. */
  end: "source" | "target";
  /** How many it must and can have. */
  range: MultiplicityRange;
  /** The elements at the other end now. */
  connected: string[];
}

/** An element that can be connected, with how many more connections of that kind it takes (null: any number). */
export interface FittingElement {
  id: string;
  free: number | null;
  max: number | null;
}

interface ModelElement {
  id: string;
  typeId?: string;
}
interface ModelRelationship {
  source: string;
  target: string;
  name: string;
  kind?: string;
  relationId?: string;
}

const isFull = ({ range, connected }: Pick<InterfaceConnection, "range" | "connected">) => range.max !== null && connected.length >= range.max;
const isMissing = ({ range, connected }: Pick<InterfaceConnection, "range" | "connected">) => connected.length < range.min;

/** The interfaces of a whole model (all its diagrams): what each is connected to, what it lacks and what fits it. */
export class ModelInterfaces<R extends TypeRelation = TypeRelation> {
  private readonly typeOf: Map<string, string | undefined>;
  private readonly byElement = new Map<string, ModelRelationship[]>();
  /** The metamodel's relationships, one per group that is drawn in several diagrams, with the ids of all. */
  private readonly relations: Array<{ relation: R; ids: Set<string>; source: MultiplicityRange; target: MultiplicityRange }> = [];
  private readonly connections = new Map<string, InterfaceConnection<R>[]>();

  constructor(
    private readonly model: { elements: readonly ModelElement[]; relationships: readonly ModelRelationship[] },
    private readonly types: InterfaceTypes<R>,
  ) {
    this.typeOf = new Map(model.elements.map((element) => [element.id, element.typeId]));
    for (const relationship of model.relationships) {
      for (const id of Array.from(new Set([relationship.source, relationship.target]))) {
        const known = this.byElement.get(id);
        if (known) known.push(relationship);
        else this.byElement.set(id, [relationship]);
      }
    }
    const groups = new Map<string, (typeof this.relations)[number]>();
    for (const relation of types.relations) {
      const key = JSON.stringify([relation.edgeType, (relation.label ?? "").trim(), relation.sourceTypeId, relation.targetTypeId]);
      const known = groups.get(key);
      if (known) known.ids.add(metaRelationIdOf(relation.id));
      else {
        const { source, target } = parseRelationshipMultiplicity(relation.multiplicity);
        groups.set(key, { relation, ids: new Set([metaRelationIdOf(relation.id)]), source: source ?? ANY, target: target ?? ANY });
      }
    }
    this.relations = Array.from(groups.values());
  }

  isInterface(id: string): boolean {
    return this.types.interfaceTypes.has(this.typeOf.get(id) ?? "");
  }

  /** The part that has this element, in any diagram. */
  ownerOf(id: string): string | undefined {
    return this.byElement.get(id)?.find((relationship) => relationship.target === id && HAS.has(relationship.kind ?? ""))?.source;
  }

  /** The connections the metamodel has for this element's type, apart from the one to the part that has it. */
  connectionsOf(id: string): InterfaceConnection<R>[] {
    const known = this.connections.get(id);
    if (known) return known;
    const typeId = this.typeOf.get(id);
    const found: InterfaceConnection<R>[] = [];
    if (typeId) {
      const own = getTypeAncestors(typeId, this.types.parentMap);
      const fits = getTypeAncestors(typeId, this.types.fitMap);
      const around = this.byElement.get(id) ?? [];
      for (const entry of this.relations) {
        const { relation, ids } = entry;
        if (HAS.has(relation.edgeType)) continue;
        for (const end of ["source", "target"] as const) {
          const other = end === "source" ? "target" : "source";
          const endType = end === "source" ? relation.sourceTypeId : relation.targetTypeId;
          if (!fits.has(endType)) continue;
          const connected = new Set(
            around
              .filter((relationship) => relationship[end] === id && this.standsFor(relationship, relation, ids, other))
              .map((relationship) => relationship[other]),
          );
          // What a type that is only Same as its own defines is open to it, not asked of it (as in Validate).
          const range = own.has(endType) ? entry[other] : { ...entry[other], min: 0 };
          found.push({ relation, end, range, connected: Array.from(connected) });
        }
      }
    }
    this.connections.set(id, found);
    return found;
  }

  /** The connections it must have and lacks. */
  missingOf(id: string): InterfaceConnection<R>[] {
    return this.connectionsOf(id).filter(isMissing);
  }

  /** The elements of the model that can be at the other end of this connection and are not yet. */
  fitting(id: string, { relation, end, connected }: InterfaceConnection<R>): FittingElement[] {
    const other = end === "source" ? "target" : "source";
    const otherType = other === "source" ? relation.sourceTypeId : relation.targetTypeId;
    const owner = this.ownerOf(id);
    const taken = new Set(connected);
    return this.model.elements.flatMap((element) => {
      if (element.id === id || taken.has(element.id) || !element.typeId) return [];
      if (!getTypeAncestors(element.typeId, this.types.fitMap).has(otherType)) return [];
      // A part is not connected to itself.
      if (element.id === owner || (owner !== undefined && this.ownerOf(element.id) === owner)) return [];
      const there = this.connectionsOf(element.id).find((connection) => connection.end === other && connection.relation === relation);
      if (!there || isFull(there)) return [];
      const { max } = there.range;
      return [{ id: element.id, max, free: max === null ? null : max - there.connected.length }];
    });
  }

  /** Whether one more relationship of this kind is fine at both of its ends. */
  hasRoom(sourceId: string, targetId: string, relation: TypeRelation): boolean {
    const id = metaRelationIdOf(relation.id);
    const group = this.relations.find((entry) => entry.ids.has(id))?.relation;
    const at = (elementId: string, end: "source" | "target", other: string) => {
      const connection = this.connectionsOf(elementId).find((entry) => entry.end === end && entry.relation === group);
      return !connection || (!isFull(connection) && !connection.connected.includes(other));
    };
    return at(sourceId, "source", targetId) && at(targetId, "target", sourceId);
  }

  private standsFor(relationship: ModelRelationship, relation: R, ids: Set<string>, other: "source" | "target"): boolean {
    if (relationship.relationId && ids.has(relationship.relationId)) return true;
    // Another metamodel relationship, unless that one is gone.
    if (relationship.relationId && this.relations.some((entry) => entry.ids.has(relationship.relationId!))) return false;
    if (relationship.name.trim() !== (relation.label ?? "").trim() || (relationship.kind ?? "association") !== relation.edgeType) return false;
    const otherType = this.typeOf.get(relationship[other]);
    return !!otherType && getTypeAncestors(otherType, this.types.fitMap).has(other === "source" ? relation.sourceTypeId : relation.targetTypeId);
  }
}
