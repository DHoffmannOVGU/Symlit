/**
 * Related Formulas: attributes calculated over the elements an element is
 * related to, such as `sum([mass] of "consists of")`. Each formula looks one
 * step along its element's relationships. A roll-up over several levels comes
 * from formulas that read the related elements' own calculated attributes.
 *
 * Everything here works on a plain graph of elements and relationships, so
 * the editor (with unsaved changes) and the server (exports) calculate alike.
 */
import { TooMuchWorkError, unlessTooMuch, weightOf, Work } from "./calculation-work";
import { isCalculatedKind } from "./attribute-kinds";
import { rangeBound } from "./attribute-range";
import { parseMultiselectValue } from "./attribute-values";
import { findDivisor, NoDivisorError } from "./divisor";
import { leadsToPart, metaRelationIdOf, quantityLabel, relationshipQuantity } from "./relationships";
import { partRelationships, type InterfaceSource } from "./interface-relationships";
import { INTERFACE_KIND, interfaceTypeIds } from "./interfaces";
import { relationshipKey } from "./relationship-copies";
import { assertOrdered, compareValue, formulaNumberOf, NotComparableError, type ComparisonOperator } from "./value-comparison";
import {
  ABOVE_OUTSIDE,
  forEntry,
  frameReferences,
  literalValue,
  namedSelectors,
  pathsReadingInstances,
  pickedEntries,
  printExpression,
  readFormula,
  readOptionsOf,
  scopedReferences,
  takesList,
  wantedEntry,
  type AggregateExpr,
  type CallExpr,
  type CompareExpr,
  type ElementField,
  type Expr,
  type StockExpr,
  type TimeExpr,
  type FieldExpr,
  type NamedSelector,
  type PathExpr,
  type QuantifiedExpr,
  type ReferenceExpr,
  type ScopedReference,
  type ShareExpr,
} from "./expression";
import {
  aggregateValues,
  DifferingValuesError,
  evaluateFormula,
  formatFormulaValue,
  FormulaDate,
  FormulaGapError,
  DivisionByZeroError,
  FormulaPendingError,
  type FormulaScope,
  type FormulaValue,
  isEmptyValue,
  isFormulaPending,
  UnusableValueError,
  numberOf,
  operatorTakesNoValue,
  type ConditionOperator,
  type RelatedSelector,
} from "./formula";
import { solveLinear, spectralRadius } from "./loop-solver";
import { checkValue, evaluateCheck, type CheckRelationship } from "./requirement-check";
import { unitsFor, unitWritten } from "./formula-units";
import { convertedValue, type Unit } from "./unit-algebra";
import { type TimeProblem, between, followOverTime, settle, TimeSolverError, type TimePoint } from "./time-solver";
import { secondsOf, timeText, type TimeUnit } from "./time-units";
import { getTypeAncestors, typeParentMap } from "./metamodel-inheritance";
import { isTypeLevelRelationType } from "./metamodel-setup";
import { EQUIVALENCE_EDGE_TYPE, readCorrespondences, type AttributeCorrespondence } from "./equivalence";
import { sameAsOf, withSameAs, type SameAs } from "./same-as";
import { ENTRY_REFERENCE_PREFIX, entryNamed, foldedAttributes, isPerEntry, ListEntryError, pickEntry, unfoldAttributes, unfoldGraph, withCalculated, type UnfoldedFrom, type ValueList, type WantedEntry } from "./value-lists";

export interface GraphAttribute {
  id: string;
  name: string;
  type?: string;
  value?: unknown;
  formula?: string;
  /** The unit its values are in, as entered ("kWh"); see shared/unit-algebra.ts. */
  unit?: string;
  /** On a Number: its lowest and highest value, read by lowest() and highest() (shared/attribute-range.ts). */
  range?: unknown;
  /** The list it has a value for each entry of (its id), and those values by the entry's id; see shared/value-lists.ts. */
  per?: string;
  values?: unknown;
  /** On a Check: the relationship that leads to the elements it is read on; see shared/requirement-check.ts. */
  checks?: CheckRelationship;
  /** Unfolded for calculating: which attribute, and which entry of its list, it is. */
  of?: UnfoldedFrom;
  /** A rule reads it, but the element has none like it, and why (see asRuleSeesIt): it has no value, which is not "empty". */
  absent?: string;
}

export interface GraphElement {
  id: string;
  name: string;
  description?: string;
  /** The name of the element's type, as a `where type = "…"` compares it. */
  type: string;
  /** The id of the element's type (in a model); a type in a metamodel is its own. */
  typeId?: string;
  /** What kind of element it is on the canvas (part, port, …). */
  kind?: string;
  attributes: GraphAttribute[];
}

/** Prefix of a type stored by id: `type = "type:<type>"`, the type as a rule's target names it. */
export const TYPE_REFERENCE_PREFIX = "type:";

/** Which types specialize which (Generalization): a type id → the ids of its direct supertypes. */
export type TypeParents = ReadonlyMap<string, ReadonlySet<string>>;

/** The names of the metamodels' types: a type id → its name. */
export type TypeNames = ReadonlyMap<string, string>;

/** The element's type and every type it specializes, through Generalization. */
export function typesOf(element: Pick<GraphElement, "id" | "typeId">, parents?: TypeParents): Set<string> {
  const own = element.typeId ?? element.id;
  if (!parents || parents.size === 0) return new Set([own]);
  return getTypeAncestors(own, parents as Map<string, Set<string>>);
}

/**
 * Whether an element is of a type as a rule's target names it: `node:<id>`
 * (a type of a metamodel, or the element itself), a type id, or a kind.
 * With `parents`, an element of a subtype is of its supertypes too: a rule
 * `for Offshore platform` also looks at an Offshore substation that
 * specializes it.
 */
export function isOfTargetType(
  element: Pick<GraphElement, "id" | "type" | "typeId" | "kind">,
  target: string,
  parents?: TypeParents,
  typeNames?: TypeNames,
): boolean {
  if (!target || target === "all") return true;
  if (target.startsWith("node:")) {
    const id = target.slice("node:".length);
    return element.id === id || element.typeId === id || typesOf(element, parents).has(id);
  }
  if (element.type === target || element.typeId === target) return true;
  if (!element.typeId) return false;
  const types = typesOf(element, parents);
  // A type named by its name (a project file, an older rule): its subtypes too, as by id.
  return types.has(target) || namesOf(types, typeNames).has(normalName(target));
}

/** A type's name as a rule compares it: trimmed, ignoring case. */
const normalName = (name: string) => name.trim().toLocaleLowerCase();

/** The names of these types, where known. */
function namesOf(types: Set<string>, typeNames?: TypeNames): Set<string> {
  const names = new Set<string>();
  if (!typeNames) return names;
  types.forEach((id) => {
    const name = typeNames.get(id);
    if (name?.trim()) names.add(normalName(name));
  });
  return names;
}

/**
 * How `type` compares in a condition: with a type stored by id
 * (`"type:<type>"`), or with a name, which is the type's name, its id or the
 * element's kind.
 */
export function typeMatches(
  element: Pick<GraphElement, "id" | "type" | "typeId" | "kind">,
  operator: ComparisonOperator,
  value: string,
  parents?: TypeParents,
  typeNames?: TypeNames,
): boolean {
  const trimmed = value.trim();
  if (trimmed.startsWith(TYPE_REFERENCE_PREFIX)) {
    const matches = isOfTargetType(element, trimmed.slice(TYPE_REFERENCE_PREFIX.length), parents, typeNames);
    if (operator === "equals") return matches;
    if (operator === "not-equals") return !matches;
    return compareValue(element.type, operator, value);
  }
  // The names of the types it specializes count too: `type = "Zone"` holds for a Majors zone.
  const supertypeNames = element.typeId && typeNames ? Array.from(namesOf(typesOf(element, parents), typeNames)) : [];
  const names = [element.type, element.typeId ?? "", element.kind ?? "", ...supertypeNames].filter(Boolean);
  if (operator === "equals") return names.some((name) => compareValue(name, "equals", value));
  if (operator === "not-equals") return !names.some((name) => compareValue(name, "equals", value));
  return compareValue(element.type, operator, value);
}

export interface GraphRelationship {
  /** The relationship's own id. */
  id?: string;
  /** Which relationship it is: copies shown in several diagrams share it (#130). */
  key?: string;
  source: string;
  target: string;
  /** The relationship's name (its label); empty when it has none. */
  name: string;
  /** association, composition, generalization, … */
  kind?: string;
  /**
   * The metamodel relationship it was made from (that relationship's id).
   * Recorded when Symlit's suggestion is used; worked out for older ones.
   */
  relationId?: string;
  /**
   * The relationship's own attributes (a model relationship's values, or a
   * metamodel relationship's definitions), such as the cost of a link.
   */
  attributes?: GraphAttribute[];
  /** On a metamodel's Same as: which attributes of its two types correspond. */
  correspondences?: AttributeCorrespondence[];
}

/**
 * A related element as an aggregate or a rule sees it: with the relationship
 * that reaches it (`via`), whose attributes it can read as well. The
 * element's own attribute comes first; the relationship's is read when the
 * element has no attribute of that name (or id).
 */
export interface RelatedElement extends GraphElement {
  via?: GraphElement;
}

/** A relationship a metamodel defines, between two types. */
export interface MetaRelation {
  /** As the editor knows it: the metamodel edge's id, or `mm:<metamodel>:<diagram>:<edge id>`. */
  id: string;
  label?: string;
  edgeType: string;
  sourceTypeId: string;
  targetTypeId: string;
  /** On a Same as: which attributes of its two types correspond. */
  correspondences?: AttributeCorrespondence[];
}

/** Prefix of a selector stored by the metamodel relationship's id: `of "rel:<id>"`. */
export const RELATIONSHIP_REFERENCE_PREFIX = "rel:";

export { metaRelationIdOf };

const storedRelationId = (relationship: string | null) =>
  relationship?.trim().startsWith(RELATIONSHIP_REFERENCE_PREFIX)
    ? relationship.trim().slice(RELATIONSHIP_REFERENCE_PREFIX.length)
    : null;

/** Whether a relationship is one a selector names: by its metamodel relationship's id, or by name. */
export function selectorMatches(relationship: GraphRelationship, selected: string | null): boolean {
  if (selected === null) return true;
  const id = storedRelationId(selected);
  if (id !== null) return relationship.relationId === id;
  return relationship.name.trim().toLowerCase() === selected.trim().toLowerCase();
}

/**
 * The metamodel relationship a model relationship stands for, worked out as
 * validation does: same name and kind, between the relationship's types or
 * types they specialize. Undefined when none or several fit.
 */
export function deriveRelationId(
  relationship: GraphRelationship,
  sourceTypeId: string | undefined,
  targetTypeId: string | undefined,
  relations: MetaRelation[],
  parentMap: Map<string, Set<string>>,
): string | undefined {
  if (!sourceTypeId || !targetTypeId) return undefined;
  const sources = getTypeAncestors(sourceTypeId, parentMap);
  const targets = getTypeAncestors(targetTypeId, parentMap);
  const fitting = relations.filter(
    (relation) =>
      !isTypeLevelRelationType(relation.edgeType) &&
      (relation.label ?? "").trim() === relationship.name.trim() &&
      (!relationship.kind || relation.edgeType === relationship.kind) &&
      sources.has(relation.sourceTypeId) &&
      targets.has(relation.targetTypeId),
  );
  const ids = new Set(fitting.map((relation) => metaRelationIdOf(relation.id)));
  return ids.size === 1 ? Array.from(ids)[0] : undefined;
}

/**
 * The graph with every relationship's metamodel relationship filled in
 * where it can be worked out. In a metamodel, a relationship between types is
 * itself the metamodel relationship. With the metamodels' `lists`, attributes
 * that have a value for each entry of one are unfolded (shared/value-lists.ts).
 */
export function linkRelationships<G extends RelatedGraph>(
  folded: G,
  relations: MetaRelation[],
  parentMap: Map<string, Set<string>>,
  typeNames?: TypeNames,
  sameAs?: SameAs[],
  lists?: ValueList[],
  interfaceTypes?: ReadonlySet<string>,
): G {
  const graph = unfoldGraph(folded, lists);
  const interfaced = interfaceTypes && !graph.interfaceTypes ? { ...graph, interfaceTypes } : graph;
  const named = typeNames && typeNames.size > 0 && !interfaced.typeNames ? { ...interfaced, typeNames } : interfaced;
  const fitting = withSameAs(parentMap, sameAs);
  const withParents: G =
    fitting.size > 0 && !named.typeParents
      ? { ...named, typeParents: fitting, ...(sameAs?.length ? { sameAs, generalizations: parentMap } : {}) }
      : named;
  if (relations.length === 0) return withParents;
  const ownIds = new Set(relations.map((relation) => metaRelationIdOf(relation.id)));
  const typeOf = new Map(graph.elements.map((element) => [element.id, element.typeId ?? element.id]));
  return {
    ...withParents,
    relationships: graph.relationships.map((relationship) => {
      if (relationship.relationId) return relationship;
      if (relationship.id && ownIds.has(relationship.id)) return { ...relationship, relationId: relationship.id };
      const derive = (parents: Map<string, Set<string>>) =>
        deriveRelationId(relationship, typeOf.get(relationship.source), typeOf.get(relationship.target), relations, parents);
      // One its types define, or else one of the types they are Same as (#381).
      const relationId = derive(parentMap) ?? (fitting === parentMap ? undefined : derive(fitting));
      return relationId ? { ...relationship, relationId } : relationship;
    }),
  };
}

/** A project's elements and the relationships of all its diagrams. */
export interface RelatedGraph {
  elements: GraphElement[];
  relationships: GraphRelationship[];
  /**
   * Which types specialize which, from the metamodels: rules for a type, and
   * `type = "type:…"`, then take in elements of its subtypes, and of the
   * types that are Same as them.
   */
  typeParents?: TypeParents;
  /** With Same as: which they are, and `typeParents` without them. */
  sameAs?: SameAs[];
  generalizations?: TypeParents;
  /** The types' names, so that a rule naming a type by name takes in its subtypes too. */
  typeNames?: TypeNames;
  /** The metamodels' types whose elements are interfaces (#217): what one is related to, the part that has it is too. */
  interfaceTypes?: ReadonlySet<string>;
  /** The model's balance spaces: which stocks are followed, and over what time (shared/balance-spaces.ts). */
  spaces?: GraphSpace[];
}

const BUILT_IN_INTERFACES = interfaceTypeIds([]);

/** Which of a graph's elements are interfaces; in a metamodel, which of its types. */
export function interfacesIn({ elements, interfaceTypes = BUILT_IN_INTERFACES, generalizations, typeParents }: Omit<RelatedGraph, "relationships">): InterfaceSource {
  const types = new Set(elements.filter(({ kind }) => kind === INTERFACE_KIND).map(({ id }) => id));
  const ids = new Set(elements.filter(({ typeId }) => typeId !== undefined && interfaceTypes.has(typeId)).map(({ id }) => id));
  return { isInterface: (id) => types.has(id) || ids.has(id), ...(types.size > 0 ? { types: (generalizations ?? typeParents ?? new Map()) as Map<string, Set<string>> } : {}) };
}

/** A graph's relationships, and those its parts have by their interfaces, each once. */
export function withPartRelationships(graph: RelatedGraph): GraphRelationship[] {
  const added = new Map<string, GraphRelationship>();
  partRelationships(graph.relationships, interfacesIn(graph)).forEach(({ relationship }, index) => {
    added.set([relationship.key ?? relationship.id ?? index, relationship.source, relationship.target].join("\u0000"), relationship);
  });
  return added.size === 0 ? graph.relationships : [...graph.relationships, ...Array.from(added.values())];
}

/** The metamodel's relationships, and those its types have by their interfaces: what an element of a type can be related by. */
export function withPartRelations(relations: MetaRelation[], interfaceTypes: ReadonlySet<string> | undefined, types: Map<string, Set<string>>): MetaRelation[] {
  if (!interfaceTypes) return relations;
  const ends = relations.map((relation) => ({ relation, source: relation.sourceTypeId, target: relation.targetTypeId, kind: relation.edgeType }));
  const added = partRelationships(ends, { isInterface: (id) => interfaceTypes.has(id), types });
  return [...relations, ...added.map(({ relationship: { relation, source, target } }) => ({ ...relation, sourceTypeId: source, targetTypeId: target }))];
}

/** A balance space as the calculation sees it. Without `time`, its stocks are at rest. */
export interface GraphSpace {
  id: string;
  name: string;
  members: readonly string[];
  time?: SpaceTime;
}

/** The time a balance space is looked at over: a span, shown in steps, both in `unit`. */
export interface SpaceTime {
  span: number;
  step: number;
  unit: TimeUnit;
}

/** The kinds of attribute whose value is calculated, not entered. */
export const isCalculatedAttribute = (attribute: { type?: string }) =>
  isCalculatedKind(attribute.type);

/** An attribute's name as its formula was given: of one unfolded over a list, without the entry. */
export const nameAsWritten = (attribute: Pick<GraphAttribute, "name" | "of">) => attribute.of?.name ?? attribute.name;

const ATTRIBUTE_REFERENCE_PREFIX = "attr:";

/** The attributes a formula of `currentAttributeId` can read: not itself, except that how a Stock changes can depend on what it holds. */
const readableFrom = <A extends GraphAttribute>(attributes: A[], currentAttributeId?: string): A[] =>
  attributes.filter((candidate) => candidate.id !== currentAttributeId || candidate.type === "stock");

/** Whether a reference names one of these attributes (by stored id or by name), never the formula's own. */
export function namesAnAttribute(reference: string, attributes: GraphAttribute[], currentAttributeId?: string): boolean {
  const trimmed = reference.trim();
  const candidates = readableFrom(attributes, currentAttributeId);
  if (trimmed.startsWith(ATTRIBUTE_REFERENCE_PREFIX)) {
    const id = trimmed.slice(ATTRIBUTE_REFERENCE_PREFIX.length);
    return candidates.some((candidate) => candidate.id === id || candidate.of?.id === id);
  }
  const key = trimmed.toLowerCase();
  return candidates.some((candidate) => candidate.name.trim().toLowerCase() === key || candidate.of?.name.trim().toLowerCase() === key);
}

/** Why `source [x]` or `target [x]` has no meaning in an element's formula or rule. */
export const ENDS_OUTSIDE = "source and target are the ends of a relationship, so only a relationship's formula can read them. An element reads related elements, as in sum([mass] of \"consists of\").";
/** Why `link [x]` has no meaning outside an aggregate. */
export const LINK_OUTSIDE = 'link [x] reads the relationship to a related element, so it belongs inside an aggregate, as in sum(link [quantity] * [mass] of "consists of").';

/**
 * What `above [x]` names in a sheet's row (#342): the attribute of the nearest
 * level above that has it, itself or on the relationship that leads to it, as
 * a column of that level reads it. An empty value there stays empty.
 */
function resolveAbove(name: string, above: readonly RelatedElement[] | undefined, wanted?: WantedEntry): { owner: GraphElement; attribute: GraphAttribute } {
  if (!above) throw new Error(ABOVE_OUTSIDE);
  if (above.length === 0) throw new Error(`above [${name}] stands in the first level's column: there is no level above it.`);
  const level = above.find((element) => namesAnAttribute(name, element.attributes) || (element.via && namesAnAttribute(name, element.via.attributes)));
  if (!level) throw new Error(`No level above has an attribute "${name}".`);
  return resolveRelatedAttribute(name, level, wanted);
}

/** Whether a reference inside an aggregate is about the related element or the relationship to it. */
const aboutRelated = (reference: ReferenceExpr) => reference.scope === "focus" || reference.scope === "link";

/** A relationship as an element whose attributes a related element can read (`RelatedElement.via`). */
function linkElementOf(relationship: GraphRelationship): GraphElement {
  const name = relationship.name.trim();
  return {
    id: `link:${relationship.id ?? `${relationship.source}\u0000${relationship.target}\u0000${name.toLowerCase()}`}`,
    name: name ? `the "${name}" relationship` : "a relationship",
    type: "",
    kind: "relationship",
    attributes: relationship.attributes ?? [],
  };
}

/** What `list` and `only` can read of a related element besides its attributes (#189). */
export const ELEMENT_FIELDS = ["name", "type", "description"] as const;

/** Whether a reference in an aggregate may stand for the related element's name, type or description. */
function readsElementField(reference: string, within: PathExpr): boolean {
  return (
    within.kind === "aggregate" &&
    (within.fn === "list" || within.fn === "only") &&
    (ELEMENT_FIELDS as readonly string[]).includes(reference.trim().toLowerCase())
  );
}

/**
 * A related element's name, type or description, as `list([name] of …)` and
 * `only([type] of …)` read it: null when the reference names none of them,
 * or when the element (or the relationship reaching it) has an attribute of
 * that name, which comes first.
 */
export function elementFieldValue(reference: string, candidate: RelatedElement): string | null {
  const key = reference.trim().toLowerCase();
  if (!(ELEMENT_FIELDS as readonly string[]).includes(key)) return null;
  if (namesAnAttribute(reference, candidate.attributes) || (candidate.via && namesAnAttribute(reference, candidate.via.attributes))) {
    return null;
  }
  const value = key === "name" ? candidate.name : key === "type" ? candidate.type : candidate.description;
  return (value ?? "").trim();
}

/**
 * The attribute a reference names on a related element: its own, or else
 * the relationship's that reaches it. Throws as resolveAttributeReference does.
 */
export function resolveRelatedAttribute(
  reference: string,
  candidate: RelatedElement,
  wanted?: WantedEntry,
): { owner: GraphElement; attribute: GraphAttribute } {
  const via = candidate.via;
  if (via && !namesAnAttribute(reference, candidate.attributes) && namesAnAttribute(reference, via.attributes)) {
    return { owner: via, attribute: resolveAttributeReference(reference, via.attributes, undefined, wanted) };
  }
  return { owner: candidate, attribute: resolveAttributeReference(reference, candidate.attributes, undefined, wanted) };
}

/**
 * The attribute a formula's reference names: by its stored id
 * (`attr:<id>`) or by its name, never the attribute the formula belongs to.
 * Of one that was unfolded over a list, the entry `wanted`: without it, or
 * when it is not there, a ListEntryError.
 */
export function resolveAttributeReference<A extends GraphAttribute>(
  reference: string,
  attributes: A[],
  currentAttributeId?: string,
  wanted?: WantedEntry,
): A {
  const trimmed = reference.trim();
  const candidates = readableFrom(attributes, currentAttributeId);
  /** Among these, one attribute as it is, or one that was unfolded: the entry asked for. */
  const taken = (found: A): A => {
    if (found.of || isPerEntry(found) || !wanted || wanted === "any" || !("picked" in wanted)) return found;
    throw new ListEntryError(`"${found.name}" has one value, not one for each entry of a list: leave out for "${wanted.picked}".`);
  };
  if (trimmed.startsWith(ATTRIBUTE_REFERENCE_PREFIX)) {
    const id = trimmed.slice(ATTRIBUTE_REFERENCE_PREFIX.length);
    const found = candidates.find((candidate) => candidate.id === id);
    if (found) return taken(found);
    const unfolded = candidates.filter((candidate) => candidate.of?.id === id);
    if (unfolded.length === 0) throw new Error("Referenced attribute no longer exists.");
    return pickEntry(unfolded, wanted);
  }
  const key = trimmed.toLowerCase();
  const named = candidates.filter((candidate) => candidate.name.trim().toLowerCase() === key);
  const unfolded = candidates.filter((candidate) => candidate.of?.name.trim().toLowerCase() === key);
  if (named.length + new Set(unfolded.map((candidate) => candidate.of!.id)).size > 1) throw new Error(`Attribute reference "${trimmed}" is ambiguous.`);
  if (named.length > 0) return taken(named[0]);
  if (unfolded.length === 0) throw new Error(`Unknown attribute "${trimmed}".`);
  return pickEntry(unfolded, wanted);
}

/**
 * What is wrong with how a formula, only defined here, reads attributes with a
 * value for each entry of a list (#473); null when nothing is. `attributes`
 * are those of its own element.
 */
