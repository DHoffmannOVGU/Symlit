/**
 * The text of a model rule: which elements it looks at, and the condition
 * under which its outcome (a tag or an issue) applies.
 *
 *   for Drone where [range] < 15
 *   for Process where none of incoming "executes"
 *   for Assembly where all of "consists of" have [status] = "released"
 *   for Print job where [price] < [total cost]
 *   for Machine where count(of "consists of") < 2
 *
 * The condition is the one expression language (shared/expression.ts), as a
 * formula's `where` and `if(…)` are: both sides of a comparison are values
 * (attributes, numbers, calculations, aggregates over related elements), and
 * a phrase over related elements (`any of`, `all of`, `none of`) checks them.
 * The rules panel builds the common cases with lists; both edit the same
 * text, which is what is stored (with attributes, relationships and types by
 * id where a name stands for one of them, so renames are followed).
 */
import type { ModelRuleCondition } from "./contracts";
import { displayEntryNames, storedEntry } from "./related-formula";
import type { ValueList } from "./value-lists";
import {
  comparisons,
  literalValue,
  namedSelectors,
  pathExpressions,
  pickedEntries,
  printExpression,
  readCondition,
  scopedReferences,
  type Expr,
  type NamedSelector,
  type Quantifier,
} from "./expression";
import { operatorTakesNoValue, printConditionValue, quoteText, type ConditionOperator, type RelatedSelector } from "./formula";

/** What the rules panel writes for something not chosen yet. */
export const RULE_PLACEHOLDER = "…";

const ATTRIBUTE_PREFIX = "attr:";
const RELATIONSHIP_PREFIX = "rel:";
const TYPE_PREFIX = "type:";

const TRUTH_WORDS = new Set(["yes", "no", "true", "false"]);

/**
 * Reads a rule's condition (what follows `where`) into its structure. Empty
 * text is no condition: the rule applies to every element it looks at.
 * Throws an Error that says what is wrong.
 */
export function parseRuleCondition(text: string, options: { placeholders?: boolean } = {}): Expr | null {
  // What the lists have not chosen yet reads only for the lists themselves.
  if (!options.placeholders && text.includes(RULE_PLACEHOLDER)) {
    throw new Error(`The condition is not finished: choose what ${RULE_PLACEHOLDER} stands for.`);
  }
  return readCondition(text, { related: true, units: true });
}

/** A rule's condition as written (what follows `where`). */
export const printRuleCondition = (condition: Expr | null): string => (condition ? printExpression(condition) : "");

const chainOf = (node: Expr, kind: "and" | "or"): Expr[] =>
  node.kind === kind ? [...chainOf(node.left, kind), ...chainOf(node.right, kind)] : [node];

/** A number with its unit, as the lists hold it (`125 mmHg`); null for anything else. */
function quantityOperand(text: string): Expr | null {
  if (!/^\s*-?\d/.test(text)) return null;
  try {
    const read = readCondition(`1 = ${text}`, { units: true });
    const value = read?.kind === "compare" ? read.right : null;
    const number = value?.kind === "negate" ? value.operand : value;
    return number?.kind === "number" && number.unit ? value : null;
  } catch {
    return null;
  }
}

/** A value to compare with, from what the lists hold: a number, yes/no, or a text. `measured`: the number may have a unit. */
function literalOperand(value: string | undefined, measured?: boolean): Expr {
  const text = value ?? "";
  if (!text.trim()) return { kind: "text", value: RULE_PLACEHOLDER };
  const quantity = measured ? quantityOperand(text) : null;
  if (quantity) return quantity;
  const printed = printConditionValue(text);
  if (TRUTH_WORDS.has(printed)) return { kind: "truth", value: printed as "yes" | "no" | "true" | "false" };
  if (printed === text.trim() && /^-?\d/.test(printed)) {
    const number = Number(printed);
    return number < 0 ? { kind: "negate", operand: { kind: "number", value: -number } } : { kind: "number", value: number };
  }
  return { kind: "text", value: text };
}

