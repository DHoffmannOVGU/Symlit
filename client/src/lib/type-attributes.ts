import { isCalculatedKind, isNumericKind } from "@shared/attribute-kinds";
import { parseMultiselectValue } from "@shared/attribute-values";
import { cleanRange, rangeWithUnit, sameBounds } from "@shared/attribute-range";
import { getTypeAncestors } from "@shared/metamodel-inheritance";
import { hasTypeValue, type StoredAttribute } from "@shared/type-attributes";
import { entryValues } from "@shared/value-lists";
import type { NodeAttribute } from "@/components/flow/types";
import { recalculateDerivedAttributes } from "@/components/flow/utils/attribute-formula";

/** A type as the diagram knows it: its id and its attributes. */
export type TypeWithAttributes = { id: string; data?: { attributes?: unknown } | null };

/**
 * Attributes an element gets from its type. They are copies, which the element
 * fills in; the server passes later changes of the type on (shared/type-attributes.ts). Each copy keeps
 * the type attribute's id, so derived formulas that refer to other attributes
 * by id keep working, and records where it came from (`inheritedFrom`).
 */
export function attributesFromType(typeId: string, typeAttributes: unknown): NodeAttribute[] {
  if (!Array.isArray(typeAttributes)) return [];
  return typeAttributes
    .filter((attr): attr is NodeAttribute => !!attr && typeof attr === "object" && typeof attr.id === "string")
    .filter((attr) => typeof attr.name === "string" && attr.name.trim() !== "")
    .map((attr) => ({
      ...attr,
      value: typeof attr.value === "string" ? attr.value : "",
      unit: typeof attr.unit === "string" ? attr.unit : "",
      options: Array.isArray(attr.options) ? [...attr.options] : attr.options,
      inheritedFrom: { nodeId: typeId, attrId: attr.id },
    }));
}

/**
 * Attributes an element gets from its type AND from the types that type
 * specializes (Generalization), nearest first. An attribute the type defines
 * itself wins over one of the same name further up. Calculated values are
 * brought up to date for the element's own values.
 */
export function attributesForElementOfType(
  typeId: string,
  types: TypeWithAttributes[],
  parentMap: Map<string, Set<string>>,
): NodeAttribute[] {
  const byId = new Map(types.map((type) => [type.id, type]));
  const collected: NodeAttribute[] = [];
  const ids = new Set<string>();
  const names = new Set<string>();
  for (const ancestorId of Array.from(getTypeAncestors(typeId, parentMap))) {
    for (const attr of attributesFromType(ancestorId, byId.get(ancestorId)?.data?.attributes)) {
      const name = attr.name.trim().toLowerCase();
      if (ids.has(attr.id) || names.has(name)) continue;
      ids.add(attr.id);
      names.add(name);
      collected.push(attr);
    }
  }
  return recalculateDerivedAttributes(collected);
}

/**
 * The attributes of the type (and of the types it specializes) that an
 * element does not have yet, matched by id or by name (ignoring case), so an
 * attribute the element renamed or already defined itself is not offered again.
 */
export function missingTypeAttributes(
  elementAttributes: NodeAttribute[],
  typeId: string,
  types: TypeWithAttributes[],
  parentMap: Map<string, Set<string>>,
): NodeAttribute[] {
  return missingFrom(elementAttributes, attributesForElementOfType(typeId, types, parentMap));
}

/** Those of a type's attributes that an element does not have, as {@link missingTypeAttributes} matches them. */
export function missingFrom(elementAttributes: NodeAttribute[], typeAttributes: NodeAttribute[]): NodeAttribute[] {
  if (typeAttributes.length === 0) return [];
  const ids = new Set(elementAttributes.map((attr) => attr.id));
  const inheritedIds = new Set(elementAttributes.map((attr) => attr.inheritedFrom?.attrId).filter(Boolean));
  const names = new Set(elementAttributes.map((attr) => (attr.name ?? "").trim().toLowerCase()));
  return typeAttributes.filter(
    (attr) => !ids.has(attr.id) && !inheritedIds.has(attr.id) && !names.has(attr.name.trim().toLowerCase()),
  );
}

/** {@link attributesForElementOfType} for many elements: each type's attributes are worked out once. */
export function typeAttributesByType(types: TypeWithAttributes[], parentMap: Map<string, Set<string>>): (typeId: string) => NodeAttribute[] {
  const known = new Map<string, NodeAttribute[]>();
  return (typeId) => {
    let attributes = known.get(typeId);
    if (!attributes) known.set(typeId, (attributes = attributesForElementOfType(typeId, types, parentMap)));
    return attributes;
  };
}

/** An element's attributes with some of its type's added, and the formulas that read them calculated again. */
export const withAddedAttributes = (own: NodeAttribute[], added: NodeAttribute[]): NodeAttribute[] =>
  recalculateDerivedAttributes([...own, ...added.map((attr) => ({ ...attr }))]);

