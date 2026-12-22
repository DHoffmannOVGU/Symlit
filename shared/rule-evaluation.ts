/**
 * Whether a model rule's condition holds for an element. Rules look at the
 * whole project, as Related Formulas do: an element's relationships are
 * those of all diagrams (each once), and a rule's condition is calculated
 * by the same calculator as a formula's (shared/related-formula.ts). What a
 * rule adds is here: what it could not check, which related elements made
 * it hold, and which attributes it reads that are nowhere.
 */
import type { ModelRule } from "./contracts";
import { frameReferences, printExpression, type Expr, type ReferenceExpr } from "./expression";
import {
  isCalculatedAttribute,
  resolveAttributeReference,
  resolveRelatedAttribute,
  type GraphAttribute,
  type GraphElement,
  type RelatedElement,
  RelatedCalculator,
} from "./related-formula";
import { parseRuleCondition, ruleFromModelCondition } from "./rule-text";

/**
 * A rule's condition: its text, or (for a rule stored before rules had
 * text) its lists. Null: no condition, the rule applies to every element it
 * looks at. Throws when the text cannot be read.
 */
export function ruleConditionOf(rule: Pick<ModelRule, "expression" | "condition">): Expr | null {
  if (rule.expression !== undefined) return parseRuleCondition(rule.expression);
  return rule.condition ? ruleFromModelCondition(rule.condition) : null;
}

const attributeOf = (element: GraphElement, name: string): GraphAttribute | null => {
  try {
    return resolveAttributeReference(name, element.attributes);
  } catch {
    return null;
  }
};

/**
 * The attribute a reference names where a rule reads it: of the element the
 * rule looks at, or (`related`: inside `where` or `has`) of a related
 * element or the relationship that reaches it. Null when it is not there.
 */
function attributeRead(
  reference: ReferenceExpr,
  element: GraphElement,
  related: RelatedElement | null,
): { owner: GraphElement; attribute: GraphAttribute } | null {
  if (!related || reference.scope === "own") {
    const attribute = attributeOf(element, reference.name);
    return attribute ? { owner: element, attribute } : null;
  }
  try {
    return resolveRelatedAttribute(reference.name, related);
  } catch {
    return null;
  }
}

/** The references a comparison reads on the element it is about (not those inside its aggregates). */
const comparedReferences = (node: Extract<Expr, { kind: "compare" }>): ReferenceExpr[] => [
  ...frameReferences(node.left),
  ...(node.right ? frameReferences(node.right) : []),
];

/** Whether a rule's condition holds for an element of the calculator's graph. */
export function ruleHolds(condition: Expr | null, element: GraphElement, calculator: RelatedCalculator): boolean {
  return !condition || calculator.meets(element, condition);
}

/**
 * Something a rule needs that cannot be calculated, and why: a calculated
 * attribute it reads, or (`calculation`) a side of a comparison in the rule
 * itself or, when its sides have no order (#468), the comparison, whose text
 * is then the `name`.
 */
export type RuleBlocker = { ownerId: string; ownerName: string; name: string; calculation: boolean; why: string };

/** How a message names it: an attribute in quotes, a calculation as the rule writes it. */
export const blockerName = (blocker: Pick<RuleBlocker, "name" | "calculation">) =>
  blocker.calculation ? `\`${blocker.name}\`` : `"${blocker.name}"`;

/**
 * What keeps a rule from being decided for an element (#151, #456):
 * calculated values it reads that cannot be calculated (`"shortest station
 * box" of M4: None of the related elements has a value to take`), and
 * calculations of its own without a result (`[heating power] / [ohmic
 * power]`: Cannot divide by zero). Such a rule does not hold for the
 * element, also under `not`; Validate says it could not be checked. Values
 * entered empty are not listed: an empty value is a value a rule can test.
 *
 * Nothing is listed when the rule is decided without them: by a side of an
 * `and` that is false or a side of an `or` that holds (#180), such as
 * `[spare price] is set and ...` for an element without one.
 */