export function listFormulaError(attribute: GraphAttribute, attributes: GraphAttribute[], lists: ValueList[]): string | null {
  const element: GraphElement = { id: "self", name: "", type: "", attributes: unfoldAttributes(attributes, lists) };
  if (!element.attributes.some(({ of }) => of)) return null;
  const calculated = element.attributes.find(({ id, of }) => id === attribute.id || of?.id === attribute.id) ?? attribute;
  try {
    new RelatedCalculator({ elements: [element], relationships: [] }).assertNames(element, calculated, readFormula(attribute.formula ?? "", readOptionsOf(attribute.type)));
    return null;
  } catch (error) {
    return error instanceof ListEntryError ? error.message : null;
  }
}

/** A calculated number as it is shown and stored: no trailing float noise. */
export const formatCalculatedValue = (value: FormulaValue) => formatFormulaValue(value);

/**
 * An entered or stored value as a formula reads it: a date attribute's value
 * as a date; a stored calculated value as the date, number or text it shows
 * (#165, #168); anything else as a number (NaN when it is none).
 */
export function storedFormulaValue(raw: string, type?: string): FormulaValue {
  // A Lookup table attribute's text, for lookup and interpolate to read (#222).
  if (type === "table") return raw;
  if (type === "date") {
    const days = formulaNumberOf(raw, "date");
    return Number.isFinite(days) ? new FormulaDate(days) : Number.NaN;
  }
  if (type === "derived" || type === "related" || type === "check") {
    const number = Number(raw);
    if (Number.isFinite(number)) return number;
    const days = formulaNumberOf(raw, "date");
    return Number.isFinite(days) ? new FormulaDate(days) : raw;
  }
  return formulaNumberOf(raw, type);
}

/** What one aggregate of a formula looked at, for the editor to show. */
export interface AggregateExplanation {
  /** The related elements it counted or took values from. */
  used: string[];
  /** Related elements a `where` left out. */
  leftOut: number;
  /** Related elements without the attribute it adds up. */
  without: number;
  /** A quantity that `instances` leaves out, in words (#656). */
  uncounted?: string;
  /** For `share` (#209): the routes it followed, those that count most first. */
  routes?: RouteExplanation;
}

/** What `instances` leaves out, and what to do about it. */
export const uncountedText = ({ quantity, whole, part, kind }: { quantity: number; whole: string; part: string; kind: string }) =>
  `${quantityLabel(quantity)} from ${whole} to ${part} is not counted, because the relationship is ${/^[aeiou]/.test(kind) ? "an" : "a"} ${kind}. If ${part} is a part of ${whole}, make it a composition`;

/** One route `share` followed: the elements on it, its total, and how much it counts (0 to 1). */
export interface ExplainedRoute {
  steps: string[];
  total: number;
  share: number;
  meets: boolean;
}

export interface RouteExplanation {
  /** The routes that count most, at most ROUTES_SHOWN. */
  listed: ExplainedRoute[];
  /** How many routes there are in all. */
  count: number;
  /** How many of them meet the comparison. */
  meeting: number;
  /** What was cut off round a loop, as a share of everything (0 to 1). */
  cutOff: number;
}

/** How the reason ends why a Stock has no value: the panel offers a balance space then (#552). */
export const NO_BALANCE_SPACE = "is in no balance space.";

/** How many routes an explanation lists. */
export const ROUTES_SHOWN = 12;
/** A route round a loop is followed until it counts for less than this. */
const ROUTE_CUT_OFF = 1e-7;
/** Above this many steps over all routes, a share is not calculated. */
const ROUTE_STEP_LIMIT = 200_000;
/** A route longer than this is taken to go round for ever. */
const ROUTE_LENGTH_LIMIT = 2_000;

export interface CalculationResult {
  value: FormulaValue | null;
  /**
   * Why there is no value: a mistake (error) or something still missing (pending).
   * `inputs`: the formula is written correctly, but its inputs have no order (#468).
   */
  problem: { message: string; pending: boolean; inputs?: boolean } | null;
  explanations: AggregateExplanation[];
}

type Memo = ({ value: FormulaValue } | { error: unknown }) & {
  /** The moments (see Moment) the value was read at, a bit for each; 0 or left out when it is the same at all times. */
  reads?: number;
  /** What of a followed state it was calculated from (see FollowedState). */
  on?: bigint;
};

/**
 * A state the stocks are in while formulas are calculated: a trial of the
 * solver, or a moment of a balance space's span. What is calculated from it
 * is remembered with it and dropped when it changes; what does not depend on
 * it is calculated once for all moments.
 */
interface Moment {
  /** The span it is a moment of; null for stocks at rest. */
  clock: Clock | null;
  /** Seconds from the start of the span. */
  time: number;
  /** Just before the moment, where a comparison with the time turns (`time < 6` at 6). */
  before: boolean;
  /** The stocks' amounts, by the key of the attribute. */
  stocks: Map<string, number>;
  /** While the stocks' starts are worked out: how to find one that another start reads. */
  start?: (key: string) => number | undefined;
  /** How fast the stocks change, a second, by the key of the attribute; at the points of a followed span. */
  rates?: Map<string, number>;
  memo: Map<string, Memo>;
  failed: Map<string, CircularFormulaError>;
  state?: FollowedState;
}

/**
 * Which part of a followed state each remembered value was calculated from:
 * a bit for each stock and one for the time. The solver asks for the rates
 * again and again with one amount moved a little, and only what was
 * calculated from that amount is calculated again (#593). What is not known
 * to depend on certain stocks only is taken to depend on everything.
 */
interface FollowedState {
  bitOf: Map<string, bigint>;
  time: bigint;
  /** The remembered values, by what they were calculated from. */
  keys: Map<bigint, string[]>;
}

/** Every bit of a FollowedState, however many stocks it has. */
const EVERYTHING = -1n;

/** The bit for a value read at the end of a span by what is outside any moment of it. */
const AT_END = 1 << 30;
/** The bit for a value that failed because it reads a stock of a space with another time span. */
const OTHER_SPAN = 1 << 29;
/** The bit for a value that reads the time, or a stock of the very spaces whose moment is looked at. */
const OWN_SPAN = 1 << 28;

/** Balance spaces that are followed together: one, or several that read each other and have the same time span. */
interface Clock {
  spaces: Array<GraphSpace & { time: SpaceTime }>;
  unit: TimeUnit;
  span: number;
  step: number;
}

interface StockPlace {
  key: string;
  element: GraphElement;
  attribute: GraphAttribute;
}

/** A balance space's stocks followed over its span. */
interface Followed {
  clock: Clock;
  stocks: StockPlace[];
  points: TimePoint[];
  moments: Array<Moment | undefined>;
}

const contentOf = (attribute: GraphAttribute) =>
  isCalculatedAttribute(attribute) ? { ...attribute, value: undefined } : attribute;

/** The spans followed last, by all they depend on (see `fingerprint`). */
const rememberedRuns = new Map<string, TimePoint[]>();
const REMEMBERED_RUNS = 8;
function rememberRun(key: string, points: TimePoint[]) {
  rememberedRuns.set(key, points);
  for (const oldest of Array.from(rememberedRuns.keys()).slice(0, rememberedRuns.size - REMEMBERED_RUNS)) rememberedRuns.delete(oldest);
}

/** A value at a moment of a span; null where it cannot be calculated. */
export interface CurvePoint {
  /** In the curve's unit of time. */
  time: number;
  value: number | null;
}

/** Why the stocks of a balance space have no values. */
export interface SpaceProblem {
  spaceId: string;
  space: string;
  message: string;
}

/** A calculated attribute of an element. */
export interface FormulaPlace {
  elementId: string;
  attributeId: string;
}

/**
 * Formulas that depend on each other in a loop (a rework path that feeds
 * back): none of them can be calculated, nor anything that depends on them.
 * `loop` is the attributes in the loop, in the order they depend on each other.
 */
export class CircularFormulaError extends Error {
  constructor(
    message: string,
    readonly loop: FormulaPlace[],
  ) {
    super(message);
    this.name = "CircularFormulaError";
  }
}

/** A calculated attribute that cannot be calculated because of a loop of formulas. */
/**
 * A number attribute holding something that is not a number ("78 Ah"):
 * every formula built on it cannot be calculated. `place` is the attribute.
 */
export class NotANumberError extends Error {
  constructor(
    message: string,
    readonly place: FormulaPlace,
  ) {
    super(message);
    this.name = "NotANumberError";
  }
}

/** The quoted text of a value that is not a number, shortened for a message. */
const quotedValue = (raw: string) => `"${raw.length > 40 ? `${raw.slice(0, 37)}...` : raw}"`;

/** Throws NotANumberError when an entered number or date attribute holds a text that is not one. */
function assertNumberOrEmpty(attribute: GraphAttribute, element: GraphElement): void {
  if (attribute.type !== "number" && attribute.type !== "date") return;
  const raw = attribute.value == null ? "" : String(attribute.value).trim();
  if (raw === "" || Number.isFinite(formulaNumberOf(raw, attribute.type))) return;
  throw new NotANumberError(
    `"${attribute.name}" of ${element.name || "an element"} holds ${quotedValue(raw)}, which is not ${attribute.type === "date" ? "a date" : "a number"}.`,
    { elementId: element.id, attributeId: attribute.id },
  );
}

export interface FormulaLoopProblem extends FormulaPlace {
  attributeName: string;
  /** Whether the attribute is in the loop itself, or depends on one. */
  inLoop: boolean;
  message: string;
  /**
   * A value in a loop of formulas that is empty because the loop waits for a
   * value (an input with none, an aggregate over nothing): which loop (`id`,
   * the same for its values), what it waits for, and the loop as text.
   */
  waitingLoop?: { id: number; waitsFor: string[]; path: string };
}

/**
 * While Validate looks for loops that an empty value hides (#63): the values
 * taken as 0 to get round the loop, and the loops met.
 */
interface LoopProbe {
  waits: string[];
  loops: Array<{ places: FormulaPlace[]; labels: string[] }>;
}

/**
 * Where an expression is calculated: the element `[x]` reads (`focus`), and
 * the element the formula or rule belongs to (`own`), which `own [x]` reads
 * from anywhere. They are the same until an aggregate, a share or a phrase
 * looks at a related element.
 */
interface Frame {
  focus: RelatedElement;
  own: GraphElement;
  /** The frame looks at the formula's or rule's own element, not at a related one. */
  top: boolean;
  /** The attribute being calculated, which no reference names. */
  exclude?: string;
  /**
   * How a related element's value is taken by an aggregate: one that cannot
   * be calculated is a gap (#279), and `list` and `only` take texts as they
   * are entered (`text`).
   */
  reads?: "taken" | "text";
  /** What the aggregates of the attribute being explained looked at. */
  explanations?: AggregateExplanation[] | null;
}

/** Entered kinds whose value is a text, which lookup looks up as it is (#705). */
const TEXT_KINDS: ReadonlySet<string | undefined> = new Set(["string", "list", "boolean"]);

/** What a reference names: an attribute, or for list and only a related element's name, type or description. */
type Resolved = { owner: GraphElement; attribute: GraphAttribute } | { field: string };
type Resolutions = Map<ReferenceExpr, Resolved>;

/** Whether an expression reads the time itself, not through an attribute. */
function readsTime(node: Expr): boolean {
  switch (node.kind) {
    case "time":
      return true;
    case "negate":
      return readsTime(node.operand);
    case "binary":
      return readsTime(node.left) || readsTime(node.right);
    case "call":
      return node.args.some(readsTime);
    default:
      return false;
  }
}

/** A related element does not have an attribute that is read of it. */
class NotThereError extends Error {}

/**
 * Calculates something of a related element. That it has no value is a gap,
 * not "nothing to take": the element is there (#279).
 */
function ofRelated<T>(element: GraphElement, calculate: () => T): T {
  try {
    return calculate();
  } catch (error) {
    if (!isEmptyValue(error)) throw error;
    const { message } = error as Error;
    const name = element.name || "a related element";
    throw new FormulaGapError(message.includes(name) ? message : `${name} cannot be taken: ${message}`);
  }
}

/**
 * Whether a condition holds. Undefined: it cannot be said, because a value it
 * needs cannot be calculated (#456). `not` leaves that as it is, and a side of
 * an `and` or `or` that decides the result makes up for it. Only a rule gets
 * this answer: in a formula the error is thrown.
 */
export type Verdict = boolean | undefined;

/** A side of a comparison that is a value as entered, not a calculation. */
type Plain = { kind: "literal"; value: string } | { kind: "field"; node: FieldExpr } | { kind: "attribute"; reference: ReferenceExpr };

const plainOf = (operand: Expr): Plain | null => {
  const literal = literalValue(operand);
  if (literal !== null) return { kind: "literal", value: literal };
  if (operand.kind === "field") return { kind: "field", node: operand };
  if (operand.kind === "reference") return { kind: "attribute", reference: operand };
  return null;
};

const MIRRORED: Partial<Record<ComparisonOperator, ComparisonOperator>> = {
  "less-than": "greater-than",
  "greater-than": "less-than",
  "less-than-or-equal": "greater-than-or-equal",
  "greater-than-or-equal": "less-than-or-equal",
};

export const SIZE_OPERATORS: ReadonlySet<ComparisonOperator> = new Set(["less-than", "less-than-or-equal", "greater-than", "greater-than-or-equal"]);

/** An element's name, type or description, as it is. */
const fieldText = (element: GraphElement, field: ElementField) =>
  field === "name" ? element.name : field === "type" ? element.type : (element.description ?? "");

/** `compareValue` for a condition: throws NotComparableError when < or > stands between values without an order (#468). */
function compareInCondition(value: unknown, operator: ComparisonOperator, expected: string | undefined, type?: string): boolean {
  if (SIZE_OPERATORS.has(operator)) assertOrdered(value, expected);
  return compareValue(value, operator, expected, type);
}

/** Compares numbers that come out of calculations. */
function compareNumbers(left: number, operator: ComparisonOperator, right: number): boolean {
  // Calculated values are compared as they are shown: 0.1 + 0.2 = 0.3.
  const a = Number(formatCalculatedValue(left));
  const b = Number(formatCalculatedValue(right));
  switch (operator) {
    case "equals":
      return a === b;
    case "not-equals":
      return a !== b;
    case "less-than":
      return a < b;
    case "less-than-or-equal":
      return a <= b;
    case "greater-than":
      return a > b;
    case "greater-than-or-equal":
      return a >= b;
    default:
      return false;
  }
}

/**
 * Aitken's Δ² over three rounds of a loop (#436): where each value goes when
 * its change shrinks by the same ratio every round. Null unless every value
 * that still moves closes in steadily (a ratio between -1 and 1), so a loop
 * that grows or swings is left to the plain rounds.
 */
function accelerated([first, second, third]: Array<Map<string, number>>): Map<string, number> | null {
  const jumped = new Map<string, number>();
  for (const [key, last] of Array.from(third)) {
    const a = first.get(key);
    const b = second.get(key);
    if (a === undefined || b === undefined) return null;
    const step = b - a;
    const next = last - b;
    if (Math.abs(step) <= 1e-12 * Math.max(1, Math.abs(last))) {
      jumped.set(key, last);
      continue;
    }
    const ratio = next / step;
    if (!(ratio > -1 && ratio < 1)) return null;
    const value = last + (next * ratio) / (1 - ratio);
    if (!Number.isFinite(value)) return null;
    jumped.set(key, value);
  }
  return jumped;
}

/** A percentage with two significant digits: 0.15, 0.0021, 3.4. */
function formatPercent(percent: number) {
  return percent.toLocaleString("en", { maximumSignificantDigits: 2, maximumFractionDigits: 20 });
}

/**
 * Calculates the Derived and Related Formulas of a graph's elements, and
 * whether a condition (a model rule's, a `where`, an `if`) holds for one.
 */
export class RelatedCalculator {
  private readonly elements = new Map<string, GraphElement>();
  private readonly outgoing = new Map<string, GraphRelationship[]>();
  private readonly incoming = new Map<string, GraphRelationship[]>();
  /** What is remembered whatever the moment; see Moment for the rest. */
  private readonly lasting = { memo: new Map<string, Memo>(), failed: new Map<string, CircularFormulaError>() };
  /** What holds for the model as it is shown, with stocks at the end of their span: not for a moment of it. */
  private readonly shownAtEnd = { memo: new Map<string, Memo>(), failed: new Map<string, CircularFormulaError>() };
  /** The states the stocks are looked at in, outermost first; empty for the model as it is shown. */
  private moments: Moment[] = [];
  private readonly memo = this.layered<Memo>("memo");
  private inProgress = new Set<string>();
  /** The attributes being calculated, outermost first: where a loop is found. */
  private stack: Array<{ key: string; label: string; place: FormulaPlace; /** The moments read so far. */ reads: number; /** What of a followed state was read so far. */ on: bigint }> = [];
  /**
   * While a loop of formulas is solved by repeating it (see solveLoop): the
   * value each attribute met again inside the loop is taken to have for this
   * round, and the stack position the loop starts at.
   */
  private solving: { guesses: Map<string, number>; from: number; written: string[] } | null = null;
  /**
   * The attributes of loops found to have no value, with the loop's error: a
   * loop is tried once, not again from each attribute that reaches it (#439).
   */
  private readonly failedLoops = this.layered<CircularFormulaError>("failed");
  private readonly parsed = new Map<string, Expr | Error>();
  /** Set while the attribute being explained is calculated. */
  private explaining: AggregateExplanation[] | null = null;

  /** Which types specialize which, as the graph says. */
  readonly typeParents: TypeParents | undefined;
  readonly typeNames: TypeNames | undefined;

  /** Set on the copy that looks for loops hidden by an empty value (see formulaLoopProblems). */
  private probe: LoopProbe | null = null;

  /** Whether any attribute was unfolded over a list; without one, nothing is looked for. */
  private readonly hasLists: boolean;

  constructor(
    private readonly graph: RelatedGraph,
    /** What is calculated so far; a graph is given up as a whole when it takes too much. */
    readonly work = new Work(),
  ) {
    this.hasLists = [...graph.elements, ...graph.relationships].some((holder) => holder.attributes?.some((attribute) => attribute.of));
    this.typeParents = graph.typeParents;
    this.typeNames = graph.typeNames;
    for (const element of graph.elements) this.elements.set(element.id, element);
    this.readSpaces(graph.spaces ?? []);
    // The same relationship drawn in several diagrams counts once. Copies of
    // one relationship share its key (#130). Before copies, the same
    // relationship was drawn again in another diagram: same ends, same name
    // and same values. Identical relationships in one diagram are records of
    // their own (two equal readings, two equal parts) and each counts (#426).
    // A relationship from an element to itself counts like any other (a
    // coupler, a step that repeats itself, #270).
    const seenKeys = new Set<string>();
    const drawings = new Map<string, Map<string, number>>();
    const counted: GraphRelationship[] = [];
    for (const relationship of graph.relationships) {
      const key = relationship.key ?? relationship.id;
      if (key !== undefined) {
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
      }
      if (!countsAsOwnRecord(relationship, drawings)) continue;
      counted.push(relationship);
      const out = this.outgoing.get(relationship.source) ?? [];
      out.push(relationship);
      this.outgoing.set(relationship.source, out);
      const into = this.incoming.get(relationship.target) ?? [];
      into.push(relationship);
      this.incoming.set(relationship.target, into);
    }
    // What an interface is connected to, its part is too (#217): at the part only, so the other end does not see it twice.
    for (const { part, end, relationship, drawn } of partRelationships(counted, interfacesIn(graph))) {
      const at = end === "source" ? this.outgoing : this.incoming;
      const known = at.get(part);
      if (known) known.push(relationship);
      else at.set(part, [relationship]);
      this.drawnAs.set(relationship, drawn);
    }
  }

  /** The relationship drawn at an interface, for each one its part has by it: both are the same one, with the same values. */
  private readonly drawnAs = new Map<GraphRelationship, GraphRelationship>();

  /**
   * The elements a selector reaches from an element, each once, with the
   * relationship that reaches it (the first, when several do). `along` a
   * relationship they are any number of steps away, without the relationship.
   */
  related(elementId: string, selector: RelatedSelector): RelatedElement[] {
    const reach = () => (selector.along ? this.reachedAlong(elementId, selector) : this.reachedBy(elementId, selector));
    if (this.moments.length === 0) return reach();
    // Asked again at every moment, and always the same.
    const key = `${elementId}\u0000${selector.direction}\u0000${selector.along ?? false}\u0000${selector.relationship ?? "\u0000"}`;
    let found = this.reachedInMoments.get(key);
    if (!found) {
      found = reach();
      this.reachedInMoments.set(key, found);
    }
    return found;
  }

  /** As `related`, counted: what a calculation takes. */
  private take(elementId: string, selector: RelatedSelector): RelatedElement[] {
    const found = this.related(elementId, selector);
    const passed = selector.along ? found.length : (this.outgoing.get(elementId)?.length ?? 0) + (this.incoming.get(elementId)?.length ?? 0);
    this.work.spend(1 + passed / 10);
    return found;
  }

  private readonly reachedInMoments = new Map<string, RelatedElement[]>();

  private reachedBy(elementId: string, selector: RelatedSelector): RelatedElement[] {
    const matches = (relationship: GraphRelationship) => selectorMatches(relationship, selector.relationship);
    // An element counts once, except that each relationship with values of
    // its own counts on its own: two couplers from a division to itself, one
    // an octave down and one up, are two (#270).
    const reached = new Map<unknown, [string, GraphRelationship]>();
    const reach = (id: string, relationship: GraphRelationship) => {
      const key = relationship.attributes?.length ? relationship : id;
      if (!reached.has(key)) reached.set(key, [id, relationship]);
    };
    if (selector.direction !== "incoming") {
      for (const relationship of this.outgoing.get(elementId) ?? []) if (matches(relationship)) reach(relationship.target, relationship);
    }
    if (selector.direction !== "outgoing") {
      for (const relationship of this.incoming.get(elementId) ?? []) if (matches(relationship)) reach(relationship.source, relationship);
    }
    const result: RelatedElement[] = [];
    for (const [id, relationship] of Array.from(reached.values())) {
      const element = this.elements.get(id);
      if (!element) continue;
      result.push(relationship.attributes?.length ? { ...element, via: this.linkElement(relationship) } : element);
    }
    return result;
  }

  /**
   * The elements reached over one or more steps, the nearest first, each once
   * (#147). On a ring that includes the element it starts from, as one step of
   * a relationship from an element to itself does.
   */
  private reachedAlong(elementId: string, selector: RelatedSelector): RelatedElement[] {
    const [next, end] = selector.direction === "incoming" ? ([this.incoming, "source"] as const) : ([this.outgoing, "target"] as const);
    const reached = new Map<string, GraphElement>();
    const queue = [elementId];
    for (const from of queue) {
      for (const relationship of next.get(from) ?? []) {
        const element = this.elements.get(relationship[end]);
        if (!element || reached.has(element.id) || !selectorMatches(relationship, selector.relationship)) continue;
        reached.set(element.id, element);
        queue.push(element.id);
      }
    }
    return Array.from(reached.values());
  }

  private readonly links = new Map<GraphRelationship, GraphElement>();
  /** The relationship each of `links` stands for, by its id. */
  private readonly relationshipOfLink = new Map<string, GraphRelationship>();
  /** A relationship as an element, one per relationship, so its calculated attributes are remembered apart. */
  private linkElement(seen: GraphRelationship): GraphElement {
    const relationship = this.drawnAs.get(seen) ?? seen;
    let link = this.links.get(relationship);
    if (!link) {
      link = linkElementOf(relationship);
      // A relationship is in the time of the elements it joins.
      const clock = this.clockOfElement.get(relationship.source) ?? this.clockOfElement.get(relationship.target);
      if (clock) this.clockOfElement.set(link.id, clock);
      this.links.set(relationship, link);
      this.relationshipOfLink.set(link.id, relationship);
    }
    return link;
  }

  private readonly fixedInstances = new Map<string, number>();

