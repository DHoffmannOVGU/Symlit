/**
 * Related Formulas: attributes calculated over the elements an element is
 * related to, such as `sum([mass] of "consists of")`. Each formula looks one
 * step along its element's relationships. A roll-up over several levels comes
 * from formulas that read the related elements' own calculated attributes.
 *
 * Everything here works on a plain graph of elements and relationships, so
 * the editor (with unsaved changes) and the server (exports) calculate alike.
 */
import { rangeBound } from "./attribute-range";
import { parseMultiselectValue } from "./attribute-values";
import { metaRelationIdOf } from "./relationships";
import { relationshipKey } from "./relationship-copies";
import { compareValue, formulaNumberOf, type ComparisonOperator } from "./value-comparison";
import {
  frameReferences,
  literalValue,
  namedSelectors,
  printExpression,
  pathExpressions,
  readCondition,
  readFormula,
  scopedReferences,
  type AggregateExpr,
  type CompareExpr,
  type ElementField,
  type Expr,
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
  isNotReached,
  NotReachedError,
  type FormulaScope,
  type FormulaValue,
  isFormulaPending,
  numberOf,
  operatorTakesNoValue,
  type RelatedSelector,
} from "./formula";
import { getTypeAncestors, typeParentMap } from "./metamodel-inheritance";
import { isTypeLevelRelationType } from "./metamodel-setup";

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
  /** A decision (#219): which of its relationships are followed depends on their outcomes. */
  decision?: boolean;
  attributes: GraphAttribute[];
}

/** Prefix of a type stored by id: `type = "type:<type>"`, the type as a rule's target names it. */
export const TYPE_REFERENCE_PREFIX = "type:";

/** Which types specialize which (Generalization): a type id → the ids of its direct supertypes. */
export type TypeParents = ReadonlyMap<string, ReadonlySet<string>>;

/** The names of the metamodels' types: a type id → its name. */
export type TypeNames = ReadonlyMap<string, string>;

/** The element's type and every type it specializes, through Generalization. */
function typesOf(element: Pick<GraphElement, "id" | "typeId">, parents?: TypeParents): Set<string> {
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
  /**
   * From a decision (#219): when the relationship is followed, as a condition
   * on the decision's values or `otherwise`. Read only when its source is a decision.
   */
  outcome?: string;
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
 * itself the metamodel relationship.
 */
export function linkRelationships<G extends RelatedGraph>(
  graph: G,
  relations: MetaRelation[],
  parentMap: Map<string, Set<string>>,
  typeNames?: TypeNames,
  sameAs?: ReadonlyArray<readonly [string, string]>,
): G {
  const named = typeNames && typeNames.size > 0 && !graph.typeNames ? { ...graph, typeNames } : graph;
  const ruleParents = withSameAs(parentMap, sameAs);
  const withParents = ruleParents.size > 0 && !named.typeParents ? { ...named, typeParents: ruleParents } : named;
  if (relations.length === 0) return withParents;
  const ownIds = new Set(relations.map((relation) => metaRelationIdOf(relation.id)));
  const typeOf = new Map(graph.elements.map((element) => [element.id, element.typeId ?? element.id]));
  return {
    ...withParents,
    relationships: graph.relationships.map((relationship) => {
      if (relationship.relationId) return relationship;
      if (relationship.id && ownIds.has(relationship.id)) return { ...relationship, relationId: relationship.id };
      const relationId = deriveRelationId(
        relationship,
        typeOf.get(relationship.source),
        typeOf.get(relationship.target),
        relations,
        parentMap,
      );
      return relationId ? { ...relationship, relationId } : relationship;
    }),
  };
}

/**
 * The type hierarchy as rules see it (#68): two types that are Same as each
 * other count as each other's supertypes, so a rule `for Staff member` also
 * looks at Nurse team elements, and `type = "Staff member"` holds for them.
 * Only rules and type tests read it; relationships are linked with the
 * Generalizations alone.
 */
export function withSameAs(
  parentMap: Map<string, Set<string>>,
  sameAs?: ReadonlyArray<readonly [string, string]>,
): Map<string, Set<string>> {
  if (!sameAs || sameAs.length === 0) return parentMap;
  const merged = new Map(Array.from(parentMap, ([type, parents]) => [type, new Set(parents)] as const));
  const add = (type: string, parent: string) => {
    if (type === parent) return;
    const parents = merged.get(type) ?? new Set<string>();
    parents.add(parent);
    merged.set(type, parents);
  };
  for (const [a, b] of sameAs) {
    add(a, b);
    add(b, a);
  }
  return merged;
}

/** The Same as pairs among a metamodel's relationships, by type id. */
export const sameAsPairsOf = (relations: Array<Pick<MetaRelation, "edgeType" | "sourceTypeId" | "targetTypeId">>): Array<[string, string]> =>
  relations.filter((relation) => relation.edgeType === "equivalence").map((relation) => [relation.sourceTypeId, relation.targetTypeId]);

/** A project's elements and the relationships of all its diagrams. */
export interface RelatedGraph {
  elements: GraphElement[];
  relationships: GraphRelationship[];
  /**
   * Which types specialize which, from the metamodels: rules for a type, and
   * `type = "type:…"`, then take in elements of its subtypes.
   */
  typeParents?: TypeParents;
  /** The types' names, so that a rule naming a type by name takes in its subtypes too. */
  typeNames?: TypeNames;
}

/** The kinds of attribute whose value is calculated, not entered. */
export const isCalculatedAttribute = (attribute: { type?: string }) =>
  attribute.type === "derived" || attribute.type === "related";

const ATTRIBUTE_REFERENCE_PREFIX = "attr:";

/** Whether a reference names one of these attributes (by stored id or by name), never the formula's own. */
function namesAnAttribute(reference: string, attributes: GraphAttribute[], currentAttributeId?: string): boolean {
  const trimmed = reference.trim();
  const candidates = attributes.filter((candidate) => candidate.id !== currentAttributeId);
  if (trimmed.startsWith(ATTRIBUTE_REFERENCE_PREFIX)) {
    const id = trimmed.slice(ATTRIBUTE_REFERENCE_PREFIX.length);
    return candidates.some((candidate) => candidate.id === id);
  }
  const key = trimmed.toLowerCase();
  return candidates.some((candidate) => candidate.name.trim().toLowerCase() === key);
}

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
): { owner: GraphElement; attribute: GraphAttribute } {
  const via = candidate.via;
  if (via && !namesAnAttribute(reference, candidate.attributes) && namesAnAttribute(reference, via.attributes)) {
    return { owner: via, attribute: resolveAttributeReference(reference, via.attributes) };
  }
  return { owner: candidate, attribute: resolveAttributeReference(reference, candidate.attributes) };
}

