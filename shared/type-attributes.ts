import { isCalculatedKind, isCheckKind } from "./attribute-kinds";
import { inUnit, rangeForUnit, rangeWithUnit, sameBounds, type AttributeRange } from "./attribute-range";
import { cleanMetadata } from "./attribute-metadata";
import { parseMultiselectValue } from "./attribute-values";
import { formulaReferenceNames, readFormula, readOptionsOf } from "./expression";
import { getTypeAncestors } from "./metamodel-inheritance";
import { resolveAttributeReference, type GraphAttribute } from "./related-formula";
import { givenRelationship, readCheck, type CheckRelationship } from "./requirement-check";
import { entryValues } from "./value-lists";

/** An attribute as stored on a type or an element. */
export type StoredAttribute = Record<string, unknown> & { id?: unknown; name?: unknown; unit?: unknown; range?: unknown; inheritedFrom?: unknown };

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

/**
 * What a type inherits: gives, for a type and its own attributes, those of
 * the types it specializes that it does not have itself, nearest first. A
 * type's formula reads them too, as its elements have them all (#358).
 *
 * A type shown from a metamodel this one builds on is in the diagram under
 * its plain id, and again as `mm:<project>:<id>` with that metamodel's
 * types: what it inherits there counts.
 */
export function inheritedAttributes(
  types: ReadonlyArray<{ id: string; attributes?: unknown }>,
  parentMap: ReadonlyMap<string, ReadonlySet<string>>,
): (typeId: string, own: unknown) => StoredAttribute[] {
  const attributesByType = new Map<string, unknown>(types.map((type) => [type.id, type.attributes]));
  const parents = new Map(Array.from(parentMap, ([id, above]) => [id, new Set(above)] as const));
  for (const { id } of types) {
    const shownAs = /^mm:\d+:(.+)$/.exec(id)?.[1];
    if (!shownAs || !attributesByType.has(shownAs)) continue;
    parents.set(shownAs, new Set([...Array.from(parents.get(shownAs) ?? []), id]));
  }
  return (typeId, own) => {
    const others = new Map(attributesByType);
    others.delete(typeId); // Its own are given: they may be being edited.
    return missingTypeAttributeCopies(own, typeId, others, parents);
  };
}

const textOf = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const storedAttributes = (data: unknown): StoredAttribute[] => {
  const attributes = data && typeof data === "object" ? (data as { attributes?: unknown }).attributes : undefined;
  return Array.isArray(attributes)
    ? attributes.filter((attribute): attribute is StoredAttribute => !!attribute && typeof attribute === "object")
    : [];
};

/**
 * An element's attributes, as a file gives them, tied to the attributes of
 * its type they stand for (the same id, or the same name and kind), as an
 * element made in the editor has them, so that they follow the type's later
 * changes (#308). A file that writes only values leaves a range, or the list it
 * has a value for each entry of, out: such an attribute takes the type's. One that says already where it comes from stays
 * as it is. The same list when nothing changes.
 */
export function linkedToTypeAttributes(
  own: unknown,
  typeId: string,
  attributesByType: Map<string, unknown>,
  parentMap: Map<string, Set<string>>,
): unknown {
  if (!Array.isArray(own)) return own;
  const definitions = Array.from(getTypeAncestors(typeId, parentMap)).flatMap((ancestor) =>
    storedAttributes({ attributes: attributesByType.get(ancestor) })
      .filter((attribute) => typeof attribute.id === "string" && nameKey(attribute) !== "")
      .map((attribute) => ({ attribute, nodeId: ancestor })),
  );
  // The nearest of each id and name.
  const byId = new Map<unknown, (typeof definitions)[number]>();
  const byName = new Map<string, (typeof definitions)[number]>();
  for (const definition of definitions) {
    if (!byId.has(definition.attribute.id)) byId.set(definition.attribute.id, definition);
    const name = nameKey(definition.attribute);
    if (!byName.has(name)) byName.set(name, definition);
  }
  let changed = false;
  const next = own.map((raw) => {
    if (!raw || typeof raw !== "object" || (raw as StoredAttribute).inheritedFrom) return raw;
    const attribute = raw as StoredAttribute;
    const definition = byId.get(attribute.id) ?? byName.get(nameKey(attribute));
    if (!definition || definition.attribute.type !== attribute.type) return raw;
    changed = true;
    const range = "range" in attribute ? undefined : rangeForUnit(rangeWithUnit(definition.attribute), attribute.unit);
    const per = "per" in attribute ? undefined : definition.attribute.per;
    const checks = isCheckKind(attribute.type) && !("checks" in attribute) ? givenRelationship(definition.attribute) : null;
    return { ...attribute, ...(range ? { range } : {}), ...(per ? { per } : {}), ...(checks ? { checks } : {}), inheritedFrom: { nodeId: definition.nodeId, attrId: definition.attribute.id } };
  });
  return changed ? next : own;
}