  /**
   * How many an element stands for in the whole model (#316): the quantity on
   * the relationship to its whole, times how many the whole stands for; added
   * up over several wholes, ×3 in one and ×2 in another make 5. An element
   * that is part of nothing is one, and so is a quantity that is not there.
   *
   * Without quantities, being part of several wholes does not tell whether it
   * is one that they share (a garage floor under two towers) or one in each,
   * so that has no value until each relationship says.
   */
  instancesOf(elementId: string): number {
    const counted = new Map<string, { count: number; fixed: boolean }>();
    const above = new Set<string>();
    const count = (id: string): { count: number; fixed: boolean } => {
      const known = this.fixedInstances.get(id);
      if (known !== undefined) return { count: known, fixed: true };
      const before = counted.get(id);
      if (before) return before;
      const nameOf = (one: string) => this.elements.get(one)?.name || "an element";
      if (above.has(id)) throw new UnusableValueError(`${nameOf(id)} is a part of itself, so there is no telling how many instances of it there are.`);
      above.add(id);
      const into = this.incoming.get(id) ?? [];
      this.work.spend(1 + into.length / 10);
      const uses: Array<{ whole: string; quantity: { link: GraphElement; attribute: GraphAttribute } | null }> = [];
      const without = new Set<string>();
      for (const relationship of into) {
        if (!leadsToPart(relationship) || !this.elements.has(relationship.source)) continue;
        const link = this.linkElement(relationship);
        const quantity = namesAnAttribute("quantity", link.attributes) ? { link, attribute: resolveAttributeReference("quantity", link.attributes) } : null;
        // Without a quantity, two relationships from one whole say the same.
        if (!quantity) {
          if (without.has(relationship.source)) continue;
          without.add(relationship.source);
        }
        uses.push({ whole: relationship.source, quantity });
      }
      if (uses.length > 1 && uses.some((use) => !use.quantity)) {
        const wholes = Array.from(new Set(uses.map((use) => nameOf(use.whole))));
        const listed = wholes.length > 3 ? `${wholes.slice(0, 3).join(", ")} and ${wholes.length - 3} more` : wholes.join(" and ");
        throw new UnusableValueError(
          `${nameOf(id)} is a part of ${listed}, so there is no telling how many instances of it there are. Give each of these relationships a quantity.`,
        );
      }
      const result = { count: uses.length > 0 ? 0 : 1, fixed: true };
      for (const { whole, quantity } of uses) {
        const times = quantity ? numberOf(this.attributeValue(quantity.link, quantity.attribute)) : 1;
        const wholes = count(whole);
        result.count += times * wholes.count;
        if (!wholes.fixed || (quantity && isCalculatedAttribute(quantity.attribute))) result.fixed = false;
      }
      above.delete(id);
      counted.set(id, result);
      // A calculated quantity can change with the time, or in a loop being solved.
      if (result.fixed) this.fixedInstances.set(id, result.count);
      return result;
    };
    return count(elementId).count;
  }

  private readonly uncountedAbove = new Map<string, GraphRelationship[]>();