export function ruleBlockers(condition: Expr | null, element: GraphElement, calculator: RelatedCalculator): RuleBlocker[] {
  const found = new Map<string, RuleBlocker>();
  const add = (owner: GraphElement, id: string, blocker: Pick<RuleBlocker, "name" | "calculation">, message = "") => {
    const key = `${owner.id}\u0000${id}`;
    if (found.has(key)) return;
    found.set(key, { ownerId: owner.id, ownerName: owner.name || "an element", ...blocker, why: message.trim().replace(/\.$/, "") });
  };
  /** Adds the calculated values a side reads that cannot be calculated; whether there are any. */
  const addUncalculated = (side: Expr, related: RelatedElement | null) => {
    const reads = frameReferences(side)
      .map((reference) => attributeRead(reference, element, related))
      .filter((read) => read && isCalculatedAttribute(read.attribute) && !calculator.hasValue(read.owner, read.attribute));
    for (const read of reads) {
      const { owner, attribute } = read!;
      add(owner, attribute.id, { name: attribute.name, calculation: false }, calculator.explain(owner.id, attribute.id).problem?.message);
    }
    return reads.length > 0;
  };
  /** `related`: the related element a `where` or `has` is about; null for the rule's own element. */
  const walk = (node: Expr | null, related: RelatedElement | null) => {
    const focus = related ?? element;
    if (!node || calculator.verdict(focus, node, element) !== undefined) return;
    switch (node.kind) {
      case "and":
      case "or":
        walk(node.left, related);
        walk(node.right, related);
        return;
      case "not":
        walk(node.operand, related);
        return;
      case "compare": {
        const order = calculator.orderProblem(focus, node, element);
        if (order !== null) {
          const name = printExpression(node);
          add(focus, name, { name, calculation: true }, order);
          return;
        }
        for (const side of node.right ? [node.left, node.right] : [node.left]) {
          if (addUncalculated(side, related)) continue;
          const problem = calculator.calculationProblem(focus, side, element);
          const name = printExpression(side);
          if (problem !== null) add(focus, name, { name, calculation: true }, problem);
        }
        return;
      }
      case "reference":
        addUncalculated(node, related);
        return;
      case "quantified":
        for (const candidate of calculator.phraseElements(node, focus, element).undecided) {
          walk(node.path[0].where, candidate);
          walk(node.has, candidate);
        }
        return;
      default:
        return;
    }
  };
  walk(condition, null);
  return Array.from(found.values());
}

/** A related element that made a rule hold, with the values its condition compared. */
export type RuleWitness = { id: string; name: string; values: string[] };

/**
 * The related elements that make a rule hold for an element (#176): for
 * `any of "must meet" has [minimum usable satellites] > own [usable
 * satellites]`, the requirements that meet `has`, each with the values it
 * compared (`minimum usable satellites = 30`, `usable satellites of
 * Galileo = 28`). `none of` and conditions under `not` name none: no related element
 * makes those hold. Call it only for an element the rule holds for.
 */
export function ruleWitnesses(condition: Expr | null, element: GraphElement, calculator: RelatedCalculator): RuleWitness[] {
  const found = new Map<string, RuleWitness>();
  const shown = (owner: GraphElement, attribute: GraphAttribute) => {
    const value = calculator.currentValue(owner, attribute);
    return value === undefined || value === null || value === "" ? "no value" : String(value);
  };
  const compared = (node: Expr, candidate: RelatedElement, values: string[]) => {
    switch (node.kind) {
      case "and":
      case "or":
        compared(node.left, candidate, values);
        compared(node.right, candidate, values);
        return;
      case "not":
        compared(node.operand, candidate, values);
        return;
      case "compare":
        for (const reference of comparedReferences(node)) {
          // Not an attribute there: nothing to show.
          const read = attributeRead(reference, element, candidate);
          if (!read) continue;
          const whose = reference.scope === "own" ? ` of ${element.name || "this element"}` : "";
          values.push(`${read.attribute.name}${whose} = ${shown(read.owner, read.attribute)}`);
        }
        return;
      default:
        return;
    }
  };
  const walk = (node: Expr | null) => {
    if (!node || !ruleHolds(node, element, calculator)) return;
    switch (node.kind) {
      case "and":
      case "or":
        walk(node.left);
        walk(node.right);
        return;
      case "quantified": {
        if (node.quantifier === "none") return;
        const { has } = node;
        for (const candidate of calculator.phraseElements(node, element).matching) {
          if (found.has(candidate.id)) continue;
          const values: string[] = [];
          if (has) compared(has, candidate, values);
          found.set(candidate.id, { id: candidate.id, name: candidate.name || "an element", values: Array.from(new Set(values)) });
        }
        return;
      }
      default:
        return;
    }
  };
  walk(condition);
  return Array.from(found.values());
}