// --- The rules panel ----------------------------------------------------

/**
 * One row of the rules panel: about the element itself, or about the
 * elements related to it. The lists can show any condition made of these;
 * anything else is edited as text.
 */
export interface RuleBuilderComparison {
  kind: "comparison";
  source: "self" | "connected";
  /** Related elements: in which direction (any: both). */
  direction?: "any" | "incoming" | "outgoing";
  /** Related elements: by this relationship (its name, or "rel:<id>"); absent: any relationship. */
  relationship?: string;
  quantifier?: Quantifier;
  /** Related elements: only those of this type (a rule target); "all" or absent: any. */
  targetType?: string;
  /** "exists": related elements only need to be there. */
  field: "name" | "description" | "type" | "attribute" | "exists";
  attribute?: string;
  operator: ConditionOperator;
  value?: string;
  /** The attribute holds numbers, so `125 mmHg` is a number with its unit and not a text (#641). */
  measured?: boolean;
}

export interface RuleBuilderGroup {
  kind: "group";
  combinator: "all" | "any";
  conditions: Array<RuleBuilderComparison | RuleBuilderGroup>;
}

/** What a row compares: an attribute, or the element's name, description or type. */
const subjectOf = (field: RuleBuilderComparison["field"], attribute: string | undefined): Expr =>
  field === "attribute"
    ? { kind: "reference", scope: "focus", name: attribute?.trim() || RULE_PLACEHOLDER }
    : { kind: "field", scope: "focus", field: field === "exists" ? "name" : field };

function conditionFromComparison(comparison: RuleBuilderComparison): Expr {
  const right = operatorTakesNoValue(comparison.operator) ? null : literalOperand(comparison.value, comparison.measured);
  if (comparison.source === "self") {
    return { kind: "compare", operator: comparison.operator, left: subjectOf(comparison.field, comparison.attribute), right };
  }
  const direction = comparison.direction ?? "any";
  const relationship = comparison.relationship?.trim() || null;
  const selector: RelatedSelector = relationship
    ? { direction: direction === "incoming" ? "incoming" : "outgoing", relationship }
    : { direction: direction === "any" ? "both" : direction, relationship: null };
  const type = comparison.targetType && comparison.targetType !== "all" ? comparison.targetType : null;
  const where: Expr | null = type
    ? { kind: "compare", operator: "equals", left: { kind: "field", scope: "focus", field: "type" }, right: { kind: "text", value: `${TYPE_PREFIX}${type}` } }
    : null;
  const has: Expr | null =
    comparison.field === "exists"
      ? null
      : { kind: "compare", operator: comparison.operator, left: subjectOf(comparison.field, comparison.attribute), right };
  return { kind: "quantified", quantifier: comparison.quantifier ?? "any", path: [{ selector, where }], has };
}

/** The condition the lists of the rules panel show. */
export function ruleFromBuilder(group: RuleBuilderGroup): Expr | null {
  const items = group.conditions
    .map((item) => (item.kind === "group" ? ruleFromBuilder(item) : conditionFromComparison(item)))
    .filter((item): item is Expr => item !== null);
  if (items.length === 0) return null;
  const kind = group.combinator === "all" ? "and" : "or";
  return items.reduce((left, right) => ({ kind, left, right }));
}

/** A condition stored the old way, as the lists' structure. */
export const ruleFromModelCondition = (condition: ModelRuleCondition): Expr | null =>
  condition.kind === "group"
    ? ruleFromBuilder(condition as RuleBuilderGroup)
    : conditionFromComparison(condition as RuleBuilderComparison);

/** What the lists hold for a placeholder: nothing chosen. */
const chosen = (text: string) => (text === RULE_PLACEHOLDER ? "" : text);