/** What a type gives an entered attribute: its value, or one for each entry of a list, in a unit, and where it is from. */
export interface GivenValue {
  value: string;
  values: Record<string, string>;
  unit: string;
  metadata: unknown;
}

const valueText = (value: unknown) => (value == null ? "" : String(value).trim());

/** The value an attribute is given; null for a calculated one. */
function givenValue(attribute: StoredAttribute): GivenValue | null {
  if (isCalculatedKind(attribute.type)) return null;
  const values = Object.entries(entryValues(attribute.values)).map(([id, value]) => [id, value.trim()] as const);
  return {
    value: valueText(attribute.value),
    values: Object.fromEntries(values.filter(([, value]) => value !== "")),
    unit: textOf(attribute.unit),
    metadata: attribute.metadata,
  };
}

const sameValues = (a: GivenValue, b: GivenValue) =>
  a.value === b.value && Object.keys({ ...a.values, ...b.values }).every((id) => (a.values[id] ?? "") === (b.values[id] ?? ""));

/** Whether an element's attribute is as its type gives it: the same value, or values, in the same unit (#317). */
export function hasTypeValue(attribute: StoredAttribute, typeAttribute: StoredAttribute): boolean {
  const [own, given] = [givenValue(attribute), givenValue(typeAttribute)];
  if (!own || !given) return true;
  return own.unit === given.unit && (textOf(attribute.per) ? sameValues({ ...own, value: "" }, { ...given, value: "" }) : own.value === given.value);
}

/** An attribute of a type whose value (#317), formula, unit (#280), range (#308), list (#473), options or description (#640) a save changed. */
export interface TypeAttributeChange {
  /** The type's element id, and as a model's elements name it (`mm:<metamodel>:<id>`). */
  typeIds: string[];
  attrId: string;
  /** Of an entered attribute: the value and its unit, which go together. */
  given?: { before: GivenValue; after: GivenValue };
  formula?: { before: string; after: string };
  unit?: { before: string; after: string };
  /** Each with the unit its bounds are in. */
  range?: { before: AttributeRange | undefined; after: AttributeRange | undefined };
  /** The list it has a value for each entry of, by id; "" for none. */
  per?: { before: string; after: string };
  /** The relationship a check follows (#299); null for the usual ones. */
  checks?: { before: CheckRelationship | null; after: CheckRelationship | null };
  /** What a Choice or Multiselect offers. */
  options?: { before: string[]; after: string[] };
  description?: { before: string; after: string };
}

const optionsOf = (attribute: StoredAttribute): string[] =>
  Array.isArray(attribute.options) ? attribute.options.filter((option): option is string => typeof option === "string") : [];
const sameOptions = (a: string[], b: string[]) => a.length === b.length && a.every((option, index) => option === b[index]);

const sameRelationship = (a: CheckRelationship | null, b: CheckRelationship | null) =>
  a?.direction === b?.direction && a?.relationship.toLowerCase() === b?.relationship.toLowerCase();

/**
 * The attributes of a type (matched by id) whose value (#317), unit, range, list, options or
 * description, or for calculated ones formula, differ between its stored and its saved data. A new or
 * removed attribute, or one of another kind than before, is not a change to
 * follow.
 */