  /**
   * A quantity on the way up from an element that `instancesOf` leaves out,
   * because its relationship does not lead from a whole to a part (#656):
   * "House to Room ×12" drawn as an association. Where a composition or
   * aggregation already gives an element its whole, another relationship's
   * quantity is about something else ("cools" ×116). `reader` is the element
   * whose formula it is: the quantities on its own relationships are there for it to read.
   */
  uncountedQuantity(elementId: string, reader?: string): { quantity: number; whole: string; part: string; kind: string } | undefined {
    let found = this.uncountedAbove.get(elementId);
    if (!found) {
      found = [];
      const seen = new Set([elementId]);
      const queue = [elementId];
      for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
        const into = (this.incoming.get(id) ?? []).filter((relationship) => this.elements.has(relationship.source));
        this.work.spend(1 + into.length / 10);
        const wholes = into.filter(leadsToPart);
        const uncounted = wholes.length > 0 ? [] : into.filter(
          // What a part is connected to by its interfaces (#217) is no whole of it.
          (relationship) => !this.drawnAs.has(relationship) && (relationshipQuantity(relationship) ?? 1) > 1,
        );
        found.push(...uncounted);
        for (const { source } of [...wholes, ...uncounted]) {
          if (seen.has(source)) continue;
          seen.add(source);
          queue.push(source);
        }
      }
      this.uncountedAbove.set(elementId, found);
    }
    const relationship = found.find((one) => one.source !== reader);
    if (!relationship) return undefined;
    const nameOf = (id: string) => this.elements.get(id)?.name || "an element";
    return {
      quantity: relationshipQuantity(relationship)!,
      whole: nameOf(relationship.source),
      part: nameOf(relationship.target),
      kind: relationship.kind || "association",
    };
  }

  /** The value of an attribute of an element: entered, or calculated. Throws when there is none. */
  value(elementId: string, attributeId: string): FormulaValue {
    const element = this.element(elementId);
    const attribute = element?.attributes.find((candidate) => candidate.id === attributeId);
    if (!element || !attribute) throw new Error("Referenced attribute no longer exists.");
    return this.attributeValue(element, attribute);
  }

  private relationshipsById: Map<string, GraphRelationship> | null = null;
  /** A relationship of the graph as the element its formulas belong to; its id then works where an element's does. */
  link(relationshipId: string): GraphElement | undefined {
    this.relationshipsById ??= new Map(this.graph.relationships.flatMap((relationship) => (relationship.id ? [[relationship.id, relationship]] : [])));
    const relationship = this.relationshipsById.get(relationshipId);
    return relationship && this.linkElement(relationship);
  }

  /** The calculated attributes of an element, as stored values ("" where none can be calculated). */
  calculatedValues(elementId: string): Map<string, string> {
    const element = this.element(elementId);
    return element ? this.valuesOf(element) : new Map();
  }

  private valuesOf(element: GraphElement): Map<string, string> {
    const values = new Map<string, string>();
    for (const attribute of element.attributes) {
      if (!isCalculatedAttribute(attribute)) continue;
      try {
        values.set(attribute.id, formatCalculatedValue(this.attributeValue(element, attribute)));
      } catch {
        values.set(attribute.id, "");
      }
    }
    return values;
  }

  /**
   * What leaves values of these elements empty without a mistake in their own
   * formula being shown: calculated attributes that a loop of formulas or a
   * number attribute holding text ("78 Ah") keeps from being calculated, and
   * such number attributes themselves. Validate reports them, since the value
   * is otherwise just empty and rules on it silently stop firing.
   * Values that wait for an input (no value yet) are not reported.
   */
  formulaLoopProblems(elementIds: Iterable<string>): FormulaLoopProblem[] {
    const problems: FormulaLoopProblem[] = [];
    const waiting: Array<{ elementId: string; attribute: GraphAttribute }> = [];
    for (const elementId of elementIds) {
      const element = this.elements.get(elementId);
      for (const attribute of element?.attributes ?? []) {
        if (!isCalculatedAttribute(attribute)) {
          const raw = attribute.value == null ? "" : String(attribute.value).trim();
          if (attribute.type === "number" && raw !== "" && !Number.isFinite(Number(raw))) {
            problems.push({
              elementId,
              attributeId: attribute.id,
              attributeName: attribute.name,
              inLoop: false,
              message: `"${attribute.name}" holds ${quotedValue(raw)}, which is not a number: formulas and rules cannot use it. Enter the number alone (its unit goes in the attribute's unit).`,
            });
          }
          continue;
        }
        try {
          this.attributeValue(element!, attribute);
        } catch (error) {
          if (isFormulaPending(error)) {
            waiting.push({ elementId, attribute });
            continue;
          }
          if (
            error instanceof NotANumberError ||
            error instanceof NotComparableError ||
            error instanceof DifferingValuesError ||
            error instanceof UnusableValueError ||
            error instanceof NoDivisorError ||
            error instanceof TooMuchWorkError
          ) {
            problems.push({
              elementId,
              attributeId: attribute.id,
              attributeName: attribute.name,
              inLoop: false,
              message: `"${attribute.name}" cannot be calculated: ${error.message}`,
            });
            continue;
          }
          if (!(error instanceof CircularFormulaError)) continue;
          const inLoop = error.loop.some((place) => place.elementId === elementId && place.attributeId === attribute.id);
          problems.push({
            elementId,
            attributeId: attribute.id,
            attributeName: attribute.name,
            inLoop,
            message: inLoop
              ? `"${attribute.name}" cannot be calculated. ${error.message}`
              : `"${attribute.name}" cannot be calculated: it depends on a loop of formulas. ${error.message}`,
          });
        }
      }
    }
    problems.push(...this.waitingLoopProblems(waiting));
    return problems;
  }

  /**
   * Values not calculated yet that are in a loop of formulas (#63). One
   * empty value feeding a loop (a station at a dead end, with no segment to
   * take its time from) empties every value round it, and hides the loop:
   * the calculation stops at the empty value before it meets the loop. Each
   * value is calculated again with empty values taken as 0, which finds the
   * loops; those of the waiting values that are in one are reported, with
   * what the loop waits for. Values that wait for an input elsewhere are not.
   */
  private waitingLoopProblems(waiting: Array<{ elementId: string; attribute: GraphAttribute }>): FormulaLoopProblem[] {
    if (waiting.length === 0) return [];
    const probe: LoopProbe = { waits: [], loops: [] };
    const prober = new RelatedCalculator(this.graph, new Work(this.work.limit));
    prober.probe = probe;
    const waitsOfLoop = new Map<number, Set<string>>();
    const found: Array<{ elementId: string; attribute: GraphAttribute; loop: number }> = [];
    const loopOf = (elementId: string, attributeId: string) =>
      probe.loops.findIndex((loop) => loop.places.some((place) => place.elementId === elementId && place.attributeId === attributeId));
    for (const { elementId, attribute } of waiting) {
      const loopsBefore = probe.loops.length;
      probe.waits = [];
      try {
        prober.value(elementId, attribute.id);
      } catch {
        // Whether it settles or not, the loops met are what is wanted.
      }
      const loop = loopOf(elementId, attribute.id);
      // What this calculation took as 0 is what the loops it met wait for.
      const loops = new Set<number>(Array.from({ length: probe.loops.length - loopsBefore }, (_, index) => loopsBefore + index));
      if (loop >= 0) loops.add(loop);
      for (const index of Array.from(loops)) {
        const waits = waitsOfLoop.get(index) ?? new Set<string>();
        probe.waits.forEach((wait) => waits.add(wait));
        waitsOfLoop.set(index, waits);
      }
      if (loop >= 0) found.push({ elementId, attribute, loop });
    }
    return found.map(({ elementId, attribute, loop }) => {
      const waitsFor = Array.from(waitsOfLoop.get(loop) ?? []);
      const labels = probe.loops[loop].labels;
      const LISTED = 6;
      const path =
        labels.length > LISTED
          ? `${labels.slice(0, LISTED - 1).join(" → ")} → … (${labels.length} values) → ${labels[0]}`
          : [...labels, labels[0]].join(" → ");
      return {
        elementId,
        attributeId: attribute.id,
        attributeName: attribute.name,
        inLoop: true,
        message: `"${attribute.name}" cannot be calculated: it is in a loop of formulas that waits for ${waitsFor.length > 0 ? waitsFor.join(", ") : "a value"}. Loop: ${path}.`,
        waitingLoop: { id: loop, waitsFor, path },
      };
    });
  }

  /** Whether an attribute has a value: an entered one, or one that can be calculated now. */
  hasValue(element: GraphElement, attribute: GraphAttribute): boolean {
    if (!isCalculatedAttribute(attribute)) return true;
    try {
      this.attributeValue(element, attribute);
      return true;
    } catch {
      return false;
    }
  }

  /** Calculates one attribute and says what its aggregates looked at (for the editor). */
  explain(elementId: string, attributeId: string): CalculationResult {
    const explanations: AggregateExplanation[] = [];
    this.explaining = explanations;
    try {
      // Calculated afresh, so that its aggregates are seen.
      this.memo.delete(this.key(elementId, attributeId));
      return { value: this.value(elementId, attributeId), problem: null, explanations };
    } catch (error) {
      const pending = error instanceof FormulaPendingError;
      return { value: null, problem: { message: (error as Error).message, pending, inputs: error instanceof NotComparableError }, explanations };
    } finally {
      this.explaining = null;
    }
  }

  private key(elementId: string, attributeId: string) {
    return `${elementId}\u0000${attributeId}`;
  }

  /** A formula's structure; of an attribute unfolded over a list, as it is calculated for its entry. */
  private parse(formula: string, kind: string | undefined, of?: UnfoldedFrom): Expr {
    const cacheKey = `${kind}\u0000${of ? `${of.list.id}@${of.entry.id}` : ""}\u0000${formula}`;
    let parsed = this.parsed.get(cacheKey);
    if (!parsed) {
      try {
        parsed = readFormula(formula, readOptionsOf(kind));
        if (of) parsed = forEntry(parsed, { list: of.list.id, id: of.entry.id });
      } catch (error) {
        parsed = error as Error;
      }
      this.parsed.set(cacheKey, parsed);
    }
    if (parsed instanceof Error) throw parsed;
    return parsed;
  }

  /** `parse` for an attribute's formula, which is asked for at every moment of a span. */
  private formulaOf(attribute: GraphAttribute, formula: string): Expr {
    const known = this.formulas.get(attribute);
    if (known?.formula === formula) return known.node;
    const node = this.parse(formula, attribute.type, attribute.of);
    this.formulas.set(attribute, { formula, node });
    return node;
  }

  private readonly formulas = new WeakMap<GraphAttribute, { formula: string; node: Expr }>();

  private attributeValue(element: GraphElement, attribute: GraphAttribute): FormulaValue {
    if (attribute.absent) throw new FormulaGapError(attribute.absent);
    if (isPerEntry(attribute)) throw new Error(`"${attribute.name}" has a value for each entry of a list, but the list is in none of the model's metamodels.`);
    if (!isCalculatedAttribute(attribute)) {
      const raw = attribute.value == null ? "" : String(attribute.value).trim();
      // An empty input is "not known yet", not zero.
      if (raw === "" && this.probe) {
        this.probe.waits.push(`"${attribute.name}" of ${element.name || "an element"} (no value yet)`);
        return 0;
      }
      if (raw === "") throw new FormulaPendingError(`"${attribute.name}" of ${element.name || "an element"} has no value yet.`);
      // A Lookup table attribute's text, for lookup and interpolate to read (#222).
      if (attribute.type === "table") return raw;
      // A date reads as days, so that the difference of two dates is a duration.
      const number = formulaNumberOf(raw, attribute.type);
      if (!Number.isFinite(number)) {
        throw new NotANumberError(
          `"${attribute.name}" of ${element.name || "an element"} holds ${quotedValue(raw)}, which is not ${attribute.type === "date" ? "a date" : "a number"}.`,
          { elementId: element.id, attributeId: attribute.id },
        );
      }
      return attribute.type === "date" ? new FormulaDate(number) : number;
    }
    const key = this.key(element.id, attribute.id);
    if (!this.settledSpaces) this.settleSpaces();
    const known = this.memo.get(key);
    if (known && (!this.explaining || attribute.type === "stock")) {
      this.touch(known.reads ?? 0, known.on);
      if ("value" in known) return known.value;
      throw known.error;
    }
    if (attribute.type === "stock") return this.stockValue(element, attribute, key);
    const label = `"${attribute.name}" of ${element.name || "an element"}`;
    if (this.inProgress.has(key) && this.solving) {
      // What is calculated from a guess changes whenever the loop does, so it is kept for the moment only.
      this.touch(((1 << this.moments.length) - 1) | (this.clocks.length > 0 && !this.inSpan() ? AT_END : 0));
      // Inside the loop being solved: its value from the round before (0 at first).
      const guess = this.solving.guesses.get(key);
      if (guess !== undefined) return guess;
      if (this.stack.findIndex((entry) => entry.key === key) >= this.solving.from) {
        this.solving.guesses.set(key, 0);
        return 0;
      }
    }
    if (this.inProgress.has(key)) {
      const start = this.stack.findIndex((entry) => entry.key === key);
      const loop = this.stack.slice(start);
      this.probe?.loops.push({ places: loop.map((entry) => entry.place), labels: loop.map((entry) => entry.label) });
      const path = [...loop.map((entry) => entry.label), label].join(" → ");
      throw new CircularFormulaError(
        loop.length === 1
          ? `Circular formula: ${label} depends on itself.`
          : `Circular formula: ${path}. This loop does not settle on a value (what goes round is not weighted below 1, for example by a share); break it to calculate these.`,
        loop.map((entry) => entry.place),
      );
    }
    // Only the attribute being explained records what its aggregates saw.
    const explaining = this.explaining;
    this.inProgress.add(key);
    this.stack.push({ key, label, place: { elementId: element.id, attributeId: attribute.id }, reads: 0, on: 0n });
    try {
      const formula = attribute.formula?.trim();
      if (attribute.type === "check") {
        if (!formula) throw new FormulaPendingError(`"${attribute.name}" of ${element.name || "an element"} has no check yet.`);
        this.explaining = null;
        const value = checkValue(evaluateCheck(this, element, attribute).state);
        this.remember(key, { value });
        return value;
      }
      if (!formula) throw new Error("Formula is required.");
      const node = this.formulaOf(attribute, formula);
      this.spendOn(node, element);
      const frame: Frame = { focus: element, own: element, top: true, exclude: attribute.id, explanations: explaining };
      // Every reference is found before anything is calculated, so that a mistake shows even while an input is empty.
      const resolved = this.resolveAll(node, frame);
      this.explaining = null;
      const value = evaluateFormula(node, this.scope(frame, resolved));
      this.remember(key, { value });
      return value;
    } catch (error) {
      if (error instanceof CircularFormulaError) this.touch(0, EVERYTHING);
      // In a loop already found to have no value: that, without trying again (#439).
      const failed = error instanceof CircularFormulaError && !this.solving ? this.failedLoops.get(key) : undefined;
      if (failed) {
        this.remember(key, { error: failed });
        throw failed;
      }
      // A loop that starts here: solved as a set of equations, or by repeating it, when it has a value.
      if (error instanceof CircularFormulaError && !this.solving && this.startsLoop(error, element, attribute)) {
        const solved = this.solveLoop(element, attribute, key, error);
        if (solved !== null) return solved;
        // Not solved: the loop's error as solveLoop worded it (still settling, #436),
        // remembered for every attribute of the loop, so that it is not tried again (#439).
        const unsolved = this.memo.get(key);
        const known = unsolved && "error" in unsolved && unsolved.error instanceof CircularFormulaError ? unsolved.error : error;
        for (const place of error.loop) {
          const placed = this.key(place.elementId, place.attributeId);
          this.failedLoops.set(placed, known);
          this.memo.set(placed, { error: known });
        }
        this.remember(key, { error: known });
        throw known;
      }
      // Whose formula it is: what reads this value throws the same error.
      if (error instanceof ListEntryError) error.place ??= { elementId: element.id, attributeId: attribute.id };
      this.remember(key, { error });
      throw error;
    } finally {
      this.inProgress.delete(key);
      const { reads, on } = this.stack.pop()!;
      this.touch(reads, on);
      this.explaining = explaining;
    }
  }

  /** Counts an expression calculated on an element, whose attributes are searched for each it reads. */
  private spendOn(node: Expr | null, element: GraphElement) {
    this.work.spend(node ? weightOf(node) * (1 + element.attributes.length / 20) : 1);
  }

  /** As `spendOn`, for a related element looked at: that takes a frame, its references and its value of their own. */
  private spendOnRelated(node: Expr | null, candidate: GraphElement) {
    this.work.spend(4);
    this.spendOn(node, candidate);
  }

  private remember(key: string, memo: Memo) {
    this.memo.set(key, memo);
    this.solving?.written.push(key);
  }

  private startsLoop(error: CircularFormulaError, element: GraphElement, attribute: GraphAttribute) {
    const head = error.loop[0];
    return !!head && head.elementId === element.id && head.attributeId === attribute.id;
  }

  /**
   * The value of an attribute whose formula leads back to itself (a rework
   * path: Treat → Review → 5 % back to Treat), found by repeating the loop:
   * each round, an attribute met again inside the loop takes its value from
   * the round before, starting at 0, until no value changes any more. Such a
   * loop settles when what goes round is weighted by less than 1 (a share);
   * one that grows or swings for ever has no value: null, and the loop is
   * reported as before. Runs inside attributeValue's frame for the attribute.
   *
   * A loop whose gain is close to 1 (a recycle with a small purge) settles
   * only after thousands of rounds (#436). Every three rounds that all shrink
   * by a steady ratio, the values jump to where that ratio leads (Aitken's
   * Δ², as flowsheet simulators accelerate tear streams); a linear loop lands
   * on its value at once. The plain rounds afterwards still decide whether it
   * settled, so a jump never makes up a value.
   */
  private solveLoop(element: GraphElement, attribute: GraphAttribute, key: string, loop: CircularFormulaError): FormulaValue | null {
    // Only numbers go round a loop; a check gives passed or failed.
    if (attribute.type === "check") return null;
    const ROUNDS = 1000;
    // What the failed first try remembered is the loop's error: forget it.
    const known = this.memo.entries();
    this.work.spend(known.length / 10);
    for (const [memoKey, memo] of known) {
      if ("error" in memo && memo.error instanceof CircularFormulaError) this.memo.delete(memoKey);
    }
    const from = this.stack.length - 1;
    const guesses = new Map<string, number>([[key, 0]]);
    const node = this.parse(attribute.formula!.trim(), attribute.type, attribute.of);
    const frame: Frame = { focus: element, own: element, top: true, exclude: attribute.id };
    const resolved = this.resolveAll(node, frame);
    let written: string[] = [];
    /** One round: the loop calculated from the guesses; the values it gives, or null when one is not a number. */
    const round = (): Map<string, number> | null => {
      for (const stale of written) this.memo.delete(stale);
      this.solving = { guesses, from, written: [] };
      let value: FormulaValue;
      try {
        value = evaluateFormula(node, this.scope(frame, resolved));
      } finally {
        written = this.solving.written;
        this.solving = null;
      }
      // Only numbers go round a loop; a date or a text does not settle.
      if (typeof value !== "number" || !Number.isFinite(value)) return null;
      const next = new Map<string, number>([[key, value]]);
      for (const guessed of Array.from(guesses.keys())) {
        if (guessed === key) continue;
        const memo = this.memo.get(guessed);
        if (!memo || !("value" in memo) || typeof memo.value !== "number" || !Number.isFinite(memo.value)) return null;
        next.set(guessed, memo.value);
      }
      return next;
    };
    const distance = (a: Map<string, number>, b: Map<string, number>) =>
      Math.max(...Array.from(a, ([guessed, value]) => Math.abs(value - (b.get(guessed) ?? 0))));
    const scale = (values: Map<string, number>) => Math.max(1, ...Array.from(values.values(), Math.abs));
    /** The last plain rounds since the last jump, and how much the last two rounds changed the values. */
    let recent: Array<Map<string, number>> = [];
    let change = Infinity;
    let changeBefore = Infinity;
    let earlyChange = 0;
    let stillSettling: string | null = null;
    /** Why the loop has no value, when solving it as equations shows that for certain. */
    let refused: string | null = null;

    // --- The loop as a set of equations (#441) ---------------------------------
    // The tear values x are what the loop meets again; one round gives F(x), and
    // the loop's value is where F(x) = x. Newton's method: nudge each tear value
    // to see how the round answers (J), then jump to where F(x) = x would hold if
    // the loop were made of straight lines. A loop of shares and sums is, and is
    // solved in one jump however much comes back each round.
    const TEARS = 60;
    const sizeOf = (values: number[]) => Math.max(1, ...values.map(Math.abs));
    /** One round from these tear values; null when it gives no numbers or meets a further tear value. */
    const answer = (keys: string[], x: number[]): number[] | null => {
      keys.forEach((guessed, index) => guesses.set(guessed, x[index]));
      const next = round();
      if (!next || guesses.size !== keys.length) return null;
      return keys.map((guessed) => next.get(guessed)!);
    };
    /** How one round answers a nudge of each tear value. */
    const answers = (keys: string[], x: number[], fx: number[]): number[][] | null => {
      const n = keys.length;
      const matrix = Array.from({ length: n }, () => new Array<number>(n).fill(0));
      for (let column = 0; column < n; column += 1) {
        const nudge = 1e-6 * Math.max(1, Math.abs(x[column]));
        const moved = [...x];
        moved[column] += nudge;
        const f = answer(keys, moved);
        if (!f) return null;
        for (let row = 0; row < n; row += 1) matrix[row][column] = (f[row] - fx[row]) / nudge;
      }
      return matrix;
    };
    const minusOne = (matrix: number[][]) => matrix.map((row, i) => row.map((value, j) => value - (i === j ? 1 : 0)));
    /**
     * Whether values the loop is met at are its value: the equations have one
     * answer there (a loop that only passes its value on has any), and
     * repeating the loop would close in on it (less than everything comes back).
     */
    /** The nudges are measured: a difference from 1 below this is noise. */
    const NOISE = 1e-8;
    const floorOf = (matrix: number[][]) => NOISE * Math.max(1, ...matrix.flat().map(Math.abs));
    const holdsAt = (matrix: number[][]) =>
      solveLinear(minusOne(matrix), new Array<number>(matrix.length).fill(0), floorOf(matrix)) !== null &&
      spectralRadius(matrix) < 1 - NOISE;
    const together = (): { keys: string[]; x: number[] } | null => {
      // The tear values: plain rounds until one meets no new one.
      for (let count = 0; count < 8; count += 1) {
        const known = guesses.size;
        const next = round();
        if (!next) return null;
        next.forEach((value, guessed) => guesses.set(guessed, value));
        if (count > 0 && guesses.size === known) break;
      }
      const keys = Array.from(guesses.keys());
      if (keys.length > TEARS) return null;
      let x = keys.map((guessed) => guesses.get(guessed)!);
      let fx = answer(keys, x);
      if (!fx) return null;
      const off = (at: number[], f: number[]) => Math.max(...f.map((value, index) => Math.abs(value - at[index])));
      /** No value for certain (a loop of straight lines answers the same everywhere), or not known (null). */
      const verdict = (matrix: number[][], singular: boolean): null => {
        const elsewhere = x.map((value) => 1.5 * value + 1);
        const f = answer(keys, elsewhere);
        const there = f && answers(keys, elsewhere, f);
        if (!there) return null;
        const size = Math.max(1, ...matrix.flat().map(Math.abs));
        const straight = matrix.every((row, i) => row.every((value, j) => Math.abs(value - there[i][j]) <= 1e-7 * size));
        if (!straight) return null;
        const left = fx!.map((value, index) => value - x[index]);
        if (!singular) {
          refused = `each round ${Number((100 * spectralRadius(matrix)).toPrecision(4)).toLocaleString("en")} % of what went round comes back, so it grows for ever`;
        } else if (Math.max(...left.map(Math.abs)) <= 1e-9 * sizeOf(x)) {
          refused = "its values only pass each other on, and nothing sets them";
        } else if (keys.length === 1) {
          refused = `each round adds ${Number(left[0].toPrecision(4)).toLocaleString("en")} and nothing takes it out of the loop`;
        } else {
          refused = "everything that goes round comes back, and nothing takes it out of the loop";
        }
        return null;
      };
      for (let step = 0; step < 40; step += 1) {
        const matrix = answers(keys, x, fx);
        if (!matrix) return null;
        const move = solveLinear(minusOne(matrix), fx.map((value, index) => x[index] - value), floorOf(matrix));
        if (!move) return verdict(matrix, true);
        // A jump that makes things worse is halved.
        let share = 1;
        let next: number[] | null = null;
        let fnext: number[] | null = null;
        for (let halving = 0; halving < 8; halving += 1) {
          next = x.map((value, index) => value + share * move[index]);
          fnext = answer(keys, next);
          if (fnext && (off(next, fnext) < off(x, fx) || off(next, fnext) <= 1e-9 * sizeOf(next))) break;
          fnext = null;
          share /= 2;
        }
        if (!next || !fnext) return null;
        const arrived = share === 1 && Math.max(...move.map(Math.abs)) <= 1e-9 * sizeOf(next) && off(next, fnext) <= 1e-9 * sizeOf(next);
        x = next;
        fx = fnext;
        if (!arrived) continue;
        if (spectralRadius(matrix) < 1 - NOISE) return { keys, x };
        return verdict(matrix, false);
      }
      return null;
    };

    try {
      const solved = together();
      if (solved) {
        solved.keys.forEach((guessed, index) => guesses.set(guessed, solved.x[index]));
        const last = round();
        if (last) {
          this.memo.set(key, { value: last.get(key)! });
          return last.get(key)!;
        }
      }
      // Not solved that way (a loop with steps or kinks, or one with no value): by repeating it, from the start.
      guesses.clear();
      guesses.set(key, 0);
      for (let count = 0; !refused && count < ROUNDS; count += 1) {
        const before = new Map(guesses);
        const next = round();
        if (!next) break;
        next.forEach((value, guessed) => guesses.set(guessed, value));
        changeBefore = change;
        change = count > 0 ? distance(next, before) : Infinity;
        // Settled when what is still left to change is small: a round's change
        // over (1 - the ratio it shrinks by), so that a loop closing in very
        // slowly is not taken for settled (#436). Two plain rounds since the last jump tell the ratio.
        const ratio = recent.length > 0 ? change / changeBefore : Infinity;
        const settled =
          count > 0 &&
          (change <= 1e-12 * scale(next) || (ratio < 1 && change / (1 - ratio) <= 1e-9 * scale(next)));
        if (count === 10) earlyChange = change;
        // Still closing in at the end: the last change well below the early ones.
        if (count === ROUNDS - 1 && !settled && change < earlyChange / 10) {
          const percent = (100 * change) / scale(next);
          stillSettling = `after ${ROUNDS.toLocaleString("en")} rounds its values still change by ${formatPercent(percent)} % of their size per round`;
        }
        if (!settled) {
          recent.push(next);
          if (recent.length === 3) {
            accelerated(recent)?.forEach((value, guessed) => guesses.set(guessed, value));
            recent = [];
          }
          continue;
        }
        // Settled. A loop that only passes its value on (x = x) settles anywhere and has no value:
        // moved off by 1, the values must come back towards where they settled.
        const settledAt = new Map(guesses);
        // Values that depend on each other can be further off after one round and still
        // come back (#441): there, how the loop answers a nudge of each value decides.
        const keys = Array.from(settledAt.keys());
        const at = keys.map((guessed) => settledAt.get(guessed)!);
        const fat = keys.length <= TEARS ? answer(keys, at) : null;
        const matrix = fat && answers(keys, at, fat);
        if (!(matrix && holdsAt(matrix))) {
          settledAt.forEach((value, guessed) => guesses.set(guessed, value + 1));
          const moved = round();
          if (!moved || distance(moved, settledAt) > 1 - 1e-6) break;
        }
        // The settled values are the result.
        settledAt.forEach((value, guessed) => guesses.set(guessed, value));
        const last = round();
        if (!last) break;
        this.memo.set(key, { value: last.get(key)! });
        return last.get(key)!;
      }
    } catch (error) {
      // Not calculable for another reason (an input with no value yet): that, not the loop.
      for (const stale of written) this.memo.delete(stale);
      if (!(error instanceof CircularFormulaError)) throw error;
      // The loop is part of a larger one that leads back to an attribute asked for
      // before this one (B → A → this loop → B): that loop is solved where it starts.
      const head = error.loop[0];
      const outer = head ? this.stack.findIndex((entry) => entry.key === this.key(head.elementId, head.attributeId)) : -1;
      if (outer >= 0 && outer < from) throw error;
    }
    // It does not settle: every attribute in it has the loop's error, without trying again.
    // One still closing in at the end is not said to grow (#436).
    const wording = /This loop does not settle on a value[^.]*;[^.]*\.$/;
    const error = refused
      ? new CircularFormulaError(loop.message.replace(wording, `This loop does not settle on a value: ${refused}; break it to calculate these.`), loop.loop)
      : stillSettling
      ? new CircularFormulaError(
          loop.message.replace(/This loop does not settle on a value[^.]*;[^.]*\.$/, `This loop is still settling: ${stillSettling}. Weight what goes round further below 1 (a larger share leaving the loop), or break it.`),
          loop.loop,
        )
      : loop;
    for (const stale of written) this.memo.delete(stale);
    for (const guessed of Array.from(guesses.keys())) this.memo.set(guessed, { error });
    return null;
  }

  /**
   * `share(sum([duration]) <= 240 along "followed by" by [share])` (#209): the
   * routes from the element along the relationship are followed one by one,
   * each with its total and how much it counts, and the share (in percent) of
   * those whose total meets the comparison is the value. Where routes come
   * together again, they stay apart: that is what a value per element cannot hold.
   */
  private routeShare(frame: Frame, node: ShareExpr): { value: FormulaValue; explanation: AggregateExplanation } {
    const element = frame.focus;
    const { selector } = node.path[0];
    const relationship = selector.relationship ?? "";
    const along = storedRelationId(relationship) !== null ? "the relationship" : `"${relationship}"`;
    const limit = this.routeLimit(node.limit, frame);
    const meets = (total: number) => {
      const difference = total - limit;
      const same = Math.abs(difference) <= 1e-9 * Math.max(1, Math.abs(limit));
      switch (node.operator) {
        case "less-than":
          return difference < 0 && !same;
        case "less-than-or-equal":
          return difference < 0 || same;
        case "greater-than":
          return difference > 0 && !same;
        case "greater-than-or-equal":
          return difference > 0 || same;
        case "equals":
          return same;
        case "not-equals":
          return !same;
      }
    };

    const without = new Set<string>();
    const amounts = new Map<string, number>();
    /** What an element adds to a route's total; nothing when it has not the attribute. */
    const amountOf = (candidate: RelatedElement): number => {
      const key = `${candidate.id}\u0000${candidate.via?.id ?? ""}`;
      const known = amounts.get(key);
      if (known !== undefined) return known;
      let amount = 0;
      this.spendOnRelated(node.value, candidate);
      const onRoute: Frame = { focus: candidate, own: frame.own, top: false };
      let resolved: Resolutions | null = null;
      try {
        resolved = this.resolveAll(node.value, onRoute);
      } catch (error) {
        if (!(error instanceof NotThereError)) throw error;
        without.add(candidate.id);
      }
      if (resolved) amount = numberOf(evaluateFormula(node.value, this.scope(onRoute, resolved)));
      amounts.set(key, amount);
      return amount;
    };

    const by = node.by;
    const branches = new Map<string, Array<{ next: RelatedElement; weight: number }>>();
    /** Where a route goes on from an element, each branch with its share of those that leave it. */
    const branchesOf = (from: GraphElement) => {
      let known = branches.get(from.id);
      if (!known) {
        const next = this.take(from.id, selector);
        if (!by) {
          known = next.map((candidate) => ({ next: candidate, weight: 1 }));
        } else {
          const entered = next.map((candidate) => this.branchShare(candidate, from, by, along));
          const all = entered.reduce((total, value) => total + value, 0);
          if (next.length > 0 && all === 0) {
            throw new FormulaPendingError(`The shares of the branches from ${from.name || "an element"} add up to 0.`);
          }
          known = next.map((candidate, position) => ({ next: candidate, weight: entered[position] / all })).filter((branch) => branch.weight > 0);
        }
        branches.set(from.id, known);
      }
      return known;
    };

    const routes: ExplainedRoute[] = [];
    let cutOff = 0;
    let steps = 0;
    const path: RelatedElement[] = [];
    const walk = (current: RelatedElement, before: number, weight: number) => {
      steps += 1;
      this.work.spend();
      if (steps > ROUTE_STEP_LIMIT) {
        throw new Error(`There are too many routes along ${along} from ${element.name || "this element"} to follow one by one.`);
      }
      if (!by && path.some((earlier) => earlier.id === current.id)) {
        const loop = [...path.slice(path.findIndex((earlier) => earlier.id === current.id)), current].map((step) => step.name || "an element");
        throw new Error(
          `The routes along ${along} go round a loop (${loop.join(" → ")}), so there is no end to them. Weight the branches with by [share]: a loop that only a share of them takes is followed until it no longer counts.`,
        );
      }
      if (by && weight < ROUTE_CUT_OFF) {
        cutOff += weight;
        return;
      }
      if (path.length >= ROUTE_LENGTH_LIMIT) {
        throw new Error(`A route along ${along} from ${element.name || "this element"} goes round a loop that nothing leaves, so it has no end.`);
      }
      const total = before + amountOf(current);
      const next = branchesOf(current);
      path.push(current);
      if (next.length === 0) {
        routes.push({ steps: path.map((step) => step.name || "an element"), total, share: weight, meets: meets(total) });
      } else {
        for (const branch of next) walk(branch.next, total, weight * branch.weight);
      }
      path.pop();
    };
    walk(element, 0, 1);

    const counted = routes.reduce((total, current) => total + current.share, 0);
    if (counted === 0) throw new FormulaPendingError(`No route along ${along} comes to an end.`);
    const meeting = routes.filter((current) => current.meets);
    const value = (meeting.reduce((total, current) => total + current.share, 0) / counted) * 100;
    const listed = [...routes]
      .sort((a, b) => b.share - a.share)
      .slice(0, ROUTES_SHOWN)
      .map((current) => ({ ...current, share: current.share / counted }));
    return {
      // Rounding noise of the products of shares is not part of the result.
      value: Number(value.toFixed(9)),
      explanation: {
        used: [],
        leftOut: 0,
        without: without.size,
        routes: { listed, count: routes.length, meeting: meeting.length, cutOff: cutOff / (counted + cutOff) },
      },
    };
  }

  /** The number a route's total is compared with: written in the formula, or read where the share stands. */
  private routeLimit(limit: Expr, frame: Frame): number {
    // An attribute alone compares as it is shown, as in a condition.
    const value = limit.kind === "reference" ? Number(this.shown(limit, frame, true) ?? Number.NaN) : this.valueIn(limit, frame);
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new Error(`share compares a route's total with a number; ${printExpression(limit)} is not one.`);
    }
    return value;
  }

  /** A branch's share as entered: the relationship's attribute, or else the reached element's. */
  private branchShare(candidate: RelatedElement, from: GraphElement, share: ReferenceExpr, along: string): number {
    const by = share.name;
    const owner = candidate.via && namesAnAttribute(by, candidate.via.attributes) ? candidate.via : candidate;
    let attribute: GraphAttribute;
    try {
      attribute = resolveAttributeReference(by, owner.attributes, undefined, wantedEntry(share));
    } catch (error) {
      if (error instanceof ListEntryError) throw error;
      const shown = by.startsWith(ATTRIBUTE_REFERENCE_PREFIX) ? "the share attribute" : `[${by}]`;
      throw new Error(
        `The ${along} relationship from ${from.name || "an element"} to ${candidate.name || "an element"} has no ${shown}, and neither has ${candidate.name || "that element"}.`,
      );
    }
    const value = numberOf(this.attributeValue(owner, attribute));
    if (value < 0) throw new Error(`"${attribute.name}" of ${owner.name || "an element"} is below 0: a share cannot be.`);
    return value;
  }

  /**
   * For Validate: the elements on the routes of a `share(… by [share])` whose
   * branches' shares add up to neither 100 nor 1. The formula takes shares
   * relative to each other, so 60 and 30 count as two thirds and one third
   * without a word. Elements whose shares cannot be read are left out (the
   * formula itself says why it has no value).
   */
  unevenBranchShares(elementId: string, node: ShareExpr): Array<{ element: GraphElement; total: number; branches: number; attribute: string }> {
    const { by } = node;
    const start = this.elements.get(elementId);
    if (!by || !start) return [];
    const { selector } = node.path[0];
    const found: Array<{ element: GraphElement; total: number; branches: number; attribute: string }> = [];
    const seen = new Set<string>([start.id]);
    const queue: GraphElement[] = [start];
    while (queue.length > 0 && seen.size <= ROUTE_STEP_LIMIT) {
      const from = queue.shift()!;
      const next = this.related(from.id, selector);
      for (const candidate of next) {
        if (seen.has(candidate.id)) continue;
        seen.add(candidate.id);
        queue.push(candidate);
      }
      if (next.length === 0) continue;
      let total = 0;
      try {
        for (const candidate of next) total += this.branchShare(candidate, from, by, "");
      } catch {
        continue;
      }
      const near = (whole: number) => Math.abs(total - whole) <= 1e-6 * whole;
      if (near(100) || near(1)) continue;
      const owner = next[0].via && namesAnAttribute(by.name, next[0].via.attributes) ? next[0].via : next[0];
      found.push({ element: from, total: Number(total.toFixed(9)), branches: next.length, attribute: resolveAttributeReference(by.name, owner.attributes, undefined, wantedEntry(by)).name });
    }
    return found;
  }

  private readonly instanceReaders = new WeakMap<AggregateExpr, boolean>();
  /** Whether what an aggregate takes reads how many each related element stands for. */
  private countsInstances(node: AggregateExpr): boolean {
    let reads = this.instanceReaders.get(node);
    if (reads === undefined) this.instanceReaders.set(node, (reads = pathsReadingInstances(node).has(node)));
    return reads;
  }

  /** `sum([mass] of "consists of" where …)`: a value over the elements related to the one the frame looks at. */
  private aggregate(frame: Frame, node: AggregateExpr): { value: FormulaValue; explanation: AggregateExplanation } {
    const element = frame.focus;
    const [step] = node.path;
    const related = this.take(element.id, step.selector);
    // In where, [x] reads the related element, and own [x] the element the formula belongs to.
    const where = step.where;
    const matching = where
      ? related.filter((candidate) => {
          this.spendOnRelated(where, candidate);
          return ofRelated(candidate, () => this.truth(where, { focus: candidate, own: frame.own, top: false }, true));
        })
      : related;
    const explanation: AggregateExplanation = { used: [], leftOut: related.length - matching.length, without: 0 };
    if (node.fn === "count") {
      explanation.used = matching.map((candidate) => candidate.name);
      return { value: matching.length, explanation };
    }
    const taken = node.value;
    if (!taken) throw new Error(`${node.fn} needs a value before "of": ${node.fn}([attribute] of …).`);
    // list and only also read the element's own name, type and description (#189).
    const texts = node.fn === "list" || node.fn === "only";
    const values: FormulaValue[] = [];
    // Where it counts, the editor shows how many each stands for.
    const shows = this.countsInstances(node);
    const uncounted = shows ? matching.map((candidate) => this.uncountedQuantity(candidate.id, frame.own.id)).find(Boolean) : undefined;
    if (uncounted) explanation.uncounted = uncountedText(uncounted);
    // The first related element without a value, which list and only left out.
    let gap: unknown = null;
    for (const candidate of matching) {
      this.spendOnRelated(taken, candidate);
      const each: Frame = { focus: candidate, own: frame.own, top: false, reads: texts ? "text" : "taken" };
      // A related element without the attribute added up (nor its relationship) does not take part.
      let resolved: Resolutions;
      try {
        resolved = this.resolveAll(taken, each);
      } catch (error) {
        if (!(error instanceof NotThereError)) throw error;
        explanation.without += 1;
        continue;
      }
      let value: FormulaValue;
      try {
        value = ofRelated(candidate, () => evaluateFormula(taken, this.scope(each, resolved)));
      } catch (error) {
        // list and only leave out related elements without a value, as min and max leave none to take.
        if (texts && isFormulaPending(error)) {
          gap ??= error;
          explanation.without += 1;
          continue;
        }
        throw error;
      }
      values.push(value);
      explanation.used.push(shows ? `${candidate.name} ${quantityLabel(this.instancesOf(candidate.id))}` : candidate.name);
    }
    if (node.fn === "sum") return { value: aggregateValues("sum", values), explanation };
    if (values.length === 0 && this.probe) {
      const owner = this.stack[this.stack.length - 1]?.label ?? `a value of ${element.name || "an element"}`;
      this.probe.waits.push(`${owner} (${related.length === 0 ? "no related elements to take it from" : "none of its related elements has a value"})`);
      return { value: 0, explanation };
    }
    if (values.length === 0 && gap) throw gap;
    if (values.length === 0) {
      throw new FormulaPendingError(
        related.length === 0 ? "There are no related elements yet." : "None of the related elements has a value to take.",
      );
    }
    if (node.sharesOut) {
      const items = values.map((value, index) => ({ name: explanation.used[index], value: numberOf(value) }));
      const total = numberOf(this.valueIn(node.sharesOut.total, frame));
      // One round over all of them for each it is off by.
      this.work.spend((items.length * items.length) / 100);
      if (items.every((item) => item.value === 0)) throw new FormulaPendingError("The values to share out by are all 0.");
      return { value: findDivisor(items, total, node.sharesOut.method), explanation };
    }
    // A list of lists grows with every step.
    if (texts) this.work.spend(values.reduce((sum: number, value) => sum + (typeof value === "string" ? value.length : 0), 0) / 10);
    // Reading a formula gives a divisor its total, so what is left takes only the values.
    return { value: aggregateValues(node.fn as Exclude<typeof node.fn, "divisor">, values), explanation };
  }

  /**
   * The elements a step of a path reaches from an element, without those its
   * `where` leaves out (#690). One for which the `where` cannot be decided
   * (a value it reads is missing, or it takes too much calculation) is not left out.
   */
  notLeftOut(elementId: string, step: AggregateExpr["path"][number]): RelatedElement[] {
    const own = this.element(elementId);
    if (!own) return [];
    const { where } = step;
    const reached = this.related(elementId, step.selector);
    if (!where) return reached;
    return reached.filter((candidate) => {
      try {
        this.spendOnRelated(where, candidate);
        return this.truth(where, { focus: candidate, own, top: false }, true) !== false;
      } catch {
        return true;
      }
    });
  }

  /**
   * The attributes an aggregate adds up that only some of its related elements
   * have (#447), with those that lack it and how many there are in all. The
   * others do not take part. What its `where` leaves out is not looked at;
   * nothing is said while a value the `where` reads is missing.
   */
  partlyMissing(elementId: string, node: AggregateExpr): Array<{ name: string; lacking: RelatedElement[]; total: number }> {
    const own = this.element(elementId);
    const { value } = node;
    if (!own || !value) return [];
    const [step] = node.path;
    const { where } = step;
    const reads = node.fn === "list" || node.fn === "only" ? "text" : "taken";
    let candidates: RelatedElement[];
    try {
      candidates = this.take(elementId, step.selector);
      if (where) {
        candidates = candidates.filter((candidate) => {
          this.spendOnRelated(where, candidate);
          return this.truth(where, { focus: candidate, own, top: false }, true);
        });
      }
    } catch {
      return [];
    }
    const lacksIt = (reference: ReferenceExpr, focus: RelatedElement) => {
      try {
        this.resolveValue(reference, { focus, own, top: false, reads });
        return false;
      } catch (error) {
        // A reference that is a mistake for another reason is reported as such.
        return error instanceof NotThereError;
      }
    };
    const found = new Map<string, { name: string; lacking: RelatedElement[]; total: number }>();
    for (const reference of frameReferences(value).filter(aboutRelated)) {
      const lacking = candidates.filter((candidate) => lacksIt(reference, candidate));
      // None has it: the aggregate adds up nothing, which is reported apart.
      if (lacking.length === 0 || lacking.length === candidates.length) continue;
      const name = reference.name.trim();
      found.set(`${reference.scope}\u0000${name.toLowerCase()}`, { name, lacking, total: candidates.length });
    }
    return Array.from(found.values());
  }

  // --- Balance spaces: stocks, at rest or over time --------------------------

  /** The time a space's element lives in; undefined outside every space with a time span. */
  private readonly clockOfElement = new Map<string, { clock: Clock; unit: TimeUnit }>();
  private readonly restingSpace = new Map<string, GraphSpace>();
  private clocks: Clock[] = [];
  private readonly runs = new Map<Clock, Followed | { error: unknown } | "running">();
  private readonly spaceErrors = new Map<string, SpaceProblem>();
  private settledSpaces = true;
  /** The moments at which rates jump, found where a formula compares the time, while a span is followed. */
  private jumps: Set<number> | null = null;
  /** The same moments of a span, found whenever a value was calculated at one of its moments. */
  private readonly turns = new Map<Clock, Set<number>>();
  private readonly jumpOf = new WeakMap<Expr, Map<string, number>>();
  /** Added to the time a comparison reads, to see how it answers. */
  private timeShift = 0;

  private readSpaces(spaces: GraphSpace[]) {
    for (const space of spaces) {
      const { time } = space;
      if (!time) {
        for (const id of space.members) if (!this.restingSpace.has(id)) this.restingSpace.set(id, space);
        continue;
      }
      const seconds = secondsOf(time.unit);
      const clock: Clock = { spaces: [{ ...space, time }], unit: time.unit, span: time.span * seconds, step: time.step * seconds };
      this.clocks.push(clock);
      for (const id of space.members) if (!this.clockOfElement.has(id)) this.clockOfElement.set(id, { clock, unit: time.unit });
    }
    this.settledSpaces = !spaces.some((space) => this.stocksOf(space.members).length > 0);
  }

  private stocksOf(ids: Iterable<string>): StockPlace[] {
    const found = new Map<string, StockPlace>();
    for (const id of Array.from(ids)) {
      const element = this.elements.get(id);
      for (const attribute of element?.attributes ?? []) {
        if (attribute.type === "stock") found.set(this.key(id, attribute.id), { key: this.key(id, attribute.id), element: element!, attribute });
      }
    }
    return Array.from(found.values());
  }

  /** A map whose entries belong to the innermost moment they were calculated from. */
  private layered<T extends { reads?: number } | Error>(layer: "memo" | "failed") {
    type Layer = Map<string, T>;
    /** Innermost first. What is shown at the end of the span does not hold during it. */
    const layers = (): Layer[] => [
      ...[...this.moments].reverse().map((moment) => moment[layer] as unknown as Layer),
      ...(this.inSpan() ? [] : [this.shownAtEnd[layer] as unknown as Layer]),
      this.lasting[layer] as unknown as Layer,
    ];
    return {
      get: (key: string): T | undefined => {
        if (this.moments.length === 0 && this.clocks.length === 0) return (this.lasting[layer] as unknown as Layer).get(key);
        for (const map of layers()) {
          const found = map.get(key);
          if (found) return found;
        }
        return undefined;
      },
      set: (key: string, value: T) => {
        const { reads, on } = this.stack[this.stack.length - 1] ?? { reads: 0, on: 0n };
        const place = this.layerFor(reads);
        const { state } = place as Partial<Moment>;
        const kept = layer === "memo" && reads ? { ...value, reads, ...(state ? { on } : {}) } : value;
        (place[layer] as unknown as Layer).set(key, kept as T);
        if (!state || layer !== "memo") return;
        const keys = state.keys.get(on);
        if (keys) keys.push(key);
        else state.keys.set(on, [key]);
      },
      delete: (key: string) => layers().forEach((map) => map.delete(key)),
      entries: (): Array<[string, T]> => layers().flatMap((map) => Array.from(map)),
    };
  }

  /** Whether a moment of a time span is being looked at. */
  private inSpan() {
    return this.moments.some((moment) => moment.clock !== null);
  }

  /** Where a value that was calculated from these moments is remembered: with the innermost of them. */
  private layerFor(reads: number) {
    const moments = reads & ~(AT_END | OTHER_SPAN | OWN_SPAN);
    if (moments) return this.moments[31 - Math.clz32(moments)];
    return reads & AT_END ? this.shownAtEnd : this.lasting;
  }

  /** Notes that the attribute being calculated depends on these moments, and on what of a followed state: everything, unless said. */
  private touch(reads: number, on: bigint = reads ? EVERYTHING : 0n) {
    const top = this.stack[this.stack.length - 1];
    if (!top) return;
    top.reads |= reads;
    top.on |= on;
  }

  /** Runs `work` apart from the calculation in progress, looking at these moments. Says which of them it read. */
  private aside<T>(moments: Moment[], work: () => T): { result: T; reads: number } {
    const saved = { moments: this.moments, stack: this.stack, inProgress: this.inProgress, solving: this.solving, explaining: this.explaining, shift: this.timeShift };
    const entry = { key: "", label: "a balance space", place: { elementId: "", attributeId: "" }, reads: 0, on: 0n };
    this.moments = moments;
    this.stack = [entry];
    this.inProgress = new Set();
    this.solving = null;
    this.explaining = null;
    this.timeShift = 0;
    try {
      return { result: work(), reads: entry.reads };
    } finally {
      this.moments = saved.moments;
      this.stack = saved.stack;
      this.inProgress = saved.inProgress;
      this.solving = saved.solving;
      this.explaining = saved.explaining;
      this.timeShift = saved.shift;
    }
  }

  /**
   * Every balance space with stocks, once, before anything else is
   * calculated: a space found only while a loop is being solved would take
   * the loop's guesses for values.
   */
  private settleSpaces() {
    this.settledSpaces = true;
    if (this.probe) return;
    for (const clock of [...this.clocks]) if (this.clocks.includes(clock)) this.follow(clock);
    for (const space of Array.from(new Set(this.restingSpace.values()))) {
      for (const { element, attribute } of this.stocksOf(space.members).slice(0, 1)) {
        try {
          this.attributeValue(element, attribute);
        } catch {
          // Remembered for the space's stocks.
        }
      }
    }
  }

  private stockValue(element: GraphElement, attribute: GraphAttribute, key: string): FormulaValue {
    const label = `"${attribute.name}" of ${element.name || "an element"}`;
    if (this.probe) return 0;
    for (let index = this.moments.length - 1; index >= 0; index -= 1) {
      const moment = this.moments[index];
      const value = moment.stocks.get(key) ?? moment.start?.(key);
      if (value === undefined) continue;
      this.touch(moment.clock ? (1 << index) | OWN_SPAN : 1 << index, moment.state?.bitOf.get(key));
      return value;
    }
    const clock = this.clockOfElement.get(element.id)?.clock;
    if (clock) {
      const during = this.moments.find((moment) => moment.clock)?.clock;
      if (during && during !== clock && Math.abs(during.span - clock.span) <= 1e-9 * clock.span) {
        const at = this.moments.findIndex((moment) => moment.clock);
        this.touch(1 << at);
        if (this.runs.get(during) === "running") {
          // Found only now: these spaces turn on each other, and are followed together from the start (see `follow`).
          this.joins.add(clock);
          throw new Error(`${label} is followed together with the balance space that reads it.`);
        }
        const run = this.follow(clock);
        if ("error" in run) throw run.error;
        return this.amountsAt(run, this.moments[at].time, this.moments[at].before)[run.stocks.findIndex((stock) => stock.key === key)];
      }
      if (during && during !== clock) {
        this.touch((1 << this.moments.findIndex((moment) => moment.clock)) | OTHER_SPAN);
        throw new Error(
          `${label} is followed over ${timeText(clock.span, clock.unit)} ("${clock.spaces[0].name}"), but is read over ${timeText(during.span, during.unit)} ("${during.spaces[0].name}"). Give both balance spaces the same time span.`,
        );
      }
      const run = this.follow(clock);
      if ("error" in run) throw run.error;
      this.touch(AT_END);
      return run.points[run.points.length - 1].values[run.stocks.findIndex((stock) => stock.key === key)];
    }
    const space = this.restingSpace.get(element.id);
    if (!space) throw new FormulaPendingError(`${label} is a Stock, but ${element.name || "the element"} ${NO_BALANCE_SPACE}`);
    return this.atRest(space, key);
  }

  /** Spaces found to be read by the ones being followed. */
  private readonly joins = new Set<Clock>();

  /** The amounts of a followed span at any of its times; at a jump, those just before it or from it on. */
  private amountsAt({ points }: Followed, time: number, before: boolean): number[] {
    const next = before ? points.findIndex((point) => point.time >= time) : points.findIndex((point) => point.time > time);
    if (next < 0) return points[points.length - 1].values;
    return next === 0 ? points[0].values : between(points[next - 1], points[next], time);
  }

  private stockNode(stock: StockPlace): StockExpr {
    const formula = stock.attribute.formula?.trim();
    if (!formula) throw new FormulaPendingError(`"${stock.attribute.name}" of ${stock.element.name || "an element"} has no start and no rate of change yet.`);
    return this.parse(formula, "stock", stock.attribute.of) as StockExpr;
  }

  /** A part of a stock's formula, with whose it is in what goes wrong. */
  private stockPart(stock: StockPlace, node: Expr): number {
    try {
      this.spendOn(node, stock.element);
      return numberOf(this.valueIn(node, { focus: stock.element, own: stock.element, top: true }));
    } catch (error) {
      const named = `"${stock.attribute.name}" of ${stock.element.name || "an element"}: ${(error as Error).message}`;
      if (error instanceof FormulaPendingError) throw new FormulaPendingError(named);
      throw new Error(named);
    }
  }

  /** The amounts per second the stocks change by, in a moment. Of a followed span, only what the change of the state reaches is calculated again. */
  private ratesIn(moment: Moment, stocks: StockPlace[]) {
    const nodes = stocks.map((stock) => this.stockNode(stock));
    const bits = stocks.map((_, index) => 1n << BigInt(index));
    const time = 1n << BigInt(stocks.length);
    const state: FollowedState | undefined = moment.clock ? { bitOf: new Map(stocks.map((stock, index) => [stock.key, bits[index]])), time, keys: new Map() } : undefined;
    moment.state = state;
    /** The rates as last calculated, with what each was calculated from. */
    const known: Array<{ rate: number; on: bigint } | undefined> = stocks.map(() => undefined);
    let last: { values: number[]; time: number; before: boolean } | null = null;
    const forget = (values: number[]) => {
      let changed = 0n;
      if (!last || !state) changed = EVERYTHING;
      else {
        if (last.time !== moment.time || last.before !== moment.before) changed |= time;
        for (let index = 0; index < values.length; index += 1) if (!Object.is(values[index], last.values[index])) changed |= bits[index];
      }
      last = { values: [...values], time: moment.time, before: moment.before };
      if (changed === 0n) return;
      moment.failed.clear();
      if (changed === EVERYTHING) {
        moment.memo.clear();
        state?.keys.clear();
        known.fill(undefined);
        return;
      }
      state!.keys.forEach((keys, on) => {
        if (!(on & changed)) return;
        for (const key of keys) moment.memo.delete(key);
        state!.keys.delete(on);
      });
      known.forEach((entry, index) => {
        if (entry && entry.on & changed) known[index] = undefined;
      });
    };
    return (values: number[]) => {
      // The solver asks once for each stock, and then solves as many equations.
      this.work.spend((stocks.length * stocks.length) / 100);
      forget(values);
      stocks.forEach((stock, index) => moment.stocks.set(stock.key, values[index]));
      return stocks.map((stock, index) => {
        const found = known[index];
        if (found) return found.rate;
        const top = this.stack[this.stack.length - 1];
        const before = top.on;
        top.on = 0n;
        const rate = this.stockPart(stock, nodes[index].rate) / secondsOf(nodes[index].per);
        known[index] = { rate, on: top.on };
        top.on |= before;
        return rate;
      });
    };
  }

  /** What the stocks that are on or off turn to in a state of the span. */
  private switchesIn(moment: Moment, stocks: StockPlace[], calculate: (time: number, values: number[], before: boolean) => unknown): TimeProblem["switched"] {
    const switches = stocks.flatMap((stock, index) => {
      const { turns } = this.stockNode(stock);
      return turns ? [{ stock, index, turns }] : [];
    });
    if (switches.length === 0) return undefined;
    return (time, values, before) => {
      calculate(time, values, before);
      let after: number[] | null = null;
      for (const { stock, index, turns } of switches) {
        const on = values[index] === 1;
        const { element } = stock;
        if (this.truth(on ? turns.off : turns.on, { focus: element, own: element, top: true }, true) !== true) continue;
        after ??= [...values];
        after[index] = on ? 0 : 1;
      }
      return after;
    };
  }

  /**
   * The starts of the stocks, in the moment the span begins: calculated where
   * a start is given (one may read another), and for `starts at steady` the
   * amounts at which nothing would change under the conditions of that
   * moment. `guess` stands in for a start that is not known.
   */
  private startIn(moment: Moment, stocks: StockPlace[], guess: boolean): number[] {
    const starts = new Map<string, number>();
    const byKey = new Map(stocks.map((stock) => [stock.key, stock]));
    const steady = stocks.filter((stock) => !this.stockNode(stock).start);
    const busy = new Set<string>();
    const steadyKeys = new Set(steady.map((stock) => stock.key));
    moment.start = (key) => {
      const known = starts.get(key);
      if (known !== undefined) return known;
      const stock = byKey.get(key);
      if (!stock) return undefined;
      if (steadyKeys.has(key)) return 1;
      const label = `"${stock.attribute.name}" of ${stock.element.name || "an element"}`;
      if (busy.has(key)) throw new Error(`The start of ${label} depends on itself.`);
      busy.add(key);
      try {
        const start = this.stockPart(stock, this.stockNode(stock).start!);
        starts.set(key, start);
        return start;
      } catch (error) {
        if (!guess) throw error;
        starts.set(key, 1);
        return 1;
      } finally {
        busy.delete(key);
      }
    };
    try {
      for (const stock of stocks) if (!steadyKeys.has(stock.key)) moment.start(stock.key);
    } finally {
      delete moment.start;
    }
    starts.forEach((value, key) => moment.stocks.set(key, value));
    if (steady.length > 0 && !guess) {
      const found = this.settleIn(moment, steady, steady.map(() => 1));
      steady.forEach((stock, index) => starts.set(stock.key, found[index]));
    }
    moment.memo.clear();
    moment.failed.clear();
    return stocks.map((stock) => starts.get(stock.key) ?? 1);
  }

  /** The amounts at which none of these stocks changes, in a moment. */
  private settleIn(moment: Moment, stocks: StockPlace[], start: number[]): number[] {
    // Whether it stays there is found by solving the equations once for each stock.
    this.work.spend(stocks.length ** 4 / 3000);
    const rates = this.ratesIn(moment, stocks);
    const sizes = (values: number[]) => values.map((value) => Math.abs(value));
    let settled = settle(rates, start, sizes(start));
    // Once more from there, now that the size of each amount is known.
    if ("values" in settled) {
      const again = settle(rates, settled.values, sizes(settled.values));
      if ("values" in again) settled = again;
    }
    if ("values" in settled) return settled.values;
    if (settled.problem !== "never") throw new Error(settled.problem);
    const stock = stocks[settled.index!];
    const { per } = this.stockNode(stock);
    const rate = settled.rate! * secondsOf(per);
    throw new Error(
      `"${stock.attribute.name}" of ${stock.element.name || "an element"} never settles: it goes on changing by ${Number(rate.toPrecision(4))} per ${per}, whatever the amounts are`,
    );
  }

  /** The value of a stock in a balance space without a time span: where its space comes to rest. */
  private atRest(space: GraphSpace, key: string): number {
    const stocks = this.stocksOf(space.members).filter((stock) => !this.clockOfElement.has(stock.element.id) && this.restingSpace.get(stock.element.id) === space);
    // A loop being solved around this has guesses among its values: they are not looked at.
    const outer = this.solving ? this.moments.map((moment) => ({ ...moment, memo: new Map<string, Memo>(), failed: new Map() })) : this.moments;
    const switching = stocks.find((stock) => this.stockNode(stock).turns);
    if (switching) {
      throw new Error(
        `"${switching.attribute.name}" of ${switching.element.name || "an element"} turns on and off over time. Give the balance space "${space.name}" a time span.`,
      );
    }
    const moment: Moment = { clock: null, time: 0, before: false, stocks: new Map(), memo: new Map(), failed: new Map() };
    const own = 1 << outer.length;
    let reads = (own - 1) | (this.clocks.length > 0 && !this.inSpan() ? AT_END : 0);
    try {
      const solved = this.aside([...outer, moment], () => this.settleIn(moment, stocks, this.startIn(moment, stocks, true)));
      reads = solved.reads & ~own;
      this.rememberAt(reads, stocks.map((stock, index) => [stock.key, { value: solved.result[index] }]));
      this.touch(reads);
      return solved.result[stocks.findIndex((stock) => stock.key === key)];
    } catch (error) {
      const told = this.spaceError(space, error, null);
      this.rememberAt(reads, stocks.map((stock) => [stock.key, { error: told }]));
      this.touch(reads);
      throw told;
    }
  }

  private rememberAt(reads: number, memos: Array<[string, Memo]>) {
    const map = this.layerFor(reads).memo;
    for (const [key, memo] of memos) map.set(key, reads ? { ...memo, reads } : memo);
  }

  private spaceError(space: GraphSpace, error: unknown, time: string | null): Error {
    const message = `${time ? `At ${time}: ` : ""}${(error as Error).message.replace(/\.$/, "")}.`;
    const told = `The stocks of balance space "${space.name}" have no values. ${message}`;
    this.spaceErrors.set(space.id, { spaceId: space.id, space: space.name, message });
    return isFormulaPending(error) ? new FormulaPendingError(told) : new Error(told);
  }

  /** The stocks of the spaces that share a time span, followed over it. */
  private follow(clock: Clock): Followed | { error: unknown } {
    const known = this.runs.get(clock);
    if (known === "running") return { error: new Error("The balance space's stocks depend on where they end.") };
    if (known) return known;
    this.runs.set(clock, "running");
    const stocks = this.stocksOf(clock.spaces.flatMap((space) => space.members));
    const same = rememberedRuns.get(this.fingerprint(clock));
    if (same) {
      this.runs.set(clock, { clock, stocks, points: same, moments: [] });
      return this.runs.get(clock) as Followed;
    }
    const savedJumps = this.jumps;
    const jumps = new Set<number>();
    this.jumps = jumps;
    let result: Followed | { error: unknown };
    try {
      const moment: Moment = { clock, time: 0, before: false, stocks: new Map(), memo: new Map(), failed: new Map() };
      const points = this.aside([moment], () => {
        const start = this.startIn(moment, stocks, false);
        const calculate = this.ratesIn(moment, stocks);
        const rates = (time: number, values: number[], before: boolean) => {
          moment.time = time;
          moment.before = before;
          return calculate(values);
        };
        const sorted = () => Array.from(jumps).sort((a, b) => a - b);
        const nextBreak = (time: number) => sorted().find((jump) => jump > time) ?? null;
        const first = rates(0, start, false);
        // How large an amount is: as it starts, or what flows in over a thousandth of the span.
        const typical = start.map((value, index) => Math.max(Math.abs(value), (Math.abs(first[index]) * clock.span) / 1000));
        const switches = stocks.map((stock) => this.stockNode(stock).turns !== undefined);
        const switched = this.switchesIn(moment, stocks, rates);
        const run = (sizes: number[]) => followOverTime({ start, span: clock.span, step: clock.step, typical: sizes, rates, nextBreak, switched, switches });
        const followed = run(typical);
        // An amount that starts at 0 with nothing flowing in was taken to be about 1: again, now that its size is known.
        const largest = start.map((_, index) => Math.max(...followed.map((point) => Math.abs(point.values[index]))));
        const wrong = typical.some((size, index) => !switches[index] && size === 0 && largest[index] > 0 && largest[index] < 100);
        return wrong ? run(typical.map((size, index) => size || largest[index])) : followed;
      }).result;
      result = { clock, stocks, points, moments: [] };
      rememberRun(this.fingerprint(clock), points);
    } catch (error) {
      const at = error instanceof TimeSolverError && error.time > 0 ? timeText(error.time, clock.unit) : null;
      const cause = error instanceof TimeSolverError ? (error.reason ?? error) : error;
      const told = clock.spaces.map((space) => this.spaceError(space, cause, at));
      result = { error: told[0] };
    } finally {
      this.jumps = savedJumps;
    }
    if (this.joins.size > 0) {
      // One of them was read on the way: all of them once more, as one.
      for (const other of Array.from(this.joins)) {
        clock.spaces.push(...other.spaces);
        clock.step = Math.min(clock.step, other.step);
        this.runs.delete(other);
        this.clocks = this.clocks.filter((candidate) => candidate !== other);
        this.clockOfElement.forEach((place, id) => {
          if (place.clock === other) this.clockOfElement.set(id, { ...place, clock });
        });
      }
      this.joins.clear();
      this.spansNear.clear();
      for (const space of clock.spaces) this.spaceErrors.delete(space.id);
      this.runs.delete(clock);
      return this.follow(clock);
    }
    this.runs.set(clock, result);
    return result;
  }

  /**
   * All a span's course can depend on: the model without its calculated
   * values. The editor calculates again whenever the model changes, and most
   * changes (a value written back, a description, a move) are none to this.
   */
  private fingerprint(clock: Clock): string {
    this.modelText ??= JSON.stringify([
      this.graph.elements.map(({ id, name, type, typeId, attributes }) => [id, name, type, typeId, attributes.map(contentOf)]),
      this.graph.relationships.map(({ attributes, ...relationship }) => [relationship, attributes?.map(contentOf)]),
      Array.from(this.typeParents ?? [], ([id, parents]) => [id, Array.from(parents)]),
      Array.from(this.typeNames ?? []),
      Array.from(this.graph.interfaceTypes ?? []),
      this.graph.spaces?.map(({ id, members, time }) => [id, members, time]),
    ]);
    return `${JSON.stringify(clock.spaces.map((space) => space.id))}\u0000${this.modelText}`;
  }

  private modelText: string | null = null;

  /** Runs `work` with the model as it is at a point of a followed span. */
  private atPoint<T>(run: Followed, index: number, work: () => T): T {
    const point = run.points[index];
    const moment = (run.moments[index] ??= {
      ...this.momentOf(run, point.time, point.values, point.before || index === run.points.length - 1),
      rates: new Map(run.stocks.map((stock, at) => [stock.key, point.rates[at]])),
    });
    return this.aside([moment], work).result;
  }

  private momentOf(run: Followed, time: number, values: number[], before = false): Moment {
    return {
      clock: run.clock,
      time,
      before,
      stocks: new Map(run.stocks.map((stock, index) => [stock.key, values[index]])),
      memo: new Map(),
      failed: new Map(),
    };
  }

  /** The span an expression about time is meant for, and the unit it counts it in. */
  private clockAt(element: GraphElement): { clock: Clock; unit: TimeUnit } {
    const during = this.moments.find((moment) => moment.clock)?.clock;
    const own = this.clockOfElement.get(element.id);
    if (own) return own;
    const clock = during ?? this.spanNear(element.id);
    if (clock) return { clock, unit: clock.unit };
    throw new FormulaPendingError(
      this.clocks.length > 1
        ? `${element.name || "The element"} is in none of the balance spaces with a time span and is not related to one alone, so it is not said which time is meant.`
        : `Time only passes in a balance space with a time span, and ${element.name || "the element"} is in none.`,
    );
  }

  private readonly spansNear = new Map<string, Clock | null>();
  /**
   * The span an element outside every balance space is looked at over: that
   * of the spaces it is related to, over other elements outside if need be
   * (the feed of a loop is in the loop's time), or that of all of them. Null
   * when those spans differ.
   */
  private spanNear(elementId: string): Clock | null {
    const all = this.sameSpan(this.clocks);
    if (all || this.clocks.length === 0) return all;
    const known = this.spansNear.get(elementId);
    if (known !== undefined) return known;
    // A relationship is in the time of what it joins.
    const link = this.relationshipOfLink.get(elementId);
    const start = link ? [link.source, link.target] : [elementId];
    const seen = new Set(start);
    const reached = new Set<Clock>();
    for (let ring = start; ring.length > 0 && reached.size === 0; ) {
      const next: string[] = [];
      for (const id of ring) {
        const others = [...(this.outgoing.get(id) ?? []).map(({ target }) => target), ...(this.incoming.get(id) ?? []).map(({ source }) => source)];
        for (const other of others) {
          if (seen.has(other)) continue;
          seen.add(other);
          const place = this.clockOfElement.get(other);
          if (place) reached.add(place.clock);
          else next.push(other);
        }
      }
      ring = next;
    }
    const found = this.sameSpan(Array.from(reached));
    this.spansNear.set(elementId, found);
    return found;
  }

  /** These spaces' span, when they all have the same. */
  private sameSpan([first, ...others]: Clock[]): Clock | null {
    return first && others.every((clock) => Math.abs(clock.span - first.span) <= 1e-9 * first.span) ? first : null;
  }

  private overSpan(node: TimeExpr, frame: Frame): FormulaValue {
    const { clock, unit } = this.clockAt(frame.focus);
    const index = this.moments.findIndex((moment) => moment.clock);
    if (node.kind === "time") {
      const seconds = secondsOf(node.unit ?? unit);
      if (index < 0) this.touch(AT_END);
      if (index < 0) return (clock.span + this.timeShift) / seconds;
      this.touch((1 << index) | OWN_SPAN, this.moments[index].state?.time);
      return (this.moments[index].time + this.timeShift) / seconds;
    }
    const run = this.runs.get(clock) === "running" ? null : this.follow(clock);
    if (!run) throw new Error("A value over the whole time span cannot be read by what is followed over it.");
    if ("error" in run) throw run.error;
    const inner: Frame = { ...frame, explanations: null };
    if (node.kind === "when") return this.firstTime(run, () => this.truth(node.condition, inner, true) === true) / secondsOf(node.unit ?? unit);
    const value = () => this.valueIn(node.value, inner);
    if (node.kind === "moment") {
      if (node.at === "start") return this.atPoint(run, 0, value);
      if (node.at === "end") return this.atPoint(run, run.points.length - 1, value);
      const time = numberOf(this.valueIn(node.at, inner)) * secondsOf(node.unit ?? unit);
      if (time < 0 || time > clock.span * (1 + 1e-12)) {
        throw new Error(`${timeText(time, node.unit ?? unit)} is not in the balance space's time span of 0 to ${timeText(clock.span, clock.unit)}.`);
      }
      return this.atTime(run, time, value);
    }
    if (node.fn === "min" || node.fn === "max") {
      const amounts = this.stops(run, () => numberOf(value())).map((stop) => stop.value);
      return node.fn === "min" ? Math.min(...amounts) : Math.max(...amounts);
    }
    const [total] = this.integrals(run, () => [numberOf(value())]);
    return node.fn === "avg" ? total / clock.span : total / secondsOf(node.unit ?? unit);
  }

  /** What values add up to over a span, a second each: Simpson's rule on each step, with the stocks in the middle of it. */
  private integrals(run: Followed, read: () => number[]): number[] {
    const stops = this.stops(run, read);
    const totals = stops[0].value.map(() => 0);
    for (let index = 1; index < stops.length; index += 1) {
      const [from, to] = [stops[index - 1], stops[index]];
      if (to.time <= from.time) continue;
      const middle = this.atTime(run, (from.time + to.time) / 2, read);
      totals.forEach((_, value) => (totals[value] += ((to.time - from.time) / 6) * (from.value[value] + 4 * middle[value] + to.value[value])));
    }
    return totals;
  }

  /**
   * A value at every point of a followed span, and just before and from each
   * moment on at which it turns with the time. The solver stops at such a
   * moment only when a stock depends on it.
   */
  private stops<T>(run: Followed, read: () => T): Array<{ time: number; value: T }> {
    const { points, clock } = run;
    const stops = points.map(({ time }, index) => ({ time, value: this.atPoint(run, index, read) }));
    const turns = Array.from(this.turns.get(clock) ?? []).sort((a, b) => a - b);
    let next = 0;
    for (const turn of turns) {
      while (next < stops.length && stops[next].time < turn - 1e-10 * clock.span) next += 1;
      const met = (index: number) => index < stops.length && Math.abs(stops[index].time - turn) <= 1e-10 * clock.span;
      if (met(next) && met(next + 1)) continue;
      const at = (before: boolean) => ({
        time: turn,
        value: this.aside([this.momentOf(run, turn, this.amountsAt(run, turn, before), before)], read).result,
      });
      stops.splice(next, 0, at(true), ...(met(next) ? [] : [at(false)]));
    }
    return stops;
  }

  /** The model at any time of a followed span. */
  private atTime<T>(run: Followed, time: number, work: () => T, hint?: number): T {
    const { points } = run;
    const next = hint ?? points.findIndex((point) => point.time > time);
    if (next < 0) return this.atPoint(run, points.length - 1, work);
    if (points[next - 1]?.time === time) return this.atPoint(run, next - 1, work);
    return this.aside([this.momentOf(run, time, between(points[next - 1], points[next], time))], work).result;
  }

  /** The first moment, in seconds, at which `holds` does. */
  private firstTime(run: Followed, holds: () => boolean): number {
    const points = this.stops(run, holds);
    const at = points.findIndex((stop) => stop.value);
    if (at < 0) throw new FormulaPendingError(`The condition does not hold at any moment of the time span of ${timeText(run.clock.span, run.clock.unit)}.`);
    if (at === 0 || points[at].time === points[at - 1].time) return points[at].time;
    let [low, high] = [points[at - 1].time, points[at].time];
    while (high - low > 1e-10 * run.clock.span) {
      const middle = (low + high) / 2;
      if (this.atTime(run, middle, holds)) high = middle;
      else low = middle;
    }
    return high;
  }

  /**
   * A comparison with the time, `time < 6`: at 6 it turns, so just before 6
   * it still holds. The moment it turns is noted, so that the solver stops
   * there. Null when it is not a comparison of numbers.
   */
  private comparesTime(left: Expr, operator: ConditionOperator, right: Expr, frame: Frame): Verdict | null {
    const index = this.moments.findIndex((moment) => moment.clock);
    if (operator === "contains") return null;
    const { clock, unit } = this.clockAt(frame.focus);
    const moment = index < 0 ? null : this.moments[index];
    // Far below what a time is given to, far above the rounding of its calculation.
    const instant = 1e-9 * clock.span;
    const nudge = moment === null || moment.before ? -instant : 0;
    const difference = (shift: number): number => {
      const saved = this.timeShift;
      this.timeShift = shift;
      try {
        return numberOf(this.valueIn(left, frame)) - numberOf(this.valueIn(right, frame));
      } finally {
        this.timeShift = saved;
      }
    };
    const now = difference(nudge);
    if (moment) this.noteJump(left, "", frame, moment, clock, difference);
    // Two times are the same when less than an instant apart, in the unit they are compared in.
    const same = instant / secondsOf(unit) / 10;
    const compared = Math.abs(now) <= same ? 0 : now;
    return compareNumbers(compared, operator as ComparisonOperator, 0);
  }

  /**
   * A time looked up in a table (`step([day], time in h)`). Where the table
   * turns, the span is followed up to that moment and from it on, and just
   * before it the row before still holds.
   */
  private timeKey(key: Expr, points: number[], jumps: boolean, frame: Frame): FormulaValue {
    const moment = this.moments.find((candidate) => candidate.clock);
    const { clock } = this.clockAt(frame.focus);
    const at = (shift: number): number => {
      const saved = this.timeShift;
      this.timeShift = shift;
      try {
        return numberOf(this.valueIn(key, frame));
      } finally {
        this.timeShift = saved;
      }
    };
    if (moment) {
      for (const point of points) this.noteJump(key, `${point}`, frame, moment, clock, (shift) => at(shift) - point);
    }
    if (!jumps) return at(0);
    const instant = 1e-9 * clock.span;
    return at(!moment || moment.before ? -instant : instant);
  }

  /**
   * A value looked up in a table's rows. A calculated number is the number in
   * the table that is shown the same, as in a comparison: 0.7 + 0.1 is in a
   * row for >= 0.8. One that is entered counts as entered.
   */
  private shownKey(key: Expr, points: number[], frame: Frame, lookedUp: boolean): FormulaValue {
    const value = this.valueIn(key, frame, lookedUp);
    const entered = literalValue(key) !== null || (key.kind === "reference" && !isCalculatedAttribute(this.resolve(key, frame).attribute));
    if (typeof value !== "number" || entered || points.includes(value)) return value;
    const shown = formatCalculatedValue(value);
    return points.find((point) => formatCalculatedValue(point) === shown) ?? value;
  }

  /** Notes when a side turns that is not asked now: `time > 3 and time < 4` turns at 4 too, though before 3 only the first is asked. */
  private noteTurns(condition: Expr, frame: Frame) {
    if (condition.kind === "and" || condition.kind === "or") {
      this.noteTurns(condition.left, frame);
      this.noteTurns(condition.right, frame);
    } else if (this.inSpan() && condition.kind === "compare" && condition.right && (readsTime(condition.left) || readsTime(condition.right))) {
      try {
        this.comparesTime(condition.left, condition.operator, condition.right, frame);
      } catch {
        // Its own message comes when it is asked.
      }
    }
  }

  /** Notes when a comparison with the time turns, where its sides are straight lines over time. */
  private noteJump(left: Expr, which: string, frame: Frame, moment: Moment, clock: Clock, difference: (shift: number) => number) {
    const at = `${frame.own.id}\u0000${frame.focus.id}\u0000${(frame.focus as RelatedElement).via?.id ?? ""}\u0000${which}`;
    const known = this.jumpOf.get(left) ?? new Map<string, number>();
    this.jumpOf.set(left, known);
    const noted = known.get(at);
    if (noted !== undefined && noted > moment.time) {
      this.jumps?.add(noted);
      return;
    }
    const here = difference(0);
    const reach = 0.01 * clock.span;
    const slope = (difference(reach) - here) / reach;
    if (slope === 0 || !Number.isFinite(slope)) return;
    const turn = -here / slope;
    if (turn <= 1e-11 * clock.span || moment.time + turn >= clock.span) return;
    if (Math.abs(difference(turn)) > 1e-9 * Math.max(Math.abs(here), Math.abs(slope) * clock.span)) return;
    // As a person would write it: 8100 s, not 8099.999999999993 s.
    const jump = Number((moment.time + turn).toPrecision(13));
    const turns = this.turns.get(clock) ?? new Set<number>();
    this.turns.set(clock, turns);
    // The same moment written in several formulas is one, whatever the rounding.
    const same = Array.from(turns).find((other) => Math.abs(other - jump) < 1e-10 * clock.span) ?? jump;
    known.set(at, same);
    turns.add(same);
    this.jumps?.add(same);
  }

  /** Why the stocks of balance spaces have no values, a line for each space. */
  spaceProblems(): SpaceProblem[] {
    if (!this.settledSpaces) this.settleSpaces();
    return Array.from(this.spaceErrors.values());
  }

  /** The stocks that are in no balance space, so that nothing says how they are looked at. */
  stocksWithoutSpace(): Array<{ element: GraphElement; attribute: GraphAttribute }> {
    return this.stocksOf(this.elements.keys()).filter(({ element }) => !this.clockOfElement.has(element.id) && !this.restingSpace.has(element.id));
  }

  /** The unit time is counted in for an element: its balance space's; null when it is in none with a time span. */
  timeUnitOf(elementId: string): TimeUnit | null {
    return this.clockOfElement.get(elementId)?.unit ?? this.spanNear(elementId)?.unit ?? null;
  }

  /** The followed span a space shares, with the unit the space counts it in; null at rest or when it could not be followed. */
  private runOf(spaceId: string): { run: Followed; unit: TimeUnit } | null {
    if (!this.settledSpaces) this.settleSpaces();
    const clock = this.clocks.find((candidate) => candidate.spaces.some((space) => space.id === spaceId));
    if (!clock) return null;
    const run = this.follow(clock);
    return "error" in run ? null : { run, unit: clock.spaces.find((space) => space.id === spaceId)!.time.unit };
  }

  /**
   * Looks at the model at every moment of a space's span: `look` is called
   * once for each, in order, with the time in the space's unit, and reads the
   * calculator as usual. It stops the walk by returning false. A moment at
   * which rates jump is looked at twice, just before and from it on.
   */
  overTime(spaceId: string, look: (time: number, index: number) => boolean | void): boolean {
    const found = this.runOf(spaceId);
    if (!found) return false;
    const { run, unit } = found;
    for (let index = 0; index < run.points.length; index += 1) {
      if (this.atPoint(run, index, () => look(run.points[index].time / secondsOf(unit), index)) === false) break;
    }
    return true;
  }

  /** What `read` gives, added up over a space's span in the space's unit of time. */
  integrate(spaceId: string, read: () => number[]): number[] {
    const found = this.runOf(spaceId);
    return found ? this.integrals(found.run, read).map((total) => total / secondsOf(found.unit)) : [];
  }

  /**
   * How fast an attribute changes, a second, at the moment `overTime` looks
   * at: a stock by its rate, and a value calculated from stocks by what it
   * gives a little before and after along the way the stocks move. 0 at rest.
   */
  changeOf(elementId: string, attributeId: string): number {
    const moment = this.moments.find((candidate) => candidate.clock);
    if (!moment?.rates) return 0;
    const exact = moment.rates.get(this.key(elementId, attributeId));
    if (exact !== undefined) return exact;
    const entries = Array.from(moment.stocks).map(([key, value]) => ({ key, value, rate: moment.rates!.get(key) ?? 0 }));
    const { span } = moment.clock!;
    // An amount that starts from 0 is measured by what flows in over a moment.
    const fastest = Math.max(0, ...entries.map(({ value, rate }) => (rate === 0 ? 0 : Math.abs(rate) / Math.max(Math.abs(value), Math.abs(rate) * span * 1e-3))));
    if (fastest === 0) return 0;
    const step = 1e-3 / fastest;
    const moved = (by: number) => {
      const stocks = new Map(entries.map(({ key, value, rate }) => [key, value + by * rate]));
      return this.aside([{ ...moment, stocks, memo: new Map(), failed: new Map() }], () => numberOf(this.value(elementId, attributeId))).result;
    };
    const after = moved(step);
    try {
      return (after - moved(-step)) / (2 * step);
    } catch {
      // Before it there is nothing to calculate: an amount below 0.
      return (after - moved(0)) / step;
    }
  }

  /**
   * Looks at what changes over a time span at every moment of it, first to
   * last, until `look` returns true (done with this item). Items that `read`
   * finds the same at all times are left out: whether one moves is tried at
   * a few moments. So are those that read a space with another span, whose
   * moments are not these. The moment comes in words ("At 3 h"). Gives the
   * items that move.
   */
  overMoments<T>(items: T[], read: (item: T) => unknown, look: (item: T, moment: string) => boolean | void): Set<T> {
    if (!this.settledSpaces) this.settleSpaces();
    const moving = new Set<T>();
    for (const clock of this.clocks) {
      const run = this.follow(clock);
      if ("error" in run) continue;
      const last = run.points.length - 1;
      const movesAt = (item: T, index: number) =>
        this.atPoint(run, index, () => {
          try {
            read(item);
          } catch {
            // What it read before it failed is what counts.
          }
          const { reads } = this.stack[0];
          this.stack[0].reads = 0;
          return (reads & OWN_SPAN) !== 0 && (reads & OTHER_SPAN) === 0;
        });
      let watched = items.filter((item) => [0, Math.floor(last / 2), last].some((index) => movesAt(item, index)));
      for (const item of watched) moving.add(item);
      for (let index = 0; index <= last && watched.length > 0; index += 1) {
        const moment = `At ${timeText(run.points[index].time, clock.unit)}`;
        watched = watched.filter((item) => !this.atPoint(run, index, () => look(item, moment)));
      }
    }
    return moving;
  }

  /** What `read` gives with the model as it is at one time of a space's span (in the space's unit); null when there is none. */
  atMoment<T>(spaceId: string, time: number, read: () => T): T | null {
    const found = this.runOf(spaceId);
    if (!found) return null;
    const seconds = Math.min(Math.max(time * secondsOf(found.unit), 0), found.run.clock.span);
    return this.atTime(found.run, seconds, read);
  }

  /** An attribute's values over a space's span. */
  curve(spaceId: string, elementId: string, attributeId: string): CurvePoint[] {
    const points: CurvePoint[] = [];
    this.overTime(spaceId, (time) => {
      let value: number | null = null;
      try {
        value = numberOf(this.value(elementId, attributeId));
      } catch {
        // Empty at this moment.
      }
      points.push({ time, value });
    });
    return points;
  }

  /** An element of the graph, or a relationship as `link` gives it. */
  element(id: string): GraphElement | undefined {
    const relationship = this.relationshipOfLink.get(id);
    return relationship ? this.links.get(relationship) : this.elements.get(id);
  }

  /**
   * Calculates an expression's value for an element: its references are the
   * element's attributes, its aggregates go over the element's related
   * elements. Throws as a formula does (FormulaPendingError when a value is missing).
   */
  evaluateFor(element: GraphElement, node: Expr): FormulaValue {
    return this.valueIn(node, { focus: element, own: element, top: true });
  }

  /**
   * The attribute a reference names in a frame: of the element the formula
   * or rule belongs to (never the attribute being calculated), or of the
   * related element the frame looks at (its own, or else its relationship's).
   * Throws as resolveAttributeReference does; a related element that has it
   * not throws a NotThereError.
   */
  private resolve(reference: ReferenceExpr, frame: Frame): { owner: GraphElement; attribute: GraphAttribute } {
    if (reference.scope === "source" || reference.scope === "target") return this.resolveEnd(reference.name, reference.scope, frame.own, wantedEntry(reference));
    const wanted = wantedEntry(reference);
    if (reference.scope === "above") return resolveAbove(reference.name, reference.above, wanted);
    if (reference.scope === "link") {
      if (frame.top) throw new Error(LINK_OUTSIDE);
      const via = (frame.focus as RelatedElement).via;
      if (!via) throw new NotThereError(`The relationship has no attribute "${reference.name}".`);
      try {
        return { owner: via, attribute: resolveAttributeReference(reference.name, via.attributes, undefined, wanted) };
      } catch (error) {
        if (error instanceof ListEntryError) throw error;
        throw new NotThereError((error as Error).message);
      }
    }
    if (frame.top) return { owner: frame.own, attribute: resolveAttributeReference(reference.name, frame.own.attributes, frame.exclude, wanted) };
    if (reference.scope === "own") return { owner: frame.own, attribute: resolveAttributeReference(reference.name, frame.own.attributes, undefined, wanted) };
    try {
      return resolveRelatedAttribute(reference.name, frame.focus, wanted);
    } catch (error) {
      if (error instanceof ListEntryError) throw error;
      throw new NotThereError((error as Error).message);
    }
  }

  /** What a reference names, seen from an element related to `own`; null when neither the element nor the relationship to it has it. */
  named(reference: ReferenceExpr, focus: RelatedElement, own: GraphElement): { owner: GraphElement; attribute: GraphAttribute } | null {
    const wanted = wantedEntry(reference) ?? "any";
    try {
      return this.resolve({ ...reference, picked: undefined, entry: undefined }, { focus, own, top: false });
    } catch (error) {
      if (!(error instanceof ListEntryError)) return null;
    }
    // It has a value for each entry of a list: the entry asked for, or any of them.
    const from = reference.scope === "own" ? [own] : reference.scope === "link" ? [focus.via] : [focus, focus.via];
    for (const owner of from) {
      if (!owner || !namesAnAttribute(reference.name, owner.attributes)) continue;
      try {
        return { owner, attribute: resolveAttributeReference(reference.name, owner.attributes, undefined, wanted) };
      } catch {
        return { owner, attribute: resolveAttributeReference(reference.name, owner.attributes, undefined, "any") };
      }
    }
    return null;
  }

  /** Whether an entered value is still empty. */
  isEmpty({ attribute }: { attribute: GraphAttribute }): boolean {
    return !isCalculatedAttribute(attribute) && String(attribute.value ?? "").trim() === "";
  }

  /** An expression's value for an element as a number or a text (a date as it is written). */
  plainValue(element: GraphElement, node: Expr): string | number {
    const value = this.evaluateFor(element, node);
    return value instanceof FormulaDate ? formatCalculatedValue(value) : value;
  }

  /**
   * What an expression reads for an element, in words: [spacing] = 565 m.
   * `written`: as it is in the text; `node`: as it is calculated.
   */
  withValue(written: Expr, node: Expr, focus: RelatedElement, own: GraphElement): string {
    const frame: Frame = { focus, own, top: own === focus };
    const found = written.kind === "reference" ? this.resolve(written, frame) : null;
    const value =
      written.kind === "field"
        ? fieldText(written.scope === "own" ? own : focus, written.field)
        : found
          ? String(this.currentValue(found.owner, found.attribute) ?? "")
          : formatCalculatedValue(this.valueIn(node, frame));
    const shown = found?.attribute.type === "boolean" ? (value === "true" ? "Yes" : "No") : value;
    return `${printExpression(written)} = ${shown || "nothing"}${found?.attribute.unit?.trim() && value ? ` ${found.attribute.unit.trim()}` : ""}`;
  }

  /** Whether something is being calculated for one moment, of a time span or while a balance space is worked out. */
  inMoment(): boolean {
    return this.moments.length > 0;
  }

  /** Finds what the formula of an element's or relationship's attribute reads; throws when there is no such attribute. */
  assertNames(owner: GraphElement, attribute: GraphAttribute, formula: Expr): void {
    const { of } = attribute;
    this.resolveEach(of ? forEntry(formula, { list: of.list.id, id: of.entry.id }) : formula, { focus: owner, own: owner, top: true, exclude: attribute.id });
  }

  /** A relationship in words: "feeds" from Mixer to Converter. */
  linkText(linkId: string): string {
    const relationship = this.relationshipOfLink.get(linkId);
    if (!relationship) return "a relationship";
    const nameOf = (id: string) => this.elements.get(id)?.name.trim() || "an unnamed element";
    return `${relationship.name.trim() ? `"${relationship.name.trim()}"` : "the relationship"} from ${nameOf(relationship.source)} to ${nameOf(relationship.target)}`;
  }

  /** The attribute of an end of the relationship a formula belongs to (#98). */
  resolveEnd(name: string, end: "source" | "target", own: GraphElement, wanted?: WantedEntry): { owner: GraphElement; attribute: GraphAttribute } {
    const relationship = this.relationshipOfLink.get(own.id);
    if (!relationship) throw new Error(ENDS_OUTSIDE);
    const owner = this.elements.get(relationship[end]);
    if (!owner) throw new FormulaPendingError(`The ${end} of ${own.name} is not in the model.`);
    try {
      return { owner, attribute: resolveAttributeReference(name, owner.attributes, undefined, wanted) };
    } catch (error) {
      if (error instanceof ListEntryError) throw error;
      throw new Error(`The ${end} has no such attribute. ${(error as Error).message}`);
    }
  }

  /** As `resolve`, for a side of a comparison. What a reference names does not change over time, so at the moments of a span it is looked up once. */
  private resolveCompared(reference: ReferenceExpr, frame: Frame): { owner: GraphElement; attribute: GraphAttribute } {
    if (this.moments.length === 0) return this.resolve(reference, frame);
    let ofReference = this.comparedInMoments.get(reference);
    if (!ofReference) this.comparedInMoments.set(reference, (ofReference = new WeakMap()));
    let known = ofReference.get(frame.focus);
    if (!known) ofReference.set(frame.focus, (known = []));
    const { own, top, exclude } = frame;
    this.work.spend(known.length / 100);
    const same = known.find((entry) => entry.own === own && entry.top === top && entry.exclude === exclude);
    if (same) return same.found;
    const found = this.resolve(reference, frame);
    known.push({ own, top, exclude, found });
    return found;
  }

  private readonly comparedInMoments = new WeakMap<
    ReferenceExpr,
    WeakMap<GraphElement, Array<Pick<Frame, "own" | "top" | "exclude"> & { found: { owner: GraphElement; attribute: GraphAttribute } }>>
  >();

  /** As `resolve`, for a value that is taken: list and only also read a related element's name, type and description (#189). */
  private resolveValue(reference: ReferenceExpr, frame: Frame): Resolved {
    if (frame.reads === "text" && !frame.top && reference.scope === "focus") {
      const field = elementFieldValue(reference.name, frame.focus);
      if (field !== null) return { field };
    }
    return this.resolve(reference, frame);
  }

  /**
   * What the references of an expression name in its frame, found before
   * anything is calculated: a mistake (an unknown attribute) then shows even
   * while another input is still empty, and a related element without one
   * of them (a NotThereError) can be left out as a whole. Of a related
   * element's frame, `own [x]` is read when it is reached.
   */
  private resolveAll(node: Expr, frame: Frame): Resolutions {
    if (this.moments.length === 0) return this.resolveEach(node, frame);
    // What a reference means does not change over time, only its value.
    const key = `${frame.own.id}\u0000${frame.exclude ?? ""}\u0000${frame.reads ?? ""}\u0000${frame.top}`;
    let ofNode = this.resolvedInMoments.get(node);
    if (!ofNode) this.resolvedInMoments.set(node, (ofNode = new WeakMap()));
    let ofFocus = ofNode.get(frame.focus);
    if (!ofFocus) ofNode.set(frame.focus, (ofFocus = new Map()));
    let resolved = ofFocus.get(key);
    if (!resolved) ofFocus.set(key, (resolved = this.resolveEach(node, frame)));
    return resolved;
  }

  private readonly resolvedInMoments = new WeakMap<Expr, WeakMap<GraphElement, Map<string, Resolutions>>>();

  private resolveEach(node: Expr, frame: Frame): Resolutions {
    const resolved: Resolutions = new Map();
    for (const reference of frameReferences(node, { values: (call) => this.perEntry(call, frame) })) {
      if (!frame.top && !aboutRelated(reference)) continue;
      resolved.set(reference, this.resolveValue(reference, frame));
    }
    return resolved;
  }

  private readonly entriesOf = new WeakMap<CallExpr, Map<string, Expr[] | null>>();

  /**
   * sum([flow]), where [flow] has a value for each entry of a list: the value
   * for each of them. Null when the call takes its values as they are written.
   */
  private perEntry(call: CallExpr, frame: Frame): Expr[] | null {
    if (!this.hasLists || !takesList(call)) return null;
    let known = this.entriesOf.get(call);
    if (!known) this.entriesOf.set(call, (known = new Map()));
    const key = `${frame.own.id}\u0000${frame.focus.id}\u0000${(frame.focus as RelatedElement).via?.id ?? ""}`;
    let values = known.get(key);
    if (values === undefined) {
      const list = this.listRead(call.args[0], frame);
      values = list && list.entries.map((entry) => forEntry(call.args[0], { list: list.id, id: entry.id }));
      known.set(key, values);
    }
    return values;
  }

  /** The list whose entries an expression's value differs by: that of an attribute it reads without picking an entry. */
  private listRead(node: Expr, frame: Frame): ValueList | null {
    if (!this.hasLists) return null;
    const paths: PathExpr[] = [];
    // What is already taken together, sum([flow]) inside, does not differ.
    const references = frameReferences(node, { values: (call) => (this.perEntry(call, frame) ? [] : null), path: (path) => paths.push(path) });
    for (const reference of references) {
      if (reference.picked) continue;
      try {
        const { list } = this.resolve({ ...reference, entry: undefined }, frame).attribute.of ?? {};
        if (list) return list;
      } catch (error) {
        if (error instanceof ListEntryError && error.list) return error.list;
      }
    }
    for (const path of paths) {
      const [step] = path.path;
      const parts = path.kind === "quantified" ? [step.where, path.has] : [path.value, step.where];
      for (const candidate of this.take(frame.focus.id, step.selector)) {
        for (const part of parts) {
          this.spendOnRelated(part, candidate);
          const list = part && this.listRead(part, { focus: candidate, own: frame.own, top: false });
          if (list) return list;
        }
      }
    }
    return null;
  }

  /**
   * A rule's condition for each entry of the list it reads values of
   * (`[flow] < 0`, where [flow] has a value for each gas); the condition
   * itself, once, when it reads none.
   */
  conditionsFor(element: GraphElement, condition: Expr, own: GraphElement = element): Array<{ entry: string | null; condition: Expr }> {
    let known = this.conditions.get(condition);
    if (!known) this.conditions.set(condition, (known = new Map()));
    const list = unlessTooMuch(() => this.listRead(condition, { focus: element, own, top: own === element }), null);
    if (!list) return [{ entry: null, condition }];
    return list.entries.map((entry) => {
      const found = known!.get(entry.id) ?? forEntry(condition, { list: list.id, id: entry.id });
      known!.set(entry.id, found);
      return { entry: entry.name, condition: found };
    });
  }

  private readonly conditions = new WeakMap<Expr, Map<string, Expr>>();

  /** The value a reference reads in a frame. */
  private read(reference: ReferenceExpr, frame: Frame, resolved?: Resolutions): FormulaValue {
    const found = resolved?.get(reference) ?? this.resolveValue(reference, frame);
    if ("field" in found) {
      if (found.field === "") throw new FormulaPendingError(`The ${reference.name.trim().toLowerCase()} of ${frame.focus.name || "an element"} is empty.`);
      return found.field;
    }
    const { owner, attribute } = found;
    if (!frame.reads || frame.top || !aboutRelated(reference)) return this.attributeValue(owner, attribute);
    // list and only take a text as it is entered (a supplier's country) (#182).
    if (frame.reads === "text" && !isCalculatedAttribute(attribute) && attribute.type !== "date" && attribute.type !== "number") {
      const raw = attribute.value == null ? "" : String(attribute.value).trim();
      if (raw === "") throw new FormulaPendingError(`"${attribute.name}" of ${owner.name || "an element"} has no value yet.`);
      return raw;
    }
    if (!isCalculatedAttribute(attribute)) return this.attributeValue(owner, attribute);
    try {
      return this.attributeValue(owner, attribute);
    } catch (error) {
      // A related value that cannot be calculated is a gap, not "nothing to take" (#279).
      if (!isEmptyValue(error)) throw error;
      throw new FormulaGapError(`"${attribute.name}" of ${owner.name || "a related element"} cannot be calculated: ${(error as Error).message}`);
    }
  }

  /** Where a formula's values come from in a frame (see FormulaScope). */
  private scope(frame: Frame, resolved?: Resolutions): FormulaScope {
    const attributeOf = (reference: ReferenceExpr) => {
      const found = resolved?.get(reference);
      return found && !("field" in found) ? found.attribute : this.resolve(reference, frame).attribute;
    };
    return {
      value: (reference) => this.read(reference, frame, resolved),
      entered: (reference) => {
        const found = resolved?.get(reference) ?? this.resolveValue(reference, frame);
        if ("field" in found || !TEXT_KINDS.has(found.attribute.type)) return this.read(reference, frame, resolved);
        const raw = found.attribute.value == null ? "" : String(found.attribute.value).trim();
        // One that is a number, or empty, is read as anywhere else.
        return raw === "" || Number.isFinite(formulaNumberOf(raw, found.attribute.type)) ? this.read(reference, frame, resolved) : raw;
      },
      field: (node) => {
        const element = node.scope === "own" ? frame.own : frame.focus;
        const value = fieldText(element, node.field).trim();
        if (value === "") throw new FormulaPendingError(`The ${node.field} of ${element.name || "an element"} is empty.`);
        return value;
      },
      instances: (node) => {
        const element = node.scope === "own" ? frame.own : frame.focus;
        if (this.relationshipOfLink.has(element.id)) throw new UnusableValueError("instances says how many an element stands for; a relationship has none.");
        return this.instancesOf(element.id);
      },
      // An empty value a condition compares makes the formula not calculated yet, as in `where`.
      holds: (condition) => this.truth(condition, frame, true) === true,
      related: (node) => {
        const result = node.kind === "share" ? this.routeShare(frame, node) : this.aggregate(frame, node);
        frame.explanations?.push(result.explanation);
        return result.value;
      },
      entries: (call) => this.perEntry(call, frame),
      chosen: (reference) => {
        const attribute = attributeOf(reference);
        if (attribute.type !== "multiselect") {
          throw new Error(`count([${attribute.name}]) counts the options chosen in a multiselect attribute; "${attribute.name}" is not one.`);
        }
        return parseMultiselectValue(attribute.value).length;
      },
      bound: (reference, which) => rangeBound(attributeOf(reference), which),
      span: (node) => this.overSpan(node, frame),
      key: (node, points, fn) => {
        const jumps = fn !== "interpolate";
        if (readsTime(node)) return this.timeKey(node, points(), jumps, frame);
        return jumps ? this.shownKey(node, points(), frame, fn === "lookup") : undefined;
      },
    };
  }

  /** The value of an expression in a frame, calculated as a formula is. */
  private valueIn(node: Expr, frame: Frame, lookedUp = false): FormulaValue {
    return evaluateFormula(node, this.scope(frame, this.resolveAll(node, frame)), lookedUp);
  }

  /**
   * An attribute's value as a rule compares it: entered, or calculated now
   * ("" when it cannot be calculated).
   */
  currentValue(element: GraphElement, attribute: GraphAttribute): unknown {
    if (!isCalculatedAttribute(attribute)) return attribute.value;
    try {
      return formatCalculatedValue(this.attributeValue(element, attribute));
    } catch {
      return "";
    }
  }

  /**
   * Whether an element meets a condition: a rule's, or what follows `where`
   * and `has` for a related element. `own` is the element the formula or
   * rule belongs to, whose values `own [attribute]` reads. In a rule, a
   * value that is not there makes a comparison not hold (#188), and a
   * condition that cannot be decided is not met; in a formula (`strict`),
   * both make the result not calculated yet.
   */
  meets(element: GraphElement, condition: Expr, strict = false, own: GraphElement = element): boolean {
    const holds = () => {
      this.spendOn(condition, element);
      return this.truth(condition, { focus: element, own, top: own === element }, strict) === true;
    };
    return strict ? holds() : unlessTooMuch(holds, false);
  }

  /** As `meets` for a rule, but undefined when the condition cannot be decided, also because that takes too much. */
  verdict(element: GraphElement, condition: Expr, own: GraphElement = element): Verdict {
    return unlessTooMuch(() => {
      this.spendOn(condition, element);
      return this.truth(condition, { focus: element, own, top: own === element }, false);
    }, undefined);
  }

  /** Why a side of a rule's comparison cannot be calculated; null when it can, or only reads an empty value. */
  calculationProblem(element: GraphElement, operand: Expr, own: GraphElement = element): string | null {
    const frame: Frame = { focus: element, own, top: own === element };
    try {
      this.valueIn(operand, frame);
      return null;
    } catch (error) {
      return this.isUncalculable(error, operand, frame) ? (error as Error).message : null;
    }
  }

  /** Whether an expression can be calculated for an element with what is entered now. */
  hasResult(element: GraphElement, operand: Expr, own: GraphElement = element): boolean {
    try {
      this.valueIn(operand, { focus: element, own, top: own === element });
      return true;
    } catch {
      return false;
    }
  }

  /** Why the two sides of a rule's comparison, both there, have no order (`"infinity" > 100`); null when they have one. */
  orderProblem(element: GraphElement, node: CompareExpr, own: GraphElement = element): string | null {
    try {
      this.compares(node, { focus: element, own, top: own === element }, false);
      return null;
    } catch (error) {
      if (error instanceof NotComparableError) return error.message;
      if (error instanceof TooMuchWorkError) return null;
      throw error;
    }
  }

  /**
   * Whether an error of a rule's calculation means that it has no result (a
   * division by zero, a square root of a negative, a calculated value that
   * cannot be calculated), and not that there is nothing to calculate with:
   * an attribute the element does not have, or a value left empty.
   */
  private isUncalculable(error: unknown, operand: Expr, frame: Frame): boolean {
    if (error instanceof ListEntryError) return true;
    let read: Array<{ owner: GraphElement; attribute: GraphAttribute }>;
    try {
      read = frameReferences(operand).map((reference) => this.resolve(reference, frame));
    } catch {
      return false;
    }
    if (!isFormulaPending(error) || error instanceof FormulaGapError || error instanceof DivisionByZeroError) return true;
    return read.some(({ owner, attribute }) => isCalculatedAttribute(attribute) && !this.hasValue(owner, attribute));
  }

  /**
   * The related elements a phrase (`any of "consists of" where … has …`)
   * looks at from an element: those its `where` keeps, and those of them
   * that meet its `has`. `undecided` are those that may meet both, but for
   * which a value cannot be calculated.
   */
  phraseElements(
    node: QuantifiedExpr,
    element: GraphElement,
    own: GraphElement = element,
    strict = false,
  ): { kept: RelatedElement[]; matching: RelatedElement[]; undecided: RelatedElement[] } {
    const [step] = node.path;
    const candidates = this.take(element.id, step.selector);
    // In where and has, [x] reads the related element; own [x] stays the formula's or rule's element.
    const holds = (condition: Expr | null, candidate: RelatedElement): Verdict =>
      !condition || ofRelated(candidate, () => this.truth(condition, { focus: candidate, own, top: false }, strict));
    const looked = candidates
      .map((candidate) => {
        this.spendOnRelated(step.where, candidate);
        return { candidate, where: holds(step.where, candidate) };
      })
      .filter(({ where }) => where !== false)
      .map(({ candidate, where }) => {
        this.spendOnRelated(node.has, candidate);
        return { candidate, where, has: holds(node.has, candidate) };
      });
    const those = (test: (one: { where: Verdict; has: Verdict }) => boolean) => looked.filter(test).map(({ candidate }) => candidate);
    return {
      kept: those(({ where }) => where === true),
      matching: those(({ where, has }) => where === true && has === true),
      undecided: those(({ where, has }) => where === undefined || has === undefined),
    };
  }

  /** Whether a condition holds for the element a frame looks at. */
  private truth(node: Expr, frame: Frame, strict: boolean): Verdict {
    switch (node.kind) {
      case "and":
      case "or": {
        // A side that is false decides an `and`, one that holds an `or`, whatever the other is.
        const decides = node.kind === "or";
        const left = this.truth(node.left, frame, strict);
        if (left === decides) {
          this.noteTurns(node.right, frame);
          return decides;
        }
        const right = this.truth(node.right, frame, strict);
        if (right === decides) return decides;
        return left === undefined || right === undefined ? undefined : !decides;
      }
      case "not": {
        const holds = this.truth(node.operand, frame, strict);
        return holds === undefined ? undefined : !holds;
      }
      case "compare":
        try {
          return this.compares(node, frame, strict);
        } catch (error) {
          // A rule that asks whether a text is larger than a number cannot be decided (#468).
          if (strict || !(error instanceof NotComparableError)) throw error;
          return undefined;
        }
      case "quantified": {
        const { kept, matching, undecided } = this.phraseElements(node, frame.focus, frame.own, strict);
        if (node.quantifier === "all") {
          // One that fails decides it; all of nothing does not hold.
          if (kept.some((candidate) => !matching.includes(candidate) && !undecided.includes(candidate))) return false;
          return undecided.length > 0 ? undefined : kept.length > 0;
        }
        const any = matching.length > 0 || (undecided.length > 0 ? undefined : false);
        return node.quantifier === "none" && any !== undefined ? !any : any;
      }
      case "reference":
        // An attribute alone holds when it is yes (#272).
        return this.compares({ kind: "compare", operator: "is-true", left: node, right: null }, frame, strict);
      default:
        throw new Error("A condition compares (for example [mass] > 5) or checks (for example [mass] is set).");
    }
  }

  /**
   * One comparison. Values as they are entered (an attribute, a name, a
   * number or text written in the condition) compare the way model rules
   * always have: as text, numbers, dates, yes/no or chosen options, by the
   * attribute's kind. With a calculation on a side, the calculated values
   * compare, numbers as they are shown. In a rule, a side that cannot be
   * calculated leaves it undecided, except for is set and is not set, which
   * ask just that.
   */
  private compares(written: CompareExpr, frame: Frame, strict: boolean): Verdict {
    const node = this.inUnitsRead(written, frame);
    const { operator } = node;
    if (node.right && (readsTime(node.left) || readsTime(node.right))) {
      const answer = this.comparesTime(node.left, operator, node.right, frame);
      if (answer !== null) return answer;
    }
    const left = plainOf(node.left);
    const right = node.right ? plainOf(node.right) : null;
    if (left && (right || !node.right)) return this.comparesEntered(operator, left, right, frame, strict);
    const calculated = (operand: Expr): number | string => {
      if (operand.kind === "text" || operand.kind === "truth") return operand.value;
      if (operand.kind === "field") return fieldText(operand.scope === "own" ? frame.own : frame.focus, operand.field);
      // A calculated date compares as a date (#165).
      const value = this.valueIn(operand, frame);
      return value instanceof FormulaDate ? formatCalculatedValue(value) : value;
    };
    // Null: nothing there to compare; undefined: it cannot be calculated. In a formula, only a related
    // element without the attribute is "not there" and, for "is set" and "is not set", a value that is
    // empty (#372); anything else is thrown.
    const side = (operand: Expr): number | string | null | undefined => {
      try {
        return calculated(operand);
      } catch (error) {
        if (strict && !(error instanceof NotThereError) && (node.right || !isEmptyValue(error))) throw error;
        return !strict && this.isUncalculable(error, operand, frame) ? undefined : null;
      }
    };
    const a = side(node.left);
    if (!node.right) return operator === (a == null ? "missing" : "exists");
    if (strict && a === null) return false;
    const b = side(node.right);
    if (a === undefined || b === undefined) return undefined;
    if (a === null || b === null) return false;
    if (typeof a === "number" && typeof b === "number") return compareNumbers(a, operator, b);
    return compareInCondition(typeof a === "number" ? formatCalculatedValue(a) : a, operator, typeof b === "number" ? formatCalculatedValue(b) : b);
  }

  /**
   * `[suction] > 125 mmHg` on a value in kPa (#641): the number in the unit
   * of the attribute it is compared with. As it was where they do not
   * convert, or the other side is a calculation; Validate names those.
   */
  private inUnitsRead(node: CompareExpr, frame: Frame): CompareExpr {
    const { left, right } = node;
    if (!right) return node;
    const [number, read] = unitWritten(right) ? [right, left] : [left, right];
    const from = unitWritten(number);
    if (!from || read.kind !== "reference") return node;
    let unit: Unit | undefined;
    try {
      const { owner, attribute } = this.resolve(read, frame);
      const known = unitsFor(this).attributeUnit(owner, attribute);
      unit = known.kind === "unit" ? known.unit : undefined;
    } catch {
      return node; // The comparison itself says what is wrong.
    }
    const value = unit ? convertedValue(Number(literalValue(number)), from, unit) : null;
    if (value === null) return node;
    const rounded = Number(value.toPrecision(12));
    const converted: Expr = rounded < 0 ? { kind: "negate", operand: { kind: "number", value: -rounded } } : { kind: "number", value: rounded };
    return number === right ? { ...node, right: converted } : { ...node, left: converted };
  }

  /** Whether a reference names a calculated value that cannot be calculated (`absentOnly`: one that is not there). */
  private isUncalculated(reference: ReferenceExpr, frame: Frame, absentOnly = false): boolean {
    try {
      const { owner, attribute } = this.resolve(reference, frame);
      if (attribute.absent || absentOnly) return !!attribute.absent;
      return isCalculatedAttribute(attribute) && !this.hasValue(owner, attribute);
    } catch (error) {
      return error instanceof ListEntryError;
    }
  }

  /** A comparison of values as they are entered; `right` is null for is set, is not set, is true and is false. */
  private comparesEntered(operator: ComparisonOperator, left: Plain, right: Plain | null, frame: Frame, strict: boolean): Verdict {
    if (!strict) {
      // Whether a value is set can be said of one that cannot be calculated, but not of an attribute that is not there.
      const setOrNot = operator === "exists" || operator === "missing";
      const undecided = (side: Plain | null) => side?.kind === "attribute" && this.isUncalculated(side.reference, frame, setOrNot);
      if (undecided(left) || undecided(right)) return undefined;
    }
    // What is compared is the side that is read; a value written on the left turns the comparison round.
    const flipped = left.kind === "literal" && right !== null && right.kind !== "literal";
    const [subject, other] = flipped ? [right, left] : [left, right];
    const effective = flipped ? (MIRRORED[operator] ?? operator) : operator;
    let expected: string | undefined;
    if (other) {
      const value =
        other.kind === "literal"
          ? other.value
          : other.kind === "field"
            ? fieldText(other.node.scope === "own" ? frame.own : frame.focus, other.node.field)
            : this.shown(other.reference, frame, strict);
      // A value that is not there compares with nothing.
      if (value === null) return false;
      expected = value;
    }
    if (subject.kind === "literal") return compareInCondition(subject.value, effective, expected);
    if (subject.kind === "field") {
      const element = subject.node.scope === "own" ? frame.own : frame.focus;
      if (subject.node.field === "type") return typeMatches(element, effective, expected ?? "", this.typeParents, this.typeNames);
      return compareInCondition(fieldText(element, subject.node.field), effective, expected);
    }
    let attribute: GraphAttribute;
    let owner: GraphElement;
    try {
      ({ owner, attribute } = this.resolveCompared(subject.reference, frame));
    } catch (error) {
      // In a formula a mistake is shown. Without the attribute, only "is not set" holds, as in model rules.
      if (strict && !(error instanceof NotThereError)) throw error;
      return effective === "missing";
    }
    let current: unknown = attribute.value;
    if (isCalculatedAttribute(attribute)) {
      // In a rule, a value that cannot be calculated is not set: only "is not set" holds (never read as 0).
      if (!strict && !this.hasValue(owner, attribute)) return effective === "missing";
      try {
        current = strict ? formatCalculatedValue(this.attributeValue(owner, attribute)) : this.currentValue(owner, attribute);
      } catch (error) {
        // In a formula, only one that is empty is, not one with a gap further up a chain (#372).
        if ((effective !== "exists" && effective !== "missing") || !isEmptyValue(error)) throw error;
        return effective === "missing";
      }
    } else if (strict && SIZE_OPERATORS.has(effective) && String(current ?? "").trim() === "") {
      // A number compared with nothing is not known yet.
      throw new FormulaPendingError(`"${attribute.name}" of ${owner.name || "a related element"} has no value yet.`);
    } else if (strict && !operatorTakesNoValue(effective)) {
      // A text in a number attribute ("8 °C") is not a number: the condition cannot be decided,
      // so `if()` is not calculated rather than taking its else branch (#133).
      assertNumberOrEmpty(attribute, owner);
    }
    return compareInCondition(current, effective, expected, attribute.type);
  }

  /**
   * An attribute's value as a comparison takes it for its other side: as
   * entered, or as a calculated value is shown. Null when there is none (in
   * a rule; nothing then holds). In a formula a missing value makes the
   * result not calculated yet, and a mistake is shown.
   */
  private shown(reference: ReferenceExpr, frame: Frame, strict: boolean): string | null {
    let attribute: GraphAttribute;
    let owner: GraphElement;
    try {
      ({ owner, attribute } = this.resolveCompared(reference, frame));
    } catch (error) {
      if (strict && !(error instanceof NotThereError)) throw error;
      return null;
    }
    let raw: string;
    if (isCalculatedAttribute(attribute)) {
      try {
        raw = formatCalculatedValue(this.attributeValue(owner, attribute));
      } catch (error) {
        if (strict) throw error;
        return null;
      }
    } else {
      raw = attribute.value == null ? "" : String(attribute.value).trim();
      if (strict) assertNumberOrEmpty(attribute, owner);
    }
    if (raw.trim() !== "") return raw;
    if (!strict) return null;
    const whose = frame.top || reference.scope === "own" ? "this element" : "a related element";
    throw new FormulaPendingError(`"${attribute.name}" of ${owner.name || whose} has no value yet.`);
  }
}

