import { formulaReferenceNames, parseFormula } from "./formula";
import { getTypeAncestors } from "./metamodel-inheritance";
import { resolveAttributeReference, type GraphAttribute } from "./related-formula";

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

const isCalculated = (attribute: StoredAttribute) => attribute.type === "derived" || attribute.type === "related";
const textOf = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const storedAttributes = (data: unknown): StoredAttribute[] => {
  const attributes = data && typeof data === "object" ? (data as { attributes?: unknown }).attributes : undefined;
  return Array.isArray(attributes)
    ? attributes.filter((attribute): attribute is StoredAttribute => !!attribute && typeof attribute === "object")
    : [];
};

/** A calculated attribute of a type whose formula or unit a save changed (#280). */
export interface TypeAttributeChange {
  /** The type's element id, and as a model's elements name it (`mm:<metamodel>:<id>`). */
  typeIds: string[];
  attrId: string;
  formula?: { before: string; after: string };
  unit?: { before: string; after: string };
}

/**
 * The calculated attributes of a type (matched by id) whose formula or unit
 * differ between its stored and its saved data. A new or removed attribute,
 * or one that stops or starts being calculated, is not a change to follow.
 */
export function changedCalculatedAttributes(
  metamodelId: number,
  typeId: string,
  stored: unknown,
  saved: unknown,
): TypeAttributeChange[] {
  const before = new Map(storedAttributes(stored).filter(isCalculated).map((attribute) => [attribute.id, attribute]));
  const changes: TypeAttributeChange[] = [];
  for (const attribute of storedAttributes(saved)) {
    if (!isCalculated(attribute) || typeof attribute.id !== "string") continue;
    const previous = before.get(attribute.id);
    if (!previous) continue;
    const change: TypeAttributeChange = { typeIds: [typeId, `mm:${metamodelId}:${typeId}`], attrId: attribute.id };
    const [formerFormula, formula] = [textOf(previous.formula), textOf(attribute.formula)];
    const [formerUnit, unit] = [textOf(previous.unit), textOf(attribute.unit)];
    if (formerFormula !== formula) change.formula = { before: formerFormula, after: formula };
    if (formerUnit !== unit) change.unit = { before: formerUnit, after: unit };
    if (change.formula || change.unit) changes.push(change);
  }
  return changes;
}

/** Whether a formula can be calculated with these attributes: every attribute it reads is there. */
function readsExistingAttributes(formula: string, type: unknown, attributes: StoredAttribute[], ownId: unknown): boolean {
  try {
    const node = parseFormula(formula, { aggregates: type === "related" });
    const candidates = attributes.filter((attribute) => typeof attribute.id === "string") as unknown as GraphAttribute[];
    for (const name of formulaReferenceNames(node)) resolveAttributeReference(name, candidates, String(ownId));
    return true;
  } catch {
    return false;
  }
}

/**
 * An element's attributes with its type's changed formulas and units taken
 * over (#280), where the element's copy still has the type's previous one.
 * A copy whose formula (or unit) differs from the type's previous one was
 * changed on purpose and keeps it, and so does one that lacks an attribute
 * the new formula reads (added to the type later; the element panel offers
 * it). Null when nothing changes.
 */
export function followTypeAttributeChanges(attributes: unknown, changes: TypeAttributeChange[]): StoredAttribute[] | null {
  if (!Array.isArray(attributes) || changes.length === 0) return null;
  let changed = false;
  const all = attributes.filter((raw): raw is StoredAttribute => !!raw && typeof raw === "object");
  const next = attributes.map((raw) => {
    if (!raw || typeof raw !== "object") return raw as StoredAttribute;
    const attribute = raw as StoredAttribute;
    const from = attribute.inheritedFrom as { nodeId?: unknown; attrId?: unknown } | null | undefined;
    if (!from || !isCalculated(attribute)) return attribute;
    const change = changes.find((candidate) => candidate.attrId === from.attrId && candidate.typeIds.includes(String(from.nodeId)));
    if (!change) return attribute;
    let updated = attribute;
    if (
      change.formula &&
      textOf(attribute.formula) === change.formula.before &&
      readsExistingAttributes(change.formula.after, attribute.type, all, attribute.id)
    ) {
      updated = { ...updated, formula: change.formula.after };
    }
    if (change.unit && textOf(attribute.unit) === change.unit.before) {
      updated = { ...updated, unit: change.unit.after };
    }
    if (updated !== attribute) changed = true;
    return updated;
  });
  return changed ? next : null;
}