export function changedTypeAttributes(
  metamodelId: number,
  typeId: string,
  stored: unknown,
  saved: unknown,
): TypeAttributeChange[] {
  const before = new Map(storedAttributes(stored).map((attribute) => [attribute.id, attribute]));
  const changes: TypeAttributeChange[] = [];
  for (const attribute of storedAttributes(saved)) {
    if (typeof attribute.id !== "string") continue;
    const previous = before.get(attribute.id);
    if (!previous || isCalculatedKind(previous.type) !== isCalculatedKind(attribute.type)) continue;
    const change: TypeAttributeChange = { typeIds: [typeId, `mm:${metamodelId}:${typeId}`], attrId: attribute.id };
    const [formerRange, range] = [rangeWithUnit(previous), rangeWithUnit(attribute)];
    if (!sameBounds(formerRange, range) || formerRange?.unit !== range?.unit) change.range = { before: formerRange, after: range };
    const [formerFormula, formula] = [textOf(previous.formula), textOf(attribute.formula)];
    const [formerUnit, unit] = [textOf(previous.unit), textOf(attribute.unit)];
    if (isCalculatedKind(attribute.type) && formerFormula !== formula) change.formula = { before: formerFormula, after: formula };
    if (isCalculatedKind(attribute.type) && formerUnit !== unit) change.unit = { before: formerUnit, after: unit };
    const [formerGiven, given] = [givenValue(previous), givenValue(attribute)];
    if (previous.type === attribute.type && formerGiven && given && (formerGiven.unit !== given.unit || !sameValues(formerGiven, given))) {
      change.given = { before: formerGiven, after: given };
    }
    const [formerList, list] = [textOf(previous.per), textOf(attribute.per)];
    if (formerList !== list) change.per = { before: formerList, after: list };
    if (isCheckKind(attribute.type)) {
      const [former, follows] = [givenRelationship(previous), givenRelationship(attribute)];
      if (!sameRelationship(former, follows)) change.checks = { before: former, after: follows };
    }
    const [formerOptions, options] = [optionsOf(previous), optionsOf(attribute)];
    if (previous.type === attribute.type && !sameOptions(formerOptions, options)) change.options = { before: formerOptions, after: options };
    const [formerDescription, description] = [textOf(previous.description), textOf(attribute.description)];
    if (formerDescription !== description) change.description = { before: formerDescription, after: description };
    if (Object.keys(change).length > 2) changes.push(change);
  }
  return changes;
}

/** Whether a formula can be calculated with these attributes: every attribute it reads is there. */
function readsExistingAttributes(formula: string, type: unknown, attributes: StoredAttribute[], ownId: unknown): boolean {
  try {
    // A check reads other elements, and one of its own names that is not there is reported by Validate.
    if (isCheckKind(type)) return formula === "" || readCheck(formula) !== null;
    const node = readFormula(formula, readOptionsOf(type as string));
    const candidates = attributes.filter((attribute) => typeof attribute.id === "string") as unknown as GraphAttribute[];
    for (const name of formulaReferenceNames(node)) resolveAttributeReference(name, candidates, String(ownId));
    return true;
  } catch {
    return false;
  }
}

/**
 * An element's attribute with the value its type now gives (#317), where it
 * still has the type's previous one in the same unit. A value and its unit
 * are one: when the type's unit changes, only an element with the type's
 * value takes both, and one with a value of its own keeps its unit too.
 *
 * Nothing entered is emptied: a value taken off the type stays on its
 * elements. And an empty Choice, Multiselect or Yes/No is not filled: the
 * editor gives a type's one a value by itself. `options` are those the
 * element's attribute will have; one that lacks the new value keeps its own.
 */
function withGivenValue(attribute: StoredAttribute, { before, after }: { before: GivenValue; after: GivenValue }, options: string[]): StoredAttribute {
  const own = givenValue(attribute);
  if (!own || own.unit !== before.unit) return attribute;
  const chooses = attribute.type === "list" || attribute.type === "multiselect";
  const follows = (from: string, to: string) => {
    if (from === to || to === "") return false;
    if (from === "" && (chooses || attribute.type === "boolean")) return false;
    return !chooses || (attribute.type === "multiselect" ? parseMultiselectValue(to) : [to]).every((option) => options.includes(option));
  };
  let next: StoredAttribute = { ...attribute };
  if (before.unit !== after.unit) {
    const emptied = (before.value !== "" && after.value === "") || Object.keys(before.values).some((id) => !after.values[id]);
    if (emptied || !sameValues(own, before)) return attribute;
    // Its range keeps the unit it was given in.
    next = inUnit(next, after.unit);
  }
  let changed = before.unit !== after.unit;
  if (own.value === before.value && follows(before.value, after.value)) {
    next.value = after.value;
    changed = true;
  }
  const entries = Object.keys(after.values).filter((id) => (own.values[id] ?? "") === (before.values[id] ?? "") && follows(before.values[id] ?? "", after.values[id]));
  if (entries.length > 0) {
    next.values = { ...entryValues(attribute.values), ...Object.fromEntries(entries.map((id) => [id, after.values[id]])) };
    changed = true;
  }
  if (!changed) return attribute;
  // Where the value is from goes with it, unless the element says something else.
  const source = (metadata: unknown) => JSON.stringify(cleanMetadata(metadata));
  if (source(before.metadata) !== source(after.metadata) && source(attribute.metadata) === source(before.metadata)) {
    if (after.metadata === undefined) delete next.metadata;
    else next.metadata = after.metadata;
  }
  return next;
}