/** An attribute a rule reads that nothing it looks at has (#215), and the closest name there is. */
export type UnknownRuleAttribute = { name: string; related: boolean; suggestion: string | null };

const ATTRIBUTE_ID_PREFIX = "attr:";
const FIELD_NAMES = new Set(["name", "type", "description"]);
const attributeKey = (name: string) => name.trim().toLowerCase();

/** The number of single-letter edits between two names (for "did you mean"). */
function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let previous = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const kept = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = kept;
    }
  }
  return row[b.length];
}

/** The known name closest to a misspelt one, when it is close enough to be a typo. */
export function closestName(name: string, known: Iterable<string>): string | null {
  const key = attributeKey(name);
  let best: { name: string; distance: number } | null = null;
  for (const candidate of Array.from(known)) {
    const distance = editDistance(key, attributeKey(candidate));
    if (distance <= Math.max(1, Math.floor(key.length / 4)) && (!best || distance < best.distance)) best = { name: candidate, distance };
  }
  return best?.name ?? null;
}

/**
 * The attributes a rule's condition reads that no element it looks at has
 * (`targets`, the elements of its type in the whole model), or, for what
 * `where` and `has` read of related elements, that no element or
 * relationship of the model has (#215). A misspelt `[reliabilty] < 1` is
 * never true, so the rule would pass silently. Names are matched as
 * formulas match them, case aside; a related element's `[name]`, `[type]`
 * and `[description]` are not attributes to look for. Nothing is reported while the rule looks at no element.
 */
export function unknownRuleAttributes(
  condition: Expr | null,
  targets: GraphElement[],
  graph: { elements: GraphElement[]; relationships: Array<{ attributes?: GraphAttribute[] }> },
): UnknownRuleAttribute[] {
  if (!condition || targets.length === 0) return [];
  const own = new Map<string, string>();
  for (const target of targets) for (const attribute of target.attributes) own.set(attributeKey(attribute.name), attribute.name);
  let anywhere: Map<string, string> | null = null;
  const everywhere = () => {
    if (!anywhere) {
      anywhere = new Map(own);
      for (const element of graph.elements) for (const attribute of element.attributes) anywhere.set(attributeKey(attribute.name), attribute.name);
      for (const relationship of graph.relationships) {
        for (const attribute of relationship.attributes ?? []) anywhere.set(attributeKey(attribute.name), attribute.name);
      }
    }
    return anywhere;
  };
  const found = new Map<string, UnknownRuleAttribute>();
  /** `related`: read of a related element (inside `where` or `has`), not of the element the rule looks at. */
  const read = (reference: ReferenceExpr, inPhrase: boolean) => {
    const related = inPhrase && reference.scope !== "own";
    const key = attributeKey(reference.name);
    if (!key || key.startsWith(ATTRIBUTE_ID_PREFIX) || (related && FIELD_NAMES.has(key)) || found.has(key)) return;
    const known = related ? everywhere() : own;
    if (known.has(key)) return;
    found.set(key, { name: reference.name.trim(), related, suggestion: closestName(reference.name, known.values()) });
  };
  const walk = (node: Expr | null, inPhrase: boolean) => {
    if (!node) return;
    switch (node.kind) {
      case "and":
      case "or":
        walk(node.left, inPhrase);
        walk(node.right, inPhrase);
        return;
      case "not":
        walk(node.operand, inPhrase);
        return;
      case "compare":
        for (const reference of comparedReferences(node)) read(reference, inPhrase);
        return;
      case "reference":
        read(node, inPhrase);
        return;
      case "quantified":
        walk(node.path[0].where, true);
        walk(node.has, true);
        return;
      default:
        return;
    }
  };
  walk(condition, false);
  return Array.from(found.values());
}