/** A diagram as stored: its elements (with their data) and its relationships. */
export interface FlowLike {
  id?: number;
  nodes: Array<{ id: string; type?: string | null; data?: unknown }>;
  edges: Array<{ id?: string; source: string; target: string; edgeType?: string | null; data?: unknown }>;
}

export interface ProjectGraphRelationship extends GraphRelationship {
  /** The diagram it is drawn in. */
  viewId?: number;
}

const recordOf = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/** An element as the calculator sees it, from its stored data. */
export function graphElementOf(node: { id: string; type?: string | null; data?: unknown }): GraphElement {
  const data = recordOf(node.data);
  return {
    id: node.id,
    name: typeof data.label === "string" ? data.label : "",
    ...(typeof data.description === "string" && data.description ? { description: data.description } : {}),
    type: typeof data.type === "string" ? data.type : (node.type ?? ""),
    ...(typeof data.typeId === "string" && data.typeId ? { typeId: data.typeId } : {}),
    ...(node.type ? { kind: node.type } : {}),
    attributes: Array.isArray(data.attributes) ? (data.attributes as GraphAttribute[]) : [],
  };
}

/** A relationship as the calculator sees it, from its stored form. */
export function graphRelationshipOf(edge: {
  id?: string;
  source: string;
  target: string;
  edgeType?: string | null;
  type?: string | null;
  data?: unknown;
}): GraphRelationship {
  const data = recordOf(edge.data);
  const kind = (typeof data.edgeType === "string" && data.edgeType) || edge.edgeType || edge.type || undefined;
  return {
    ...(edge.id ? { id: edge.id, key: relationshipKey({ id: edge.id, data: edge.data }) } : {}),
    source: edge.source,
    target: edge.target,
    name: relationshipNameOf(edge.data),
    ...(kind ? { kind } : {}),
    ...(typeof data.relationId === "string" && data.relationId ? { relationId: data.relationId } : {}),
    ...(Array.isArray(data.attributes) && data.attributes.length ? { attributes: data.attributes as GraphAttribute[] } : {}),
    ...(kind === EQUIVALENCE_EDGE_TYPE ? { correspondences: readCorrespondences(data) } : {}),
  };
}