/**
 * An element's attributes with its type's changed values (#317), formulas, units (#280),
 * ranges (#308), lists (#473), options and descriptions (#640) taken over, where the element's copy still has the type's previous one.
 * A copy whose formula (or unit, or range) differs from the type's previous one was
 * changed on purpose and keeps it, and so does one that lacks an attribute
 * the new formula reads (added to the type later; the element panel offers
 * it). One that has chosen an option which is gone keeps the options it had, and its value
 * with them. Null when nothing changes.
 */
export function followTypeAttributeChanges(attributes: unknown, changes: TypeAttributeChange[]): StoredAttribute[] | null {
  if (!Array.isArray(attributes) || changes.length === 0) return null;
  let changed = false;
  const all = attributes.filter((raw): raw is StoredAttribute => !!raw && typeof raw === "object");
  const next = attributes.map((raw) => {
    if (!raw || typeof raw !== "object") return raw as StoredAttribute;
    const attribute = raw as StoredAttribute;
    const from = attribute.inheritedFrom as { nodeId?: unknown; attrId?: unknown } | null | undefined;
    if (!from) return attribute;
    const change = changes.find((candidate) => candidate.attrId === from.attrId && candidate.typeIds.includes(String(from.nodeId)));
    if (!change) return attribute;
    let updated = attribute;
    if (
      change.formula &&
      isCalculatedKind(attribute.type) &&
      textOf(attribute.formula) === change.formula.before &&
      readsExistingAttributes(change.formula.after, attribute.type, all, attribute.id)
    ) {
      updated = { ...updated, formula: change.formula.after };
    }
    if (change.given) {
      const offered = change.options && sameOptions(optionsOf(attribute), change.options.before) ? change.options.after : optionsOf(attribute);
      updated = withGivenValue(updated, change.given, offered);
    }
    // What it held before stays with it, in case the list is taken away again.
    if (change.per && textOf(attribute.per) === change.per.before) {
      const { per: _former, ...rest } = updated;
      updated = change.per.after ? { ...rest, per: change.per.after } : rest;
    }
    if (change.checks && isCheckKind(attribute.type) && sameRelationship(givenRelationship(attribute), change.checks.before)) {
      const { checks: _former, ...rest } = updated;
      updated = change.checks.after ? { ...rest, checks: change.checks.after } : rest;
    }
    if (change.unit && isCalculatedKind(attribute.type) && textOf(attribute.unit) === change.unit.before) {
      updated = { ...updated, unit: change.unit.after };
    }
    // After the unit: a range names its unit only where the element has another one (#621).
    if (change.range && sameBounds(attribute.range, change.range.before)) {
      const { range: _previous, ...rest } = updated;
      const range = rangeForUnit(change.range.after, updated.unit);
      if (!sameBounds(range, attribute.range) || range?.unit !== rangeForUnit(rangeWithUnit(attribute), updated.unit)?.unit) {
        updated = range ? { ...rest, range } : rest;
      }
    }
    if (change.options && (attribute.type === "list" || attribute.type === "multiselect") && sameOptions(optionsOf(attribute), change.options.before)) {
      const gone = change.options.before.filter((option) => !change.options!.after.includes(option));
      const chosen = attribute.type === "multiselect" ? parseMultiselectValue(updated.value) : [updated.value];
      if (!gone.some((option) => chosen.includes(option))) updated = { ...updated, options: change.options.after };
    }
    if (change.description && textOf(attribute.description) === change.description.before) {
      updated = { ...updated, description: change.description.after };
    }
    if (updated !== attribute) changed = true;
    return updated;
  });
  return changed ? next : null;
}