/** A relationship's attributes from its stored data; undefined when it has none. */
export function relationshipAttributesOf(data: unknown): NodeAttribute[] | undefined {
  const attributes = (data as { attributes?: unknown } | null | undefined)?.attributes;
  if (!Array.isArray(attributes)) return undefined;
  const valid = attributes.filter(
    (attr): attr is NodeAttribute => !!attr && typeof attr === "object" && typeof attr.id === "string" && typeof attr.name === "string",
  );
  return valid.length ? valid : undefined;
}

/** `{ attributes }` when a relationship's stored data has attributes, otherwise nothing: to spread into a summary of it. */
export function withRelationshipAttributes(data: unknown): { attributes?: NodeAttribute[] } {
  const attributes = relationshipAttributesOf(data);
  return attributes ? { attributes } : {};
}

/** A metamodel relationship as a model relationship made from it needs it: its id and the attributes it defines. */
export type RelationWithAttributes = { id: string; attributes?: NodeAttribute[] };

/**
 * Attributes a relationship gets from the metamodel relationship it is made
 * from: copies, as an element's from its type, that keep the definition's id
 * (so formulas that name it by id find it on every such relationship).
 */
export function attributesFromRelation(relation: RelationWithAttributes | undefined): NodeAttribute[] {
  if (!relation?.attributes?.length) return [];
  return recalculateDerivedAttributes(attributesFromType(relation.id, relation.attributes));
}

/** The attributes a metamodel relationship defines that a relationship made from it does not have (by id or name). */
export function missingRelationAttributes(
  relationshipAttributes: NodeAttribute[],
  relation: RelationWithAttributes | undefined,
): NodeAttribute[] {
  const ids = new Set(relationshipAttributes.map((attr) => attr.id));
  const inheritedIds = new Set(relationshipAttributes.map((attr) => attr.inheritedFrom?.attrId).filter(Boolean));
  const names = new Set(relationshipAttributes.map((attr) => attr.name.trim().toLowerCase()));
  return attributesFromRelation(relation).filter(
    (attr) => !ids.has(attr.id) && !inheritedIds.has(attr.id) && !names.has(attr.name.trim().toLowerCase()),
  );
}

/**
 * A relationship's attributes when it becomes another metamodel
 * relationship: the new one's, with the values already entered for the
 * same attribute (by id or name) kept, and the relationship's own attributes
 * (not copied from any metamodel relationship) kept as well.
 */
export function attributesForRelationChange(
  current: NodeAttribute[] | undefined,
  relation: RelationWithAttributes | undefined,
): NodeAttribute[] | undefined {
  const before = current ?? [];
  const fresh = attributesFromRelation(relation).map((attr) => {
    const previous = before.find(
      (candidate) => candidate.id === attr.id || candidate.name.trim().toLowerCase() === attr.name.trim().toLowerCase(),
    );
    return previous && previous.type === attr.type && attr.type !== "derived"
      ? { ...attr, value: previous.value, ...(previous.values && attr.per === previous.per ? { values: previous.values } : {}) }
      : attr;
  });
  const freshNames = new Set(fresh.map((attr) => attr.name.trim().toLowerCase()));
  const own = before.filter((attr) => !attr.inheritedFrom && !freshNames.has(attr.name.trim().toLowerCase()));
  const next = recalculateDerivedAttributes([...fresh, ...own]);
  return next.length ? next : undefined;
}

/**
 * The calculated attributes an element took from its type whose formula now
 * differs from the type's (#280): changed on purpose in the element, since
 * a type's change reaches every copy that still had its previous formula.
 * Each with the type's attribute, to go back to it.
 */
export function formulasOwnToElement(
  elementAttributes: NodeAttribute[],
  typeId: string,
  types: TypeWithAttributes[],
  parentMap: Map<string, Set<string>>,
): Array<{ attribute: NodeAttribute; typeAttribute: NodeAttribute }> {
  return withTypeAttributes(elementAttributes, typeId, types, parentMap).filter(
    ({ attribute, typeAttribute }) =>
      isCalculatedKind(attribute.type) &&
      // A type usually leaves its check open: each requirement then has its own.
      (attribute.type !== "check" || !!typeAttribute.formula?.trim()) &&
      (attribute.formula ?? "").trim() !== (typeAttribute.formula ?? "").trim(),
  );
}

/**
 * The attributes of an element whose range is not the one its type gives
 * them (#308): a change to the type's range does not reach these. An
 * attribute whose type gives no range simply has one of its own.
 */