/**
 * Whether a relationship counts on its own, given the identical ones (same
 * ends, name and values) met before, per diagram. In each diagram every one
 * counts; across diagrams they are taken as drawings of the same ones, so as
 * many count as the diagram with the most of them holds.
 */
function countsAsOwnRecord(relationship: ProjectGraphRelationship, drawings: Map<string, Map<string, number>>): boolean {
  const signature = [relationship.source, relationship.target, relationship.name.trim().toLowerCase(), valuesSignature(relationship)].join("\u0000");
  const perDiagram = drawings.get(signature) ?? new Map<string, number>();
  drawings.set(signature, perDiagram);
  const diagram = String(relationship.viewId ?? "");
  const before = Math.max(0, ...perDiagram.values());
  const here = (perDiagram.get(diagram) ?? 0) + 1;
  perDiagram.set(diagram, here);
  return here > before;
}

/** A relationship's own values, to tell two relationships with the same ends and name apart. */
function valuesSignature(relationship: GraphRelationship): string {
  return (relationship.attributes ?? [])
    .map((attribute) => `${attribute.name.trim().toLowerCase()}=${typeof attribute.value === "object" && attribute.value !== null ? JSON.stringify(attribute.value) : String(attribute.value ?? "")}`)
    .sort()
    .join("\u0001");
}