/**
 * The attribute a formula's reference names: by its stored id
 * (`attr:<id>`) or by its name, never the attribute the formula belongs to.
 */
export function resolveAttributeReference<A extends GraphAttribute>(
  reference: string,
  attributes: A[],
  currentAttributeId?: string,
): A {
  const trimmed = reference.trim();
  const candidates = attributes.filter((candidate) => candidate.id !== currentAttributeId);
  if (trimmed.startsWith(ATTRIBUTE_REFERENCE_PREFIX)) {
    const found = candidates.find((candidate) => candidate.id === trimmed.slice(ATTRIBUTE_REFERENCE_PREFIX.length));
    if (!found) throw new Error("Referenced attribute no longer exists.");
    return found;
  }
  const key = trimmed.toLowerCase();
  const named = candidates.filter((candidate) => candidate.name.trim().toLowerCase() === key);
  if (named.length > 1) throw new Error(`Attribute reference "${trimmed}" is ambiguous.`);
  if (named.length === 0) throw new Error(`Unknown attribute "${trimmed}".`);
  return named[0];
}

/** A calculated number as it is shown and stored: no trailing float noise. */
export const formatCalculatedValue = (value: FormulaValue) => formatFormulaValue(value);

/**
 * An entered or stored value as a formula reads it: a date attribute's value
 * as a date; a stored calculated value as the date, number or text it shows
 * (#165, #168); anything else as a number (NaN when it is none).
 */
export function storedFormulaValue(raw: string, type?: string): FormulaValue {
  if (type === "date") {
    const days = formulaNumberOf(raw, "date");
    return Number.isFinite(days) ? new FormulaDate(days) : Number.NaN;
  }
  if (type === "derived" || type === "related") {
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
  /** Related elements left out because a decision's outcome does not lead to them (#219). */
  notTaken?: number;
  /** For `share` (#209): the routes it followed, those that count most first. */
  routes?: RouteExplanation;
}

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
  /** Why there is no value: a mistake (error) or something still missing (pending). */
  problem: { message: string; pending: boolean; notReached?: boolean } | null;
  explanations: AggregateExplanation[];
}

type Memo = { value: FormulaValue } | { error: unknown };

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

/** What a reference names: an attribute, or for list and only a related element's name, type or description. */
type Resolved = { owner: GraphElement; attribute: GraphAttribute } | { field: string };
type Resolutions = Map<ReferenceExpr, Resolved>;

/** A related element does not have an attribute that is read of it. */
class NotThereError extends Error {}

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

const SIZE_OPERATORS: ReadonlySet<ComparisonOperator> = new Set(["less-than", "less-than-or-equal", "greater-than", "greater-than-or-equal"]);

/** An element's name, type or description, as it is. */
const fieldText = (element: GraphElement, field: ElementField) =>
  field === "name" ? element.name : field === "type" ? element.type : (element.description ?? "");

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

/** Which relationship one is, for decisions: its name, so that a sequence stays one over several pairs of types. */
const familyOf = (relationship: GraphRelationship) => normalName(relationship.name);

/**
 * Reads an outcome of a decision (#219): `otherwise`, or a condition on the
 * decision's values, read as any other condition (`[remaining] >= 3970`,
 * `[status] = "go" and [fuel] > [reserve]`).
 */