export function rangesOwnToElement(
  elementAttributes: NodeAttribute[],
  typeId: string,
  types: TypeWithAttributes[],
  parentMap: Map<string, Set<string>>,
): Array<{ attribute: NodeAttribute; typeAttribute: NodeAttribute }> {
  return withTypeAttributes(elementAttributes, typeId, types, parentMap).filter(
    ({ attribute, typeAttribute }) => {
      if (!cleanRange(typeAttribute.range)) return false;
      if (!sameBounds(attribute.range, typeAttribute.range)) return true;
      const [own, given] = [rangeWithUnit(attribute)?.unit, rangeWithUnit(typeAttribute)?.unit];
      // The same numbers in another unit are another range (#621); without a unit there is none to compare.
      return !!own && !!given && own !== given;
    },
  );
}

/** Each attribute an element took from its type, of the same kind, with the type's. */
function withTypeAttributes(
  elementAttributes: NodeAttribute[],
  typeId: string,
  types: TypeWithAttributes[],
  parentMap: Map<string, Set<string>>,
): Array<{ attribute: NodeAttribute; typeAttribute: NodeAttribute }> {
  const byId = new Map(types.map((type) => [type.id, type]));
  const definitions = new Map<string, NodeAttribute>();
  for (const ancestorId of Array.from(getTypeAncestors(typeId, parentMap))) {
    for (const attr of attributesFromType(ancestorId, byId.get(ancestorId)?.data?.attributes)) {
      if (!definitions.has(attr.id)) definitions.set(attr.id, attr);
    }
  }
  return elementAttributes.flatMap((attribute) => {
    const typeAttribute = definitions.get(attribute.inheritedFrom?.attrId ?? attribute.id);
    return typeAttribute && typeAttribute.type === attribute.type ? [{ attribute, typeAttribute }] : [];
  });
}

const nameOf = (attribute: NodeAttribute) => (attribute.name ?? "").trim().toLowerCase();

/** The attribute of the type an element's attribute stands for: the one it was copied from, else the one of its name. */
export const definitionOf = (attribute: NodeAttribute, typeAttributes: NodeAttribute[]): NodeAttribute | undefined =>
  typeAttributes.find(({ id }) => id === (attribute.inheritedFrom?.attrId ?? attribute.id)) ??
  typeAttributes.find((candidate) => nameOf(candidate) !== "" && nameOf(candidate) === nameOf(attribute));

/** Number, Derived Formula, Related Formula and Stock: an element may enter what its type calculates, and the other way round (#640). */
export const isEnteredOrCalculated = (kind: string) => isNumericKind(kind);

/**
 * Whether an element's attribute is its type's (#640): the element then gives
 * its value, unit, range and formula, while its name, kind, description and
 * options are the metamodel's. One that already has another name or kind than
 * the type's is the element's own to edit.
 */
export function isDefinedByType(attribute: NodeAttribute, typeAttributes: NodeAttribute[]): boolean {
  const definition = definitionOf(attribute, typeAttributes);
  return (
    !!definition &&
    nameOf(definition) === nameOf(attribute) &&
    (definition.type === attribute.type || (isEnteredOrCalculated(definition.type) && isEnteredOrCalculated(attribute.type)))
  );
}

/**
 * The type's attribute, where it gives an entered value and the element has
 * another (#317): a change to the type's does not reach that one. Undefined
 * where both have the same, or the type leaves the value open.
 */
export function otherValueOfType(attribute: NodeAttribute, typeAttributes: NodeAttribute[]): NodeAttribute | undefined {
  const definition = definitionOf(attribute, typeAttributes);
  if (!definition || definition.type !== attribute.type || (definition.per ?? "") !== (attribute.per ?? "")) return undefined;
  const given = definition.per ? Object.values(entryValues(definition.values)) : [definition.value];
  if (!given.some((value) => value.trim() !== "") || (definition.type === "multiselect" && parseMultiselectValue(definition.value).length === 0)) return undefined;
  return hasTypeValue(attribute as unknown as StoredAttribute, definition as unknown as StoredAttribute) ? undefined : definition;
}

const optionsText = (attribute: NodeAttribute) => (attribute.type === "list" || attribute.type === "multiselect" ? JSON.stringify(attribute.options ?? []) : "");

export type OwnDefinition = { attribute: NodeAttribute; typeAttribute: NodeAttribute; differs: "name" | "kind" | "options" };

/** The attributes of an element that have another name, kind or options than its type gives them, each with what differs. */
export function definitionsOwnToElement(elementAttributes: NodeAttribute[], typeAttributes: NodeAttribute[]): OwnDefinition[] {
  return elementAttributes.flatMap((attribute): OwnDefinition[] => {
    const typeAttribute = definitionOf(attribute, typeAttributes);
    if (!typeAttribute) return [];
    if (typeAttribute.type !== attribute.type) return [{ attribute, typeAttribute, differs: "kind" }];
    if (nameOf(typeAttribute) !== nameOf(attribute)) return [{ attribute, typeAttribute, differs: "name" }];
    return optionsText(typeAttribute) !== optionsText(attribute) ? [{ attribute, typeAttribute, differs: "options" }] : [];
  });
}