/** A relationship's name: its label. */
export const relationshipNameOf = (data: unknown) => {
  const label = recordOf(data).label;
  return typeof label === "string" ? label.trim() : "";
};

/** The graph of a project's diagrams: every element once, every relationship with its diagram. */
export function graphFromFlows(flows: FlowLike[]): { elements: GraphElement[]; relationships: ProjectGraphRelationship[] } {
  const elements = new Map<string, GraphElement>();
  const relationships: ProjectGraphRelationship[] = [];
  const seen = new Set<string>();
  for (const flow of flows) {
    for (const node of flow.nodes) if (!elements.has(node.id)) elements.set(node.id, graphElementOf(node));
    for (const edge of flow.edges) {
      // A relationship shown in several diagrams counts once (#130).
      if (edge.id) {
        const key = relationshipKey({ id: edge.id, data: edge.data });
        if (seen.has(key)) continue;
        seen.add(key);
      }
      relationships.push({ ...graphRelationshipOf(edge), viewId: flow.id });
    }
  }
  return { elements: Array.from(elements.values()), relationships };
}

/** Whether any element of the graph has a Related Formula. */
export const hasRelatedFormulas = (elements: Array<{ attributes: Array<{ type?: string; formula?: unknown; per?: unknown }> }>) =>
  elements.some((element) => element.attributes.some(readsModel));