export function parseOutcome(text: string): Expr | "otherwise" | Error {
  const trimmed = text.trim();
  if (["otherwise", "else"].includes(trimmed.toLowerCase())) return "otherwise";
  try {
    const condition = readCondition(trimmed);
    if (!condition) return new Error("An outcome is a condition, or otherwise.");
    // On the decision's own values: what leads on from it cannot decide it.
    if (pathExpressions(condition).length > 0) {
      return new Error("An outcome compares the decision's own values; it cannot read related elements. Put the value in an attribute of the decision.");
    }
    return condition;
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
}

/**
 * Calculates the Derived and Related Formulas of a graph's elements, and
 * whether a condition (a model rule's, a `where`, an `if`) holds for one.
 */
export class RelatedCalculator {
  private readonly elements = new Map<string, GraphElement>();
  private readonly outgoing = new Map<string, GraphRelationship[]>();
  private readonly incoming = new Map<string, GraphRelationship[]>();
  private readonly memo = new Map<string, Memo>();
  private readonly inProgress = new Set<string>();
  /** The attributes being calculated, outermost first: where a loop is found. */
  private readonly stack: Array<{ key: string; label: string; place: FormulaPlace }> = [];
  /**
   * While a loop of formulas is solved by repeating it (see solveLoop): the
   * value each attribute met again inside the loop is taken to have for this
   * round, and the stack position the loop starts at.
   */
  private solving: { guesses: Map<string, number>; from: number; written: string[] } | null = null;
  private readonly parsed = new Map<string, Expr | Error>();
  /** Set while the attribute being explained is calculated. */
  private explaining: AggregateExplanation[] | null = null;

  /** Which types specialize which, as the graph says. */
  readonly typeParents: TypeParents | undefined;
  readonly typeNames: TypeNames | undefined;

  /** Set on the copy that looks for loops hidden by an empty value (see formulaLoopProblems). */
  private probe: LoopProbe | null = null;

  constructor(private readonly graph: RelatedGraph) {
    this.typeParents = graph.typeParents;
    this.typeNames = graph.typeNames;
    for (const element of graph.elements) this.elements.set(element.id, element);
    // The same relationship drawn in several diagrams counts once. Copies of
    // one relationship share its key (#130). Before copies, the same
    // relationship was drawn again in another diagram: same ends, same name
    // and same values. Identical relationships in one diagram are records of
    // their own (two equal readings, two equal parts) and each counts (#426).
    // A relationship from an element to itself counts like any other (a
    // coupler, a step that repeats itself, #270).
    const seenKeys = new Set<string>();
    const drawings = new Map<string, Map<string, number>>();
    for (const relationship of graph.relationships) {
      const key = relationship.key ?? relationship.id;
      if (key !== undefined) {
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
      }
      if (!countsAsOwnRecord(relationship, drawings)) continue;
      const out = this.outgoing.get(relationship.source) ?? [];
      out.push(relationship);
      this.outgoing.set(relationship.source, out);
      const into = this.incoming.get(relationship.target) ?? [];
      into.push(relationship);
      this.incoming.set(relationship.target, into);
      if (relationship.outcome && this.elements.get(relationship.source)?.decision) this.decided.add(familyOf(relationship));
    }
  }

  // ---- Decisions (#219) -------------------------------------------------
  //
  // A decision is an element whose outgoing relationships carry outcomes: a
  // condition on the decision's own values, or `otherwise`. A relationship
  // with an outcome is followed only when the outcome holds. Along the
  // relationships decisions are made on ("followed by"), an element is
  // reached when it starts the sequence (nothing leads to it) or a followed
  // relationship from a reached element leads to it. Aggregates and rules see
  // only followed relationships; an aggregate of an element that is not
  // reached has no value (NotReachedError).

  /** The relationships decisions are made on: those with an outcome from a decision, by name. */
  private readonly decided = new Set<string>();
  private readonly reachMemo = new Map<string, boolean>();
  private readonly reachInProgress = new Set<string>();
  /** Counts the times a loop was met while working out what is reached. */
  private reachLoops = 0;
  private readonly outcomes = new Map<string, Expr | "otherwise" | Error>();
  private readonly outcomeMemo = new Map<GraphRelationship, boolean>();

  /** Whether the model has decisions with outcomes at all. */
  get hasDecisions(): boolean {
    return this.decided.size > 0;
  }

  /** An outcome as written: a condition, `otherwise`, or why it cannot be read. */
  readOutcome(text: string): Expr | "otherwise" | Error {
    const key = text.trim();
    let read = this.outcomes.get(key);
    if (read === undefined) {
      read = parseOutcome(key);
      this.outcomes.set(key, read);
    }
    return read;
  }

  /** Every relationship that leaves an element (each once, whatever diagram shows it). */
  outgoingOf(elementId: string): GraphRelationship[] {
    return this.outgoing.get(elementId) ?? [];
  }

  /** The outgoing relationships of a decision that carry an outcome. */
  outcomesOf(elementId: string): GraphRelationship[] {
    if (!this.elements.get(elementId)?.decision) return [];
    return (this.outgoing.get(elementId) ?? []).filter((relationship) => relationship.outcome);
  }

  /** The outgoing relationships of an element along the relationships decisions are made on. */
  decidedRelationshipsOf(elementId: string): GraphRelationship[] {
    return (this.outgoing.get(elementId) ?? []).filter((relationship) => this.decided.has(familyOf(relationship)));
  }

  /**
   * Whether a relationship's outcome holds for its decision (true for one
   * without an outcome, or whose source is no decision). `otherwise` holds
   * when no other outcome of the decision along the same relationship does.
   * Throws when a value the outcome compares cannot be calculated.
   */
  outcomeHolds(relationship: GraphRelationship): boolean {
    const decision = this.elements.get(relationship.source);
    if (!relationship.outcome || !decision?.decision) return true;
    const known = this.outcomeMemo.get(relationship);
    if (known !== undefined) return known;
    const read = this.readOutcome(relationship.outcome);
    if (read instanceof Error) {
      throw new Error(`The outcome "${relationship.outcome}" of ${decision.name || "a decision"} cannot be read: ${read.message}`);
    }
    let holds: boolean;
    if (read === "otherwise") {
      const family = familyOf(relationship);
      holds = !this.outcomesOf(decision.id).some(
        (other) =>
          other !== relationship && familyOf(other) === family && this.readOutcome(other.outcome!) !== "otherwise" && this.outcomeHolds(other),
      );
    } else {
      try {
        holds = this.meets(decision, read, true);
      } catch (error) {
        if (isNotReached(error)) throw error;
        const message = `${decision.name || "A decision"} cannot be decided ("${relationship.outcome}"): ${(error as Error).message}`;
        throw isFormulaPending(error) ? new FormulaPendingError(message) : new Error(message);
      }
    }
    this.outcomeMemo.set(relationship, holds);
    return holds;
  }

  /** Whether a relationship is followed: its source is reached and its outcome holds. */
  isFollowed(relationship: GraphRelationship): boolean {
    if (!this.decided.has(familyOf(relationship))) return true;
    return this.isReached(relationship.source) && this.outcomeHolds(relationship);
  }

  /**
   * Whether an element is reached: along every relationship decisions are
   * made on, nothing leads to it (it starts the sequence) or a followed
   * relationship does. Round a loop, an element counts as reached only when
   * something from outside the loop leads into it.
   */
  isReached(elementId: string): boolean {
    if (this.decided.size === 0) return true;
    const known = this.reachMemo.get(elementId);
    if (known !== undefined) return known;
    if (this.reachInProgress.has(elementId)) {
      this.reachLoops += 1;
      return false;
    }
    const loopsBefore = this.reachLoops;
    this.reachInProgress.add(elementId);
    let reached = true;
    try {
      const byFamily = new Map<string, GraphRelationship[]>();
      for (const relationship of this.incoming.get(elementId) ?? []) {
        const family = familyOf(relationship);
        if (!this.decided.has(family)) continue;
        byFamily.set(family, [...(byFamily.get(family) ?? []), relationship]);
      }
      for (const leading of Array.from(byFamily.values())) {
        let pending: unknown = null;
        let followed = false;
        for (const relationship of leading) {
          try {
            if (this.isReached(relationship.source) && this.outcomeHolds(relationship)) {
              followed = true;
              break;
            }
          } catch (error) {
            pending ??= error;
          }
        }
        // Not known while a decision that leads here cannot be decided.
        if (!followed && pending) throw pending;
        if (!followed) {
          reached = false;
          break;
        }
      }
    } finally {
      this.reachInProgress.delete(elementId);
    }
    // "Not reached" found while a loop was open may only be so for now.
    if (reached || this.reachLoops === loopsBefore || this.reachInProgress.size === 0) this.reachMemo.set(elementId, reached);
    return reached;
  }

  /** Why an element is not reached: the decision that took another outcome, or what before it is not reached. */
  whyNotReached(elementId: string): string {
    const element = this.elements.get(elementId);
    const name = element?.name || "This element";
    for (const relationship of this.incoming.get(elementId) ?? []) {
      if (!this.decided.has(familyOf(relationship))) continue;
      const source = this.elements.get(relationship.source);
      try {
        if (source && this.isReached(source.id) && relationship.outcome && !this.outcomeHolds(relationship)) {
          return `${name} is not reached: ${source.name || "a decision"} took another outcome than "${relationship.outcome}".`;
        }
      } catch {
        // Told where the decision itself is looked at.
      }
    }
    const before = (this.incoming.get(elementId) ?? [])
      .filter((relationship) => this.decided.has(familyOf(relationship)))
      .map((relationship) => this.elements.get(relationship.source)?.name)
      .filter(Boolean);
    return before.length ? `${name} is not reached: ${before.join(", ")} before it ${before.length === 1 ? "is" : "are"} not reached.` : `${name} is not reached.`;
  }

  /** Stops an aggregate of an element that is not reached: its sequence never gets there. */
  private requireReached(element: GraphElement) {
    if (this.decided.size > 0 && !this.isReached(element.id)) throw new NotReachedError(this.whyNotReached(element.id));
  }

  /**
   * The elements a selector reaches from an element, each once, with the
   * relationship that reaches it (the first, when several do).
   */
  related(elementId: string, selector: RelatedSelector): RelatedElement[] {
    // A relationship a decision does not follow leads nowhere (#219).
    const matches = (relationship: GraphRelationship) =>
      selectorMatches(relationship, selector.relationship) && (this.decided.size === 0 || this.isFollowed(relationship));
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

  private readonly links = new Map<GraphRelationship, GraphElement>();
  /** A relationship as an element, one per relationship, so its calculated attributes are remembered apart. */
  private linkElement(relationship: GraphRelationship): GraphElement {
    let link = this.links.get(relationship);
    if (!link) {
      link = linkElementOf(relationship);
      this.links.set(relationship, link);
    }
    return link;
  }

  /** The value of an attribute of an element: entered, or calculated. Throws when there is none. */
  value(elementId: string, attributeId: string): FormulaValue {
    const element = this.elements.get(elementId);
    const attribute = element?.attributes.find((candidate) => candidate.id === attributeId);
    if (!element || !attribute) throw new Error("Referenced attribute no longer exists.");
    return this.attributeValue(element, attribute);
  }

  /** The calculated attributes of an element, as stored values ("" where none can be calculated). */
  calculatedValues(elementId: string): Map<string, string> {
    const values = new Map<string, string>();
    const element = this.elements.get(elementId);
    for (const attribute of element?.attributes ?? []) {
      if (!isCalculatedAttribute(attribute)) continue;
      try {
        values.set(attribute.id, formatCalculatedValue(this.attributeValue(element!, attribute)));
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
          if (error instanceof NotANumberError || error instanceof DifferingValuesError) {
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
    const prober = new RelatedCalculator(this.graph);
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
      const notReached = isNotReached(error);
      return { value: null, problem: { message: (error as Error).message, pending, ...(notReached ? { notReached } : {}) }, explanations };
    } finally {
      this.explaining = null;
    }
  }

  private key(elementId: string, attributeId: string) {
    return `${elementId}\u0000${attributeId}`;
  }

  private parse(formula: string, related: boolean): Expr {
    const cacheKey = `${related ? "r" : "d"}\u0000${formula}`;
    let parsed = this.parsed.get(cacheKey);
    if (!parsed) {
      try {
        parsed = readFormula(formula, { related });
      } catch (error) {
        parsed = error as Error;
      }
      this.parsed.set(cacheKey, parsed);
    }
    if (parsed instanceof Error) throw parsed;
    return parsed;
  }

  private attributeValue(element: GraphElement, attribute: GraphAttribute): FormulaValue {
    if (!isCalculatedAttribute(attribute)) {
      const raw = attribute.value == null ? "" : String(attribute.value).trim();
      // An empty input is "not known yet", not zero.
      if (raw === "" && this.probe) {
        this.probe.waits.push(`"${attribute.name}" of ${element.name || "an element"} (no value yet)`);
        return 0;
      }
      if (raw === "") throw new FormulaPendingError(`"${attribute.name}" of ${element.name || "an element"} has no value yet.`);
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
    const known = this.memo.get(key);
    if (known && !this.explaining) {
      if ("value" in known) return known.value;
      throw known.error;
    }
    const label = `"${attribute.name}" of ${element.name || "an element"}`;
    if (this.inProgress.has(key) && this.solving) {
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
    this.stack.push({ key, label, place: { elementId: element.id, attributeId: attribute.id } });
    try {
      const formula = attribute.formula?.trim();
      if (!formula) throw new Error("Formula is required.");
      const node = this.parse(formula, attribute.type === "related");
      const frame: Frame = { focus: element, own: element, top: true, exclude: attribute.id, explanations: explaining };
      // Every reference is found before anything is calculated, so that a mistake shows even while an input is empty.
      const resolved = this.resolveAll(node, frame);
      this.explaining = null;
      const value = evaluateFormula(node, this.scope(frame, resolved));
      this.remember(key, { value });
      return value;
    } catch (error) {
      // A loop that starts here: solved by repeating it, when it settles.
      if (error instanceof CircularFormulaError && !this.solving && this.startsLoop(error, element, attribute)) {
        const solved = this.solveLoop(element, attribute, key, error);
        if (solved !== null) return solved;
        // Not solved: the loop's error as solveLoop worded it (still settling, #436).
        const unsolved = this.memo.get(key);
        if (unsolved && "error" in unsolved) throw unsolved.error;
      }
      this.remember(key, { error });
      throw error;
    } finally {
      this.inProgress.delete(key);
      this.stack.pop();
      this.explaining = explaining;
    }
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
    const ROUNDS = 1000;
    // What the failed first try remembered is the loop's error: forget it.
    for (const [memoKey, memo] of Array.from(this.memo)) {
      if ("error" in memo && memo.error instanceof CircularFormulaError) this.memo.delete(memoKey);
    }
    const from = this.stack.length - 1;
    const guesses = new Map<string, number>([[key, 0]]);
    const node = this.parse(attribute.formula!.trim(), attribute.type === "related");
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
    try {
      for (let count = 0; count < ROUNDS; count += 1) {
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
        settledAt.forEach((value, guessed) => guesses.set(guessed, value + 1));
        const moved = round();
        if (!moved || distance(moved, settledAt) > 1 - 1e-6) break;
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
    }
    // It does not settle: every attribute in it has the loop's error, without trying again.
    // One still closing in at the end is not said to grow (#436).
    const error = stillSettling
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
        const next = this.related(from.id, selector);
        if (!by) {
          known = next.map((candidate) => ({ next: candidate, weight: 1 }));
        } else {
          const entered = next.map((candidate) => this.branchShare(candidate, from, by.name, along));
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
  private branchShare(candidate: RelatedElement, from: GraphElement, by: string, along: string): number {
    const owner = candidate.via && namesAnAttribute(by, candidate.via.attributes) ? candidate.via : candidate;
    let attribute: GraphAttribute;
    try {
      attribute = resolveAttributeReference(by, owner.attributes);
    } catch {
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
    const by = node.by?.name;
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
      const owner = next[0].via && namesAnAttribute(by, next[0].via.attributes) ? next[0].via : next[0];
      found.push({ element: from, total: Number(total.toFixed(9)), branches: next.length, attribute: resolveAttributeReference(by, owner.attributes).name });
    }
    return found;
  }

  /** `sum([mass] of "consists of" where …)`: a value over the elements related to the one the frame looks at. */
  private aggregate(frame: Frame, node: AggregateExpr): { value: FormulaValue; explanation: AggregateExplanation } {
    const element = frame.focus;
    this.requireReached(element);
    const [step] = node.path;
    const related = this.related(element.id, step.selector);
    // In where, [x] reads the related element, and own [x] the element the formula belongs to.
    const where = step.where;
    const matching = where ? related.filter((candidate) => this.truth(where, { focus: candidate, own: frame.own, top: false }, true)) : related;
    const explanation: AggregateExplanation = { used: [], leftOut: related.length - matching.length, without: 0 };
    const notTaken = this.notTaken(element.id, step.selector);
    if (notTaken > 0) explanation.notTaken = notTaken;
    if (node.fn === "count") {
      explanation.used = matching.map((candidate) => candidate.name);
      return { value: matching.length, explanation };
    }
    const taken = node.value;
    if (!taken) throw new Error(`${node.fn} needs a value before "of": ${node.fn}([attribute] of …).`);
    // list and only also read the element's own name, type and description (#189).
    const texts = node.fn === "list" || node.fn === "only";
    const values: FormulaValue[] = [];
    // The first related value that could not be calculated, which list and only left out.
    let gap: FormulaGapError | null = null;
    for (const candidate of matching) {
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
        value = evaluateFormula(taken, this.scope(each, resolved));
      } catch (error) {
        // list and only leave out related elements without a value, as min and max leave none to take.
        if (texts && isFormulaPending(error)) {
          if (error instanceof FormulaGapError) gap ??= error;
          explanation.without += 1;
          continue;
        }
        throw error;
      }
      values.push(value);
      explanation.used.push(candidate.name);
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
    return { value: aggregateValues(node.fn, values), explanation };
  }

  /** How many relationships a selector would reach that no decision follows. */
  private notTaken(elementId: string, selector: RelatedSelector): number {
    if (this.decided.size === 0) return 0;
    const candidates = [
      ...(selector.direction !== "incoming" ? (this.outgoing.get(elementId) ?? []) : []),
      ...(selector.direction !== "outgoing" ? (this.incoming.get(elementId) ?? []) : []),
    ].filter((relationship) => selectorMatches(relationship, selector.relationship));
    return candidates.filter((relationship) => {
      try {
        return !this.isFollowed(relationship);
      } catch {
        return false;
      }
    }).length;
  }

  /** An element of the graph. */
  element(id: string): GraphElement | undefined {
    return this.elements.get(id);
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
    if (frame.top) return { owner: frame.own, attribute: resolveAttributeReference(reference.name, frame.own.attributes, frame.exclude) };
    if (reference.scope === "own") return { owner: frame.own, attribute: resolveAttributeReference(reference.name, frame.own.attributes) };
    try {
      return resolveRelatedAttribute(reference.name, frame.focus);
    } catch (error) {
      throw new NotThereError((error as Error).message);
    }
  }

  /** As `resolve`, for a value that is taken: list and only also read a related element's name, type and description (#189). */
  private resolveValue(reference: ReferenceExpr, frame: Frame): Resolved {
    if (frame.reads === "text" && !frame.top && reference.scope !== "own") {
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
    const resolved: Resolutions = new Map();
    for (const reference of frameReferences(node)) {
      if (!frame.top && reference.scope === "own") continue;
      resolved.set(reference, this.resolveValue(reference, frame));
    }
    return resolved;
  }

  /** The value a reference reads in a frame. */
  private read(reference: ReferenceExpr, frame: Frame, resolved?: Resolutions): FormulaValue {
    const found = resolved?.get(reference) ?? this.resolveValue(reference, frame);
    if ("field" in found) {
      if (found.field === "") throw new FormulaPendingError(`The ${reference.name.trim().toLowerCase()} of ${frame.focus.name || "an element"} is empty.`);
      return found.field;
    }
    const { owner, attribute } = found;
    if (!frame.reads || frame.top || reference.scope === "own") return this.attributeValue(owner, attribute);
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
      if (!isFormulaPending(error) || error instanceof FormulaGapError) throw error;
      throw new FormulaGapError(`"${attribute.name}" of ${owner.name || "a related element"} cannot be calculated: ${error.message}`);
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
      field: (node) => {
        const element = node.scope === "own" ? frame.own : frame.focus;
        const value = fieldText(element, node.field).trim();
        if (value === "") throw new FormulaPendingError(`The ${node.field} of ${element.name || "an element"} is empty.`);
        return value;
      },
      // An empty value a condition compares makes the formula not calculated yet, as in `where`.
      holds: (condition) => this.truth(condition, frame, true) === true,
      related: (node) => {
        const result = node.kind === "share" ? this.routeShare(frame, node) : this.aggregate(frame, node);
        frame.explanations?.push(result.explanation);
        return result.value;
      },
      reached: () => this.isReached(frame.focus.id),
      chosen: (reference) => {
        const attribute = attributeOf(reference);
        if (attribute.type !== "multiselect") {
          throw new Error(`count([${attribute.name}]) counts the options chosen in a multiselect attribute; "${attribute.name}" is not one.`);
        }
        return parseMultiselectValue(attribute.value).length;
      },
      bound: (reference, which) => rangeBound(attributeOf(reference), which),
    };
  }

  /** The value of an expression in a frame, calculated as a formula is. */
  private valueIn(node: Expr, frame: Frame): FormulaValue {
    return evaluateFormula(node, this.scope(frame, this.resolveAll(node, frame)));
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
    return this.truth(condition, { focus: element, own, top: own === element }, strict) === true;
  }

  /** As `meets` for a rule, but undefined when the condition cannot be decided. */
  verdict(element: GraphElement, condition: Expr, own: GraphElement = element): Verdict {
    return this.truth(condition, { focus: element, own, top: own === element }, false);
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

  /**
   * Whether an error of a rule's calculation means that it has no result (a
   * division by zero, a square root of a negative, a calculated value that
   * cannot be calculated), and not that there is nothing to calculate with:
   * an attribute the element does not have, or a value left empty.
   */
  private isUncalculable(error: unknown, operand: Expr, frame: Frame): boolean {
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
    const candidates = this.related(element.id, step.selector);
    // In where and has, [x] reads the related element; own [x] stays the formula's or rule's element.
    const holds = (condition: Expr | null, candidate: RelatedElement): Verdict =>
      !condition || this.truth(condition, { focus: candidate, own, top: false }, strict);
    const looked = candidates
      .map((candidate) => ({ candidate, where: holds(step.where, candidate) }))
      .filter(({ where }) => where !== false)
      .map(({ candidate, where }) => ({ candidate, where, has: holds(node.has, candidate) }));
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
        if (left === decides) return decides;
        const right = this.truth(node.right, frame, strict);
        if (right === decides) return decides;
        return left === undefined || right === undefined ? undefined : !decides;
      }
      case "not": {
        const holds = this.truth(node.operand, frame, strict);
        return holds === undefined ? undefined : !holds;
      }
      case "compare":
        return this.compares(node, frame, strict);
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
  private compares(node: CompareExpr, frame: Frame, strict: boolean): Verdict {
    const { operator } = node;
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
    // element without the attribute is "not there"; anything else is thrown.
    const side = (operand: Expr): number | string | null | undefined => {
      try {
        return calculated(operand);
      } catch (error) {
        if (strict && !(error instanceof NotThereError)) throw error;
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
    return compareValue(typeof a === "number" ? formatCalculatedValue(a) : a, operator, typeof b === "number" ? formatCalculatedValue(b) : b);
  }

  /** Whether a reference names a calculated value that cannot be calculated. */
  private isUncalculated(reference: ReferenceExpr, frame: Frame): boolean {
    try {
      const { owner, attribute } = this.resolve(reference, frame);
      return isCalculatedAttribute(attribute) && !this.hasValue(owner, attribute);
    } catch {
      return false;
    }
  }

  /** A comparison of values as they are entered; `right` is null for is set, is not set, is true and is false. */
  private comparesEntered(operator: ComparisonOperator, left: Plain, right: Plain | null, frame: Frame, strict: boolean): Verdict {
    if (!strict && operator !== "exists" && operator !== "missing") {
      const uncalculated = (side: Plain | null) => side?.kind === "attribute" && this.isUncalculated(side.reference, frame);
      if (uncalculated(left) || uncalculated(right)) return undefined;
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
    if (subject.kind === "literal") return compareValue(subject.value, effective, expected);
    if (subject.kind === "field") {
      const element = subject.node.scope === "own" ? frame.own : frame.focus;
      if (subject.node.field === "type") return typeMatches(element, effective, expected ?? "", this.typeParents, this.typeNames);
      return compareValue(fieldText(element, subject.node.field), effective, expected);
    }
    let attribute: GraphAttribute;
    let owner: GraphElement;
    try {
      ({ owner, attribute } = this.resolve(subject.reference, frame));
    } catch (error) {
      // In a formula a mistake is shown. Without the attribute, only "is not set" holds, as in model rules.
      if (strict && !(error instanceof NotThereError)) throw error;
      return effective === "missing";
    }
    let current: unknown = attribute.value;
    if (isCalculatedAttribute(attribute)) {
      // In a rule, a value that cannot be calculated is not set: only "is not set" holds (never read as 0).
      if (!strict && !this.hasValue(owner, attribute)) return effective === "missing";
      current = strict ? formatCalculatedValue(this.attributeValue(owner, attribute)) : this.currentValue(owner, attribute);
    } else if (strict && SIZE_OPERATORS.has(effective) && String(current ?? "").trim() === "") {
      // A number compared with nothing is not known yet.
      throw new FormulaPendingError(`"${attribute.name}" of ${owner.name || "a related element"} has no value yet.`);
    } else if (strict && !operatorTakesNoValue(effective)) {
      // A text in a number attribute ("8 °C") is not a number: the condition cannot be decided,
      // so `if()` is not calculated rather than taking its else branch (#133).
      assertNumberOrEmpty(attribute, owner);
    }
    return compareValue(current, effective, expected, attribute.type);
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
      ({ owner, attribute } = this.resolve(reference, frame));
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
    ...(data.decision === true ? { decision: true } : {}),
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
    ...(typeof data.outcome === "string" && data.outcome.trim() ? { outcome: data.outcome.trim() } : {}),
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
export const hasRelatedFormulas = (elements: Array<{ attributes: Array<{ type?: string }> }>) =>
  elements.some((element) => element.attributes.some((attribute) => attribute.type === "related"));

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
      isCalculatedAttribute(recordOf(attribute)) ? { ...recordOf(attribute), value: "" } : attribute,
    ),
  };
}

/**
 * The diagrams with every calculated attribute brought up to date over the
 * whole project, for what leaves the editor (exports). Returns the same
 * flows when the project has no Related Formula.
 */
export function withCalculatedValues<F extends FlowLike>(
  flows: F[],
  knowledge?: Pick<RelationKnowledge, "relations" | "parentMap" | "typeNames" | "sameAs">,
): F[] {
  const graph = graphFromFlows(flows);
  if (!hasRelatedFormulas(graph.elements)) return flows;
  const calculator = new RelatedCalculator(
    knowledge ? linkRelationships(graph, knowledge.relations, knowledge.parentMap, knowledge.typeNames, knowledge.sameAs) : graph,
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
  return flows.map((flow) => ({
    ...flow,
    nodes: flow.nodes.map((node) => {
      const data = recordOf(node.data);
      if (!Array.isArray(data.attributes)) return node;
      const values = calculated(node.id);
      if (values.size === 0) return node;
      return {
        ...node,
        data: {
          ...data,
          attributes: (data.attributes as GraphAttribute[]).map((attribute) =>
            values.has(attribute.id) ? { ...attribute, value: values.get(attribute.id) } : attribute,
          ),
        },
      };
    }),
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
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const storedId = (name: string) =>
  name.trim().startsWith(ATTRIBUTE_REFERENCE_PREFIX) ? name.trim().slice(ATTRIBUTE_REFERENCE_PREFIX.length) : null;

interface FormulaParts {
  references: ScopedReference[];
  selectors: NamedSelector[];
}

function partsOf(formula: string): FormulaParts | null {
  try {
    const parsed = readFormula(formula, { related: true });
    return { references: scopedReferences(parsed), selectors: namedSelectors(parsed) };
  } catch {
    return null;
  }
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
      } else if (!reference.nested) {
        // What is reached from a related element (one aggregate inside another) is not known here: it stays by name.
        const linked = linkedRelatedAttribute(reference.name, context.relatedAttributes(reference.within.path[0].selector));
        replacement = linked ? `[${ATTRIBUTE_REFERENCE_PREFIX}${linked.id}]` : null;
      }
    }
    return { start: reference.start, end: reference.end, replacement };
  });
  const selectors = parts.selectors.map((selector) => {
    if (selector.nested || storedRelationId(selector.relationship) !== null) return { start: selector.start, end: selector.end, replacement: null };
    const candidates = new Set(context.relationCandidates(selector.relationship, selector.direction));
    return {
      start: selector.start,
      end: selector.end,
      replacement: candidates.size === 1 ? `"${RELATIONSHIP_REFERENCE_PREFIX}${Array.from(candidates)[0]}"` : null,
    };
  });
  return rewrite(text, [...references, ...selectors]);
}

/**
 * A stored Related Formula as it is shown: attributes and relationships by
 * their names now. One that cannot be found is shown as stored, so that
 * nothing is lost.
 */
export function displayRelatedFormula(stored: string, context: RelatedFormulaContext): string {
  const nameOf = (id: string, reference: ScopedReference | null) => {
    const own = context.attributes.find((attribute) => attribute.id === id && attribute.id !== context.attributeId);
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
      .replace(/\[(attr:[^\]]+)\]/g, (match, raw: string) => {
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
    return formula.replace(/\[(attr:[^\]]+)\]/g, (match, raw: string) => {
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
  /** Types that are Same as each other (#68), for rules. */
  sameAs?: Array<[string, string]>;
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
  const linked = graph ? linkRelationships(graph, relations, parentMap, knowledge?.typeNames, knowledge?.sameAs) : null;
  // Which elements an aggregate reaches. Unlike in a calculation, an element
  // related to itself counts: in a metamodel, "Part consists of Part" is how a
  // roll-up is defined.
  const elements = new Map((linked?.elements ?? []).map((element) => [element.id, element]));
  elements.set(elementId, { id: elementId, name: "", type: "", attributes });
  // The attributes an aggregate can read: the reached elements', and their relationships'.
  const reachedAttributes = (selector: RelatedSelector) => {
    const ids = new Set<string>();
    const linkAttributes: GraphAttribute[] = [];
    for (const relationship of linked?.relationships ?? []) {
      if (!selectorMatches(relationship, selector.relationship)) continue;
      const outgoing = selector.direction !== "incoming" && relationship.source === elementId;
      const incoming = selector.direction !== "outgoing" && relationship.target === elementId;
      if (outgoing) ids.add(relationship.target);
      if (incoming) ids.add(relationship.source);
      if (outgoing || incoming) linkAttributes.push(...(relationship.attributes ?? []));
    }
    const reachedElements = Array.from(ids, (id) => elements.get(id)).filter((element): element is GraphElement => !!element);
    return [...reachedElements.flatMap((element) => element.attributes), ...linkAttributes];
  };
  const everywhere = new Map<string, GraphAttribute>();
  for (const attribute of knownAttributes) everywhere.set(attribute.id, attribute);
  for (const element of linked?.elements ?? []) {
    for (const attribute of element.attributes) if (!everywhere.has(attribute.id)) everywhere.set(attribute.id, attribute);
  }
  for (const relationship of linked?.relationships ?? []) {
    for (const attribute of relationship.attributes ?? []) if (!everywhere.has(attribute.id)) everywhere.set(attribute.id, attribute);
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
      for (const relationship of linked?.relationships ?? []) {
        if (!relationship.relationId || !sameName(relationship.name, name)) continue;
        const outgoing = relationship.source === elementId;
        const incoming = relationship.target === elementId;
        if ((direction !== "incoming" && outgoing) || (direction !== "outgoing" && incoming)) ids.add(relationship.relationId);
      }
      // ...and those the metamodel defines for its type, in that direction.
      for (const relation of relations) {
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
    linksRelationships: relations.some((relation) => !isTypeLevelRelationType(relation.edgeType)),
  };
}

/**
 * A metamodel's own relationships and Generalizations, from its graph (its
 * types and the relationships between them), for linking a type's formula.
 */
export function metamodelRelationsOf(
  graph: RelatedGraph,
): Pick<RelationKnowledge, "relations" | "parentMap"> & { typeNames: Map<string, string>; sameAs: Array<[string, string]> } {
  const relations: MetaRelation[] = graph.relationships
    .filter((relationship) => relationship.id)
    .map((relationship) => ({
      id: relationship.id!,
      label: relationship.name,
      edgeType: relationship.kind ?? "association",
      sourceTypeId: relationship.source,
      targetTypeId: relationship.target,
    }));
  return {
    relations: relations.filter((relation) => !isTypeLevelRelationType(relation.edgeType)),
    parentMap: typeParentMap(relations),
    sameAs: sameAsPairsOf(relations),
    // In a metamodel its elements are the types.
    typeNames: new Map(graph.elements.map((element) => [element.id, element.name])),
  };
}