/** The fixed value a row of the lists shows; null when it is read or calculated. */
function valueIn(node: Expr | null): Pick<RuleBuilderComparison, "value" | "measured"> | null {
  const literal = literalValue(node);
  if (literal === null || !node) return null;
  const number = node.kind === "negate" ? node.operand : node;
  return number.kind === "number" && number.unit ? { value: printExpression(node), measured: true } : { value: chosen(literal) };
}

/** What a row of the lists shows on its left: an attribute, or the name, description or type of the element looked at. */
function subjectIn(node: Expr): Pick<RuleBuilderComparison, "field" | "attribute"> | null {
  if (node.kind === "field" && node.scope === "focus") return { field: node.field };
  if (node.kind === "reference" && node.scope === "focus") return { field: "attribute", attribute: chosen(node.name) };
  return null;
}

function comparisonOf(node: Expr): RuleBuilderComparison | null {
  if (node.kind === "compare") {
    const subject = subjectIn(node.left);
    // The lists compare with fixed values only.
    const value = node.right ? valueIn(node.right) : {};
    if (!subject || value === null) return null;
    return { kind: "comparison", source: "self", ...subject, operator: node.operator, ...value };
  }
  if (node.kind !== "quantified") return null;
  const [{ selector, where }] = node.path;
  // The lists look one step away.
  if (selector.along) return null;
  const direction: RuleBuilderComparison["direction"] = selector.direction === "both" ? "any" : selector.direction;
  let targetType = "all";
  if (where) {
    // Only those of one type: where type = "type:<id>".
    const type =
      where.kind === "compare" &&
      where.operator === "equals" &&
      where.left.kind === "field" &&
      where.left.scope === "focus" &&
      where.left.field === "type" &&
      where.right?.kind === "text"
        ? where.right.value
        : null;
    if (type === null || !type.startsWith(TYPE_PREFIX)) return null;
    targetType = type.slice(TYPE_PREFIX.length);
  }
  const base: RuleBuilderComparison = {
    kind: "comparison",
    source: "connected",
    direction,
    ...(selector.relationship !== null ? { relationship: selector.relationship } : {}),
    quantifier: node.quantifier,
    targetType,
    field: "exists",
    operator: "exists",
  };
  const { has } = node;
  if (!has) return base;
  if (has.kind !== "compare") return null;
  const subject = subjectIn(has.left);
  const value = has.right ? valueIn(has.right) : {};
  if (!subject || value === null) return null;
  return { ...base, ...subject, operator: has.operator, ...(operatorTakesNoValue(has.operator) ? {} : value) };
}

/**
 * The lists of the rules panel for a condition, or null when they cannot
 * show it (it is then edited as text): comparisons with a fixed value and
 * phrases over related elements, combined with all or any, one group deep.
 */
export function builderFromRule(condition: Expr | null): RuleBuilderGroup | null {
  if (!condition) return { kind: "group", combinator: "all", conditions: [] };
  const top = condition.kind === "or" ? "or" : "and";
  const inner = top === "and" ? "or" : "and";
  const conditions: RuleBuilderGroup["conditions"] = [];
  for (const item of chainOf(condition, top)) {
    if (item.kind === inner) {
      const children = chainOf(item, inner).map(comparisonOf);
      if (children.some((child) => child === null)) return null;
      conditions.push({ kind: "group", combinator: inner === "and" ? "all" : "any", conditions: children as RuleBuilderComparison[] });
      continue;
    }
    const comparison = comparisonOf(item);
    if (!comparison) return null;
    conditions.push(comparison);
  }
  return { kind: "group", combinator: top === "and" ? "all" : "any", conditions };
}

// --- The whole text: for <type> where <condition> -----------------------

export const ALL_ELEMENTS = "all elements";
const ALL_WORDS = new Set(["all", "all elements", "every element", "everything", "elements", "anything"]);