/**
 * Whether an attribute's value takes more than its own element to calculate:
 * related elements, the ends of a relationship, the time of a balance
 * space, or the metamodel's list it has a value for each entry of. A Derived Formula that says "source [x]", "time" or "at 6 h" does; the words inside an attribute's name or a
 * text do not count.
 */
export const readsModel = (attribute: { type?: string; formula?: unknown; per?: unknown }): boolean =>
  isPerEntry(attribute) ||
  attribute.type === "related" ||
  attribute.type === "stock" ||
  attribute.type === "check" ||
  (attribute.type === "derived" && typeof attribute.formula === "string" && /\b(time|at|source|target)\b/i.test(attribute.formula.replace(/\[[^\]]*(?:\]|$)|"[^"]*(?:"|$)/g, " ")));

/**
 * An element's stored data with the values of its calculated attributes
 * left out. A calculated value follows from everything else (and, for a
 * Related Formula, from other elements), so it must not count as a change of
 * the element: not for unsaved changes, and not for a save conflict.
 */
export function withoutCalculatedValues(data: unknown): unknown {
  const record = recordOf(data);
  if (!Array.isArray(record.attributes) || !record.attributes.some((attribute) => isCalculatedAttribute(recordOf(attribute)))) {
    return data;
  }
  return {
    ...record,
    attributes: record.attributes.map((attribute) =>
      isCalculatedAttribute(recordOf(attribute)) ? { ...recordOf(attribute), value: "", ...(isPerEntry(recordOf(attribute)) ? { values: {} } : {}) } : attribute,
    ),
  };
}

const isCalculatedOrPerEntry = (attribute: { type?: string; formula?: unknown; per?: unknown }) => isCalculatedAttribute(attribute) || readsModel(attribute);

/**
 * The diagrams with every calculated attribute brought up to date over the
 * whole project, for what leaves the editor (exports). A stored value is not
 * relied on: a file written by a script may hold an outdated one or none
 * (#525). Returns the same flows when the project calculates nothing.
 */
export function withCalculatedValues<F extends FlowLike>(
  flows: F[],
  knowledge?: Pick<RelationKnowledge, "relations" | "parentMap" | "typeNames" | "sameAs" | "lists" | "interfaceTypes">,
  spaces?: GraphSpace[],
): F[] {
  const graph: RelatedGraph = { ...graphFromFlows(flows), spaces };
  const linked = graph.relationships.some((relationship) => relationship.attributes?.some(isCalculatedOrPerEntry));
  if (!linked && !graph.elements.some((element) => element.attributes.some(isCalculatedOrPerEntry))) return flows;
  const calculator = new RelatedCalculator(
    knowledge ? linkRelationships(graph, knowledge.relations, knowledge.parentMap, knowledge.typeNames, knowledge.sameAs, knowledge.lists, knowledge.interfaceTypes) : graph,
  );
  const valuesOf = new Map<string, Map<string, string>>();
  const calculated = (id: string) => {
    let values = valuesOf.get(id);
    if (!values) {
      values = calculator.calculatedValues(id);
      valuesOf.set(id, values);
    }
    return values;
  };
  const filled = <T extends { data?: unknown }>(item: T, id: string | undefined): T => {
    const data = recordOf(item.data);
    if (id === undefined || !Array.isArray(data.attributes)) return item;
    const values = calculated(id);
    if (values.size === 0) return item;
    return {
      ...item,
      data: {
        ...data,
        attributes: (data.attributes as GraphAttribute[]).map((attribute) => withCalculated(attribute, values)),
      },
    };
  };
  return flows.map((flow) => ({
    ...flow,
    nodes: flow.nodes.map((node) => filled(node, node.id)),
    edges: linked ? flow.edges.map((edge) => filled(edge, edge.id === undefined ? undefined : calculator.link(edge.id)?.id)) : flow.edges,
  }));
}

/**
 * What the editor knows to link a Related Formula's references to
 * attributes and relationships, and to show them by name again.
 */
export interface RelatedFormulaContext {
  /** The element's attributes, as edited. */
  attributes: GraphAttribute[];
  /** The attribute the formula belongs to (not a reference target). */
  attributeId?: string;
  /** The attributes of the elements an aggregate relates to; empty when none are known. */
  relatedAttributes: (selector: RelatedSelector) => GraphAttribute[];
  /** An attribute by id anywhere known (other elements, types), to show its name. */
  attributeById: (id: string) => GraphAttribute | undefined;
  /** The metamodel relationships a name may stand for here, in that direction (their ids). */
  relationCandidates: (name: string, direction: RelatedSelector["direction"]) => string[];
  /** A metamodel relationship's name now; undefined when it cannot be found. */
  relationName: (id: string) => string | undefined;
  /** Relationships can be linked here: a metamodel defines them. */
  linksRelationships: boolean;
  /** The metamodels' lists, whose entries a formula names after `for`. */
  lists?: ValueList[];
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const storedId = (name: string) =>
  name.trim().startsWith(ATTRIBUTE_REFERENCE_PREFIX) ? name.trim().slice(ATTRIBUTE_REFERENCE_PREFIX.length) : null;

interface FormulaParts {
  references: ScopedReference[];
  selectors: NamedSelector[];
}

/** A formula that may read related elements, or a Stock's start and change (#490); null while it cannot be read. */
function readEitherKind(formula: string): Expr | null {
  for (const type of ["related", "stock"]) {
    try {
      return readFormula(formula, readOptionsOf(type));
    } catch {
      // Not a formula of this kind, or one still being written.
    }
  }
  return null;
}

function partsOf(formula: string): FormulaParts | null {
  const parsed = readEitherKind(formula);
  return parsed && { references: scopedReferences(parsed), selectors: namedSelectors(parsed) };
}

/** Replaces spans of the text from the last to the first, so earlier positions stay valid. */
function rewrite(formula: string, spans: Array<{ start: number; end: number; replacement: string | null }>) {
  let next = formula;
  for (const span of [...spans].sort((a, b) => b.start - a.start)) {
    if (span.replacement !== null) next = `${next.slice(0, span.start)}${span.replacement}${next.slice(span.end)}`;
  }
  return next;
}

/**
 * The attribute an aggregate's reference names, when it is one attribute:
 * every related element that has an attribute of that name has it under the
 * same id (they got it from one type, or from a type it specializes).
 */
function linkedRelatedAttribute(name: string, related: GraphAttribute[]): GraphAttribute | null {
  const matching = related.filter((attribute) => sameName(attribute.name, name));
  const ids = new Set(matching.map((attribute) => attribute.id));
  return ids.size === 1 ? matching[0] : null;
}

/** A relationship's name as written in a formula, in quotes; null when it cannot be written so. */
const quoted = (name: string) => (name.includes('"') ? null : `"${name}"`);

/**
 * A Related Formula as written (by names) in the form it is stored: by ids
 * where a name stands for one thing, as in a Derived Formula, so that it
 * follows renames. An attribute is linked when it is this element's, or
 * when the related elements share it; a relationship when it stands for one
 * metamodel relationship. Anything else stays by name. Text that cannot be
 * read yet is stored as it is.
 */
export function storeRelatedFormula(text: string, context: RelatedFormulaContext): string {
  const parts = partsOf(text);
  if (!parts) return text;
  const references = parts.references.map((reference) => {
    let replacement: string | null = null;
    if (!storedId(reference.name)) {
      if (!reference.within) {
        try {
          replacement = `[${ATTRIBUTE_REFERENCE_PREFIX}${resolveAttributeReference(reference.name, context.attributes, context.attributeId).id}]`;
        } catch {
          replacement = null;
        }
      } else if (!reference.nested && !reference.within.path[0].selector.along) {
        // Along several steps, the next element's attribute and relationship may not be those further on: names fit them all.
        // What is reached from a related element (one aggregate inside another) is not known here: it stays by name.
        const linked = linkedRelatedAttribute(reference.name, context.relatedAttributes(reference.within.path[0].selector));
        replacement = linked ? `[${ATTRIBUTE_REFERENCE_PREFIX}${linked.id}]` : null;
      }
    }
    return { start: reference.start, end: reference.end, replacement };
  });
  const selectors = parts.selectors.map((selector) => {
    if (selector.nested || selector.along || storedRelationId(selector.relationship) !== null) return { start: selector.start, end: selector.end, replacement: null };
    const candidates = new Set(context.relationCandidates(selector.relationship, selector.direction));
    return {
      start: selector.start,
      end: selector.end,
      replacement: candidates.size === 1 ? `"${RELATIONSHIP_REFERENCE_PREFIX}${Array.from(candidates)[0]}"` : null,
    };
  });
  return storeEntryNames(rewrite(text, [...references, ...selectors]), context.lists);
}

/** `text` with the entry each `for "…"` names put as `change` says; null leaves it. */
function rewriteEntries(text: string, change: (entry: string) => string | null): string {
  if (!/\bfor\b/i.test(text)) return text;
  const node = readEitherKind(text);
  if (!node) return text;
  return rewrite(
    text,
    pickedEntries(node).map(({ entry, start, end }) => ({ start, end, replacement: change(entry) })),
  );
}

/** A formula with the entries of lists it names (`for "NH3"`) kept by id, where one list has an entry of that name, so that they follow renames. */
export function storeEntryNames(text: string, lists: ValueList[] | undefined): string {
  if (!lists?.length) return text;
  return rewriteEntries(text, (entry) => storedEntry(entry, lists));
}

/** An entry named in a text, quoted as it is stored: by id; null when it is so already, or no list or several have one of that name. */
export function storedEntry(name: string, lists: ValueList[] = []): string | null {
  const found = name.startsWith(ENTRY_REFERENCE_PREFIX) ? [] : lists.flatMap((list) => entryNamed(list, name) ?? []);
  return found.length === 1 ? `"${ENTRY_REFERENCE_PREFIX}${found[0].id}"` : null;
}

/** A stored formula with the entries of lists by their names now. */
export function displayEntryNames(stored: string, lists: ValueList[] | undefined): string {
  return stored.replace(new RegExp(`"${ENTRY_REFERENCE_PREFIX}([a-z0-9]+)"`, "g"), (match) => {
    const entry = lists?.flatMap((list) => entryNamed(list, match.slice(1, -1)) ?? [])[0];
    return entry ? `"${entry.name}"` : match;
  });
}

/**
 * A stored Related Formula as it is shown: attributes and relationships by
 * their names now. One that cannot be found is shown as stored, so that
 * nothing is lost.
 */
export function displayRelatedFormula(storedText: string, context: RelatedFormulaContext): string {
  const stored = displayEntryNames(storedText, context.lists);
  const nameOf = (id: string, reference: ScopedReference | null) => {
    const own = readableFrom(context.attributes, context.attributeId).find((attribute) => attribute.id === id);
    if (!reference?.within && own) return own.name;
    const related = reference?.within
      ? context.relatedAttributes(reference.within.path[0].selector).find((attribute) => attribute.id === id)
      : undefined;
    return (related ?? own ?? context.attributeById(id))?.name ?? null;
  };
  const parts = partsOf(stored);
  if (!parts) {
    // Not readable: show what can be shown.
    return stored
      .replace(/\[(attr:[^\]]+)(?:\]|$)/g, (match, raw: string) => {
        if (!match.endsWith("]")) return match;
        const name = nameOf(raw.slice(ATTRIBUTE_REFERENCE_PREFIX.length), null);
        return name ? `[${name}]` : match;
      })
      .replace(/"rel:([^"]+)"/g, (match, id: string) => {
        const name = context.relationName(id);
        return (name && quoted(name)) || match;
      });
  }
  return rewrite(stored, [
    ...parts.references.map((reference) => {
      const id = storedId(reference.name);
      const name = id ? nameOf(id, reference) : null;
      return { start: reference.start, end: reference.end, replacement: name ? `[${name}]` : null };
    }),
    ...parts.selectors.map((selector) => {
      const id = storedRelationId(selector.relationship);
      const name = id !== null ? context.relationName(id) : undefined;
      return { start: selector.start, end: selector.end, replacement: name ? quoted(name) : null };
    }),
  ]);
}

/**
 * What a stored formula matches by name, not by id, for the editor to point
 * out: attributes as `[name]`, relationships as `"name"` (only where a
 * metamodel defines relationships that could have been linked).
 */
export function unlinkedRelatedReferences(stored: string, context?: Pick<RelatedFormulaContext, "linksRelationships">): string[] {
  const parts = partsOf(stored);
  if (!parts) return [];
  const attributes = parts.references
    .filter((reference) => reference.within && !storedId(reference.name))
    // list([name] of …) reads the element's name, which has no id to link (#189).
    .filter((reference) => !readsElementField(reference.name, reference.within!))
    .map((reference) => `[${reference.name}]`);
  const relationships = context?.linksRelationships
    ? parts.selectors
        .filter((selector) => storedRelationId(selector.relationship) === null)
        .map((selector) => `"${selector.relationship}"`)
    : [];
  return Array.from(new Set([...attributes, ...relationships]));
}

/**
 * Gives this element's references new ids (its attributes were copied with
 * new ids). References inside aggregates name the related elements'
 * attributes and keep theirs.
 */
export function remapOwnReferences(formula: string, ids: Map<string, string>): string {
  const references = partsOf(formula)?.references ?? null;
  if (!references) {
    return formula.replace(/\[(attr:[^\]]+)(?:\]|$)/g, (match, raw: string) => {
        if (!match.endsWith("]")) return match;
      const next = ids.get(raw.slice(ATTRIBUTE_REFERENCE_PREFIX.length));
      return next ? `[${ATTRIBUTE_REFERENCE_PREFIX}${next}]` : match;
    });
  }
  return rewrite(
    formula,
    references.map((reference) => {
      const id = storedId(reference.name);
      const next = !reference.within && id ? ids.get(id) : undefined;
      return { start: reference.start, end: reference.end, replacement: next ? `[${ATTRIBUTE_REFERENCE_PREFIX}${next}]` : null };
    }),
  );
}

/** The metamodel's relationships, for linking a formula's relationship names. */
export interface RelationKnowledge {
  relations: MetaRelation[];
  parentMap: Map<string, Set<string>>;
  /** The types' names (see RelatedGraph.typeNames). */
  typeNames?: Map<string, string>;
  /** The element's type (a model's element); a metamodel's type is its own. */
  typeId?: string;
  /** The metamodels' lists (shared/value-lists.ts). */
  lists?: ValueList[];
  /** Types that are Same as each other (#68), for rules. */
  sameAs?: SameAs[];
  /** The types whose elements are interfaces. */
  interfaceTypes?: ReadonlySet<string>;
}

/**
 * The context for an element of a graph, with its attributes as edited.
 * `knownAttributes` are attributes outside the graph that a reference may
 * name (the types of the metamodels a model uses); `knowledge` the
 * metamodel relationships a relationship's name may stand for.
 */
export function relatedFormulaContext(
  graph: RelatedGraph | null,
  elementId: string,
  attributes: GraphAttribute[],
  attributeId?: string,
  knownAttributes: GraphAttribute[] = [],
  knowledge?: RelationKnowledge,
): RelatedFormulaContext {
  const relations = knowledge?.relations ?? [];
  const parentMap = knowledge?.parentMap ?? new Map<string, Set<string>>();
  const linked = graph ? linkRelationships(graph, relations, parentMap, knowledge?.typeNames, knowledge?.sameAs, undefined, knowledge?.interfaceTypes) : null;
  // What an interface is connected to, the part that has it is too (#217).
  const relationships = linked ? withPartRelationships(linked) : [];
  const relationsOfTypes = withPartRelations(relations, knowledge?.interfaceTypes, parentMap);
  // Which elements an aggregate reaches. Unlike in a calculation, an element
  // related to itself counts: in a metamodel, "Part consists of Part" is how a
  // roll-up is defined.
  const elements = new Map((linked?.elements ?? []).map((element) => [element.id, element]));
  elements.set(elementId, { id: elementId, name: "", type: "", attributes });
  // The attributes an aggregate can read: the reached elements', and their relationships'.
  const reachedAttributes = (selector: RelatedSelector) => {
    const ids = new Set<string>();
    const linkAttributes: GraphAttribute[] = [];
    for (const relationship of relationships) {
      if (!selectorMatches(relationship, selector.relationship)) continue;
      const outgoing = selector.direction !== "incoming" && relationship.source === elementId;
      const incoming = selector.direction !== "outgoing" && relationship.target === elementId;
      if (outgoing) ids.add(relationship.target);
      if (incoming) ids.add(relationship.source);
      if (outgoing || incoming) linkAttributes.push(...(relationship.attributes ?? []));
    }
    const reachedElements = Array.from(ids, (id) => elements.get(id)).filter((element): element is GraphElement => !!element);
    return [...reachedElements.flatMap((element) => foldedAttributes(element.attributes)), ...foldedAttributes(linkAttributes)];
  };
  const everywhere = new Map<string, GraphAttribute>();
  for (const attribute of knownAttributes) everywhere.set(attribute.id, attribute);
  for (const element of linked?.elements ?? []) {
    for (const attribute of foldedAttributes(element.attributes)) if (!everywhere.has(attribute.id)) everywhere.set(attribute.id, attribute);
  }
  for (const relationship of linked?.relationships ?? []) {
    for (const attribute of foldedAttributes(relationship.attributes ?? [])) if (!everywhere.has(attribute.id)) everywhere.set(attribute.id, attribute);
  }
  const typeAncestors = getTypeAncestors(knowledge?.typeId ?? elementId, parentMap);
  return {
    attributes,
    attributeId,
    relatedAttributes: reachedAttributes,
    attributeById: (id) => everywhere.get(id),
    relationCandidates: (name, direction) => {
      const ids = new Set<string>();
      // The element's relationships of that name that stand for a metamodel relationship...
      for (const relationship of relationships) {
        if (!relationship.relationId || !sameName(relationship.name, name)) continue;
        const outgoing = relationship.source === elementId;
        const incoming = relationship.target === elementId;
        if ((direction !== "incoming" && outgoing) || (direction !== "outgoing" && incoming)) ids.add(relationship.relationId);
      }
      // ...and those the metamodel defines for its type, in that direction.
      for (const relation of relationsOfTypes) {
        if (isTypeLevelRelationType(relation.edgeType) || !sameName(relation.label ?? "", name)) continue;
        const from = typeAncestors.has(relation.sourceTypeId);
        const to = typeAncestors.has(relation.targetTypeId);
        if ((direction !== "incoming" && from) || (direction !== "outgoing" && to)) ids.add(metaRelationIdOf(relation.id));
      }
      return Array.from(ids);
    },
    relationName: (id) => {
      const relation = relations.find((candidate) => metaRelationIdOf(candidate.id) === id);
      if (relation) return (relation.label ?? "").trim() || undefined;
      return linked?.relationships.find((relationship) => relationship.relationId === id)?.name || undefined;
    },
    lists: knowledge?.lists,
    linksRelationships: relations.some((relation) => !isTypeLevelRelationType(relation.edgeType)),
  };
}

/**
 * A metamodel's own relationships and Generalizations, from its graph (its
 * types and the relationships between them), for linking a type's formula.
 */
export function metamodelRelationsOf(
  graph: RelatedGraph,
): Pick<RelationKnowledge, "relations" | "parentMap"> & { interfaceTypes: Set<string>; typeNames: Map<string, string>; sameAs: SameAs[] } {
  const relations: MetaRelation[] = graph.relationships
    .filter((relationship) => relationship.id)
    .map((relationship) => ({
      id: relationship.id!,
      label: relationship.name,
      edgeType: relationship.kind ?? "association",
      sourceTypeId: relationship.source,
      targetTypeId: relationship.target,
      ...(relationship.correspondences ? { correspondences: relationship.correspondences } : {}),
    }));
  const typeById = new Map(graph.elements.map((element) => [element.id, element]));
  const parentMap = typeParentMap(relations);
  return {
    relations: relations.filter((relation) => !isTypeLevelRelationType(relation.edgeType)),
    parentMap,
    interfaceTypes: interfaceTypeIds(graph.elements.map(({ id, kind }) => ({ id, type: kind }))),
    sameAs: sameAsOf(relations, (id) => typeById.get(id)?.attributes, parentMap),
    // In a metamodel its elements are the types.
    typeNames: new Map(graph.elements.map((element) => [element.id, element.name])),
  };
}