/** A rule as text: `for <type> where <condition>`; `target` null: all elements. */
export function printRuleText(target: string | null, condition: string): string {
  let name = target === null ? ALL_ELEMENTS : target;
  if (target !== null && (ALL_WORDS.has(target.trim().toLowerCase()) || /\swhere(\s|$)/i.test(target) || /^["“]/.test(target))) {
    name = quoteText(target);
  }
  return condition.trim() ? `for ${name} where ${condition.trim()}` : `for ${name}`;
}

export interface RuleTextParts {
  /** The type's name as written; null: all elements. */
  target: string | null;
  /** What follows `where`. */
  condition: string;
}

/** Splits a rule's text into the type it names and its condition. Throws when the type is missing. */
export function splitRuleText(text: string): RuleTextParts {
  const header = /^\s*for\b\s*/i.exec(text);
  if (!header) {
    // Only a condition: about all elements.
    return { target: null, condition: text.replace(/^\s*where\b\s*/i, "") };
  }
  const rest = text.slice(header[0].length);
  const quoted = /^(["“])([^"”]*)["”]/.exec(rest);
  if (quoted) {
    const after = rest.slice(quoted[0].length);
    const where = /^\s*where\b\s*/i.exec(after);
    if (!where && after.trim()) throw new Error('After the type comes "where" and the condition.');
    return { target: quoted[2].trim(), condition: where ? after.slice(where[0].length) : "" };
  }
  const where = /(^|\s)where\b\s*/i.exec(rest);
  const name = (where ? rest.slice(0, where.index) : rest).trim();
  if (!name) throw new Error("After for comes a type, or all elements.");
  return {
    target: ALL_WORDS.has(name.toLowerCase()) ? null : name,
    condition: where ? rest.slice(where.index + where[0].length) : "",
  };
}

// --- Names and ids --------------------------------------------------------

/** What linking a rule's names to ids needs, and showing them by name again. */
export interface RuleTextContext {
  /**
   * The types a rule can name: their value as a rule's target, and their
   * name. A name stands for a `preferred` one (a type, not an element used
   * as one) before any other.
   */
  types: Array<{ value: string; label: string; preferred?: boolean }>;
  /** The attributes of the elements the rule looks at. */
  ownAttributes: Array<{ id: string; name: string }>;
  /** The attributes of elements they can be related to. */
  relatedAttributes: Array<{ id: string; name: string }>;
  /** The metamodel relationships a name may stand for, in that direction (their ids). */
  relationCandidates: (name: string, direction: RelatedSelector["direction"]) => string[];
  /** A metamodel relationship's name now; undefined when it cannot be found. */
  relationName: (id: string) => string | undefined;
  /** The lists whose entries a condition can name: `[flow] for "NH3"`. */
  lists?: ValueList[];
}

interface RuleSpans {
  /** `scoped`: an attribute of related elements, not of the element the rule looks at. `along`: of those any number of steps away. */
  references: Array<{ name: string; start: number; end: number; scoped: boolean; along: boolean }>;
  /** `nested`: reached from a related element, where what it may stand for is not known here. */
  selectors: NamedSelector[];
  types: Array<{ value: string; start: number; end: number }>;
}

/** Where a condition's text names attributes, relationships and types. */
function ruleSpans(condition: Expr | null): RuleSpans {
  if (!condition) return { references: [], selectors: [], types: [] };
  const types: RuleSpans["types"] = [];
  for (const { left, right } of comparisons(condition)) {
    // type = "Battery", or the other way round.
    const [field, other] = left.kind === "field" ? [left, right] : [right, left];
    if (field?.kind === "field" && field.field === "type" && other?.kind === "text" && other.start !== undefined && other.end !== undefined) {
      types.push({ value: other.value, start: other.start, end: other.end });
    }
  }
  return {
    references: scopedReferences(condition).map(({ name, start, end, within }) => ({ name, start, end, scoped: within !== null, along: within?.path[0].selector.along ?? false })),
    selectors: namedSelectors(condition),
    types,
  };
}

/** What a stored condition names: attributes, relationships and types, by id (`attr:`, `rel:`, `type:`) or by name. Throws when it cannot be read. */
export function namesInRule(stored: string): { attributes: string[]; relationships: string[]; types: string[] } {
  const { references, selectors, types } = ruleSpans(parseRuleCondition(stored));
  const unique = (names: string[]) => Array.from(new Set(names));
  return {
    attributes: unique(references.map((reference) => reference.name)),
    relationships: unique(selectors.map((selector) => selector.relationship)),
    types: unique(types.map((type) => type.value)),
  };
}

/** Replaces spans of the text from the last to the first, so earlier positions stay valid. */
function rewrite(text: string, spans: Array<{ start: number; end: number; replacement: string | null }>) {
  let next = text;
  for (const span of [...spans].sort((a, b) => b.start - a.start)) {
    if (span.replacement !== null) next = `${next.slice(0, span.start)}${span.replacement}${next.slice(span.end)}`;
  }
  return next;
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The one id a name stands for among attributes; null when none or several. */
function linkedAttribute(name: string, attributes: Array<{ id: string; name: string }>): string | null {
  const ids = new Set(attributes.filter((attribute) => sameName(attribute.name, name)).map((attribute) => attribute.id));
  return ids.size === 1 ? Array.from(ids)[0] : null;
}

/** The one type a name stands for; null when none or several. */
export function linkedType(name: string, types: RuleTextContext["types"]): string | null {
  const named = types.filter((type) => sameName(type.label, name));
  const preferred = named.filter((type) => type.preferred);
  const values = new Set((preferred.length > 0 ? preferred : named).map((type) => type.value));
  return values.size === 1 ? Array.from(values)[0] : null;
}

/** A type's name, for a type as a rule names it. */
function ruleTypeName(target: string, types: RuleTextContext["types"]): string | undefined {
  const plain = target.startsWith("node:") ? target.slice("node:".length) : target;
  return (
    types.find((type) => type.value === target) ??
    types.find((type) => type.value === plain || type.value === `node:${plain}`)
  )?.label;
}

/**
 * A rule's condition as written (by names) in the form it is stored: by ids
 * where a name stands for one attribute, relationship or type, so that it
 * follows renames. Text that cannot be read yet is stored as it is.
 */
export function storeRuleCondition(text: string, context: RuleTextContext): string {
  let condition: Expr | null;
  try {
    condition = parseRuleCondition(text);
  } catch {
    return text;
  }
  const spans = ruleSpans(condition);
  return rewrite(text, [
    ...spans.references.map((reference) => {
      // Along several steps names fit every element and relationship on the way; an id only some.
      if (reference.along || reference.name.startsWith(ATTRIBUTE_PREFIX)) return { ...reference, replacement: null };
      const id = linkedAttribute(reference.name, reference.scoped ? context.relatedAttributes : context.ownAttributes);
      return { ...reference, replacement: id ? `[${ATTRIBUTE_PREFIX}${id}]` : null };
    }),
    ...spans.selectors.map((selector) => {
      if (selector.nested || selector.along || selector.relationship.startsWith(RELATIONSHIP_PREFIX)) return { ...selector, replacement: null };
      const ids = new Set(context.relationCandidates(selector.relationship, selector.direction));
      return { ...selector, replacement: ids.size === 1 ? `"${RELATIONSHIP_PREFIX}${Array.from(ids)[0]}"` : null };
    }),
    ...spans.types.map((type) => {
      if (type.value.startsWith(TYPE_PREFIX)) return { ...type, replacement: null };
      const value = linkedType(type.value, context.types);
      return { ...type, replacement: value ? `"${TYPE_PREFIX}${value}"` : null };
    }),
    ...(condition ? pickedEntries(condition) : []).map((picked) => ({ ...picked, replacement: storedEntry(picked.entry, context.lists) })),
  ]);
}

/**
 * A stored condition as it is shown: attributes, relationships and types by
 * their names now. One that cannot be found is shown as stored, so that
 * nothing is lost.
 */
export function displayRuleCondition(
  stored: string,
  context: RuleTextContext,
  options: { keepTypes?: boolean } = {},
): string {
  const attributeName = (id: string, scoped: boolean | null) => {
    const first = scoped === true ? context.relatedAttributes : context.ownAttributes;
    const second = scoped === true ? context.ownAttributes : context.relatedAttributes;
    return (first.find((attribute) => attribute.id === id) ?? second.find((attribute) => attribute.id === id))?.name;
  };
  const relationship = (id: string) => {
    const name = context.relationName(id);
    return name ? quoteText(name) : null;
  };
  const type = (value: string) => {
    // The rules panel's lists choose types by id: they keep them.
    if (options.keepTypes) return null;
    const name = ruleTypeName(value, context.types);
    return name ? quoteText(name) : null;
  };
  let condition: Expr | null;
  try {
    condition = parseRuleCondition(stored);
  } catch {
    // Not readable: show what can be shown.
    return stored
      .replace(ATTRIBUTE_REFERENCES, (match, id: string) => {
        if (!match.endsWith("]")) return match;
        const name = attributeName(id, null);
        return name ? `[${name}]` : match;
      })
      .replace(/"rel:([^"]+)"/g, (match, id: string) => relationship(id) ?? match)
      .replace(/"type:([^"]+)"/g, (match, value: string) => type(value) ?? match);
  }
  const entry = (name: string) => {
    const shown = displayEntryNames(`"${name}"`, context.lists);
    return shown === `"${name}"` ? null : shown;
  };
  const spans = ruleSpans(condition);
  return rewrite(stored, [
    ...spans.references.map((reference) => {
      const id = reference.name.startsWith(ATTRIBUTE_PREFIX) ? reference.name.slice(ATTRIBUTE_PREFIX.length) : null;
      const name = id ? attributeName(id, reference.scoped) : undefined;
      return { ...reference, replacement: name ? `[${name}]` : null };
    }),
    ...spans.selectors.map((selector) => ({
      ...selector,
      replacement: selector.relationship.startsWith(RELATIONSHIP_PREFIX)
        ? relationship(selector.relationship.slice(RELATIONSHIP_PREFIX.length))
        : null,
    })),
    ...spans.types.map((span) => ({
      ...span,
      replacement: span.value.startsWith(TYPE_PREFIX) ? type(span.value.slice(TYPE_PREFIX.length)) : null,
    })),
    ...(condition ? pickedEntries(condition) : []).map((picked) => ({ ...picked, replacement: entry(picked.entry) })),
  ]);
}

/** `[attr:<id>]` in a text; an unclosed one takes the rest, so that its end is looked for once. */
const ATTRIBUTE_REFERENCES = /\[attr:([^\]]+)(?:\]|$)/g;

/**
 * Rewrites the ids a stored condition holds (types, relationships), for a
 * rule that is copied or read from another project.
 */
export function remapRuleIds(
  stored: string,
  map: {
    type?: (target: string) => string;
    relationship?: (id: string) => string;
    /** The name to write in place of an attribute's id; undefined keeps the id. */
    attributeName?: (id: string) => string | undefined;
  },
): string {
  let next = stored;
  if (map.attributeName) {
    next = next.replace(ATTRIBUTE_REFERENCES, (match, id: string) => {
        if (!match.endsWith("]")) return match;
      const name = map.attributeName!(id);
      return name === undefined ? match : `[${name}]`;
    });
  }
  if (map.type) next = next.replace(/"type:([^"]+)"/g, (_match, value: string) => `"${TYPE_PREFIX}${map.type!(value)}"`);
  if (map.relationship) {
    next = next.replace(/"rel:([^"]+)"/g, (_match, id: string) => `"${RELATIONSHIP_PREFIX}${map.relationship!(id)}"`);
  }
  return next;
}

/** Whether a condition looks at related elements (and so needs the project's relationships). */
export const ruleUsesRelationships = (condition: Expr | null): boolean => condition !== null && pathExpressions(condition).length > 0;
