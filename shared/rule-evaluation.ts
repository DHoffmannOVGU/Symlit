/**
 * Whether a model rule's condition holds for an element. Rules look at the
 * whole project, as Related Formulas do: an element's relationships are
 * those of all diagrams (each once), and calculated attributes are
 * calculated with the same calculator.
 */
import type { ModelRule } from "./contracts";
import { FormulaDate, formulaReferenceNames, type ConditionNode } from "./formula";
import {
  formatCalculatedValue,
  isCalculatedAttribute,
  resolveAttributeReference,
  resolveRelatedAttribute,
  typeMatches,
  type GraphAttribute,
  type GraphElement,
  type RelatedElement,
  RelatedCalculator,
} from "./related-formula";
import { literalValue, parseRuleCondition, ruleFromModelCondition, type RuleCondition, type RuleOperand } from "./rule-text";
import { compareValue, type ComparisonOperator } from "./value-comparison";

/**
 * A rule's condition: its text, or (for a rule stored before rules had
 * text) its lists. Null: no condition, the rule applies to every element it
 * looks at. Throws when the text cannot be read.
 */
export function ruleConditionOf(rule: Pick<ModelRule, "expression" | "condition">): RuleCondition | null {
  if (rule.expression !== undefined) return parseRuleCondition(rule.expression);
  return rule.condition ? ruleFromModelCondition(rule.condition) : null;
}

const MIRRORED: Partial<Record<ComparisonOperator, ComparisonOperator>> = {
  "less-than": "greater-than",
  "greater-than": "less-than",
  "less-than-or-equal": "greater-than-or-equal",
  "greater-than-or-equal": "less-than-or-equal",
};

/** A side of a comparison that is a value as entered, not a calculation. */
type Plain =
  | { kind: "literal"; value: string }
  | { kind: "field"; field: "name" | "description" | "type" }
  | { kind: "attribute"; name: string };

const plainOf = (operand: RuleOperand): Plain | null => {
  const literal = literalValue(operand);
  if (literal !== null) return { kind: "literal", value: literal };
  if (operand.kind === "field") return { kind: "field", field: operand.field };
  if (operand.kind === "value" && operand.node.kind === "reference") return { kind: "attribute", name: operand.node.name };
  return null;
};

const attributeOf = (element: GraphElement, name: string): GraphAttribute | null => {
  try {
    return resolveAttributeReference(name, element.attributes);
  } catch {
    return null;
  }
};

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

function holdsComparison(
  condition: Extract<RuleCondition, { kind: "compare" }>,
  element: GraphElement,
  calculator: RelatedCalculator,
): boolean {
  const { operator } = condition;
  const left = plainOf(condition.left);
  const right = condition.right ? plainOf(condition.right) : null;
  if (left && (right || !condition.right)) {
    // As entered: compared the way model rules always have (text, numbers, yes/no, lists).
    const flipped = left.kind === "literal" && right && right.kind !== "literal";
    const [subject, other] = flipped ? [right!, left] : [left, right];
    const effective = flipped ? (MIRRORED[operator] ?? operator) : operator;
    const otherValue = (() => {
      if (!other) return undefined;
      if (other.kind === "literal") return other.value;
      if (other.kind === "field") {
        return other.field === "name" ? element.name : other.field === "description" ? (element.description ?? "") : element.type;
      }
      const attribute = attributeOf(element, other.name);
      // A value that cannot be calculated compares with nothing.
      if (!attribute || !calculator.hasValue(element, attribute)) return undefined;
      return String(calculator.currentValue(element, attribute) ?? "");
    })();
    if (other && otherValue === undefined) return false;
    if (subject.kind === "literal") return compareValue(subject.value, effective, otherValue);
    if (subject.kind === "field") {
      if (subject.field === "type") return typeMatches(element, effective, otherValue ?? "", calculator.typeParents, calculator.typeNames);
      return compareValue(subject.field === "name" ? element.name : (element.description ?? ""), effective, otherValue);
    }
    const attribute = attributeOf(element, subject.name);
    // Without the attribute, only "is not set" holds.
    if (!attribute) return effective === "missing";
    // A calculated value that cannot be calculated is not set, as when a calculation is
    // compared: it never reads as 0 (a text in a number it builds on would flip rules).
    if (!calculator.hasValue(element, attribute)) return effective === "missing";
    return compareValue(calculator.currentValue(element, attribute), effective, otherValue, attribute.type);
  }
  // A calculation on at least one side: numbers, or a text in quotes.
  const valueOf = (operand: RuleOperand): number | string => {
    if (operand.kind === "value") {
      // A calculated date compares as a date (#165).
      const value = calculator.evaluateFor(element, operand.node);
      return value instanceof FormulaDate ? formatCalculatedValue(value) : value;
    }
    const literal = literalValue(operand);
    if (literal !== null) return literal;
    const { field } = operand as Extract<RuleOperand, { kind: "field" }>;
    return field === "name" ? element.name : field === "description" ? (element.description ?? "") : element.type;
  };
  let a: number | string;
  try {
    a = valueOf(condition.left);
  } catch {
    // Not calculable: "is not set" holds, nothing else does.
    return operator === "missing";
  }
  if (!condition.right) return operator === "exists";
  let b: number | string;
  try {
    b = valueOf(condition.right);
  } catch {
    return false;
  }
  if (typeof a === "number" && typeof b === "number") return compareNumbers(a, operator, b);
  return compareValue(typeof a === "number" ? formatCalculatedValue(a) : a, operator, typeof b === "number" ? formatCalculatedValue(b) : b);
}

/** Whether a rule's condition holds for an element of the calculator's graph. */
export function ruleHolds(condition: RuleCondition | null, element: GraphElement, calculator: RelatedCalculator): boolean {
  if (!condition) return true;
  switch (condition.kind) {
    case "and":
      return ruleHolds(condition.left, element, calculator) && ruleHolds(condition.right, element, calculator);
    case "or":
      return ruleHolds(condition.left, element, calculator) || ruleHolds(condition.right, element, calculator);
    case "not":
      return !ruleHolds(condition.operand, element, calculator);
    case "compare":
      return holdsComparison(condition, element, calculator);
    case "related": {
      const candidates = calculator.related(element.id, condition.selector);
      // `own [attribute]` in where or has is this element's value.
      const kept = condition.where ? candidates.filter((candidate) => calculator.meets(candidate, condition.where!, false, element)) : candidates;
      const matching = condition.has ? kept.filter((candidate) => calculator.meets(candidate, condition.has!, false, element)) : kept;
      if (condition.quantifier === "none") return matching.length === 0;
      if (condition.quantifier === "all") return kept.length > 0 && matching.length === kept.length;
      return matching.length > 0;
    }
  }
}

/**
 * The calculated values a rule reads for an element that cannot be
 * calculated, with why (#151): `"shortest station box" of M4 (None of the
 * related elements has a value to take.)`. Such a rule silently does not
 * hold for the element; Validate says it could not be checked. Values
 * entered empty are not listed: an empty value is a value a rule can test.
 */
export function ruleBlockers(condition: RuleCondition | null, element: GraphElement, calculator: RelatedCalculator): string[] {
  return ruleBlockerDetails(condition, element, calculator).map(
    (blocker) => `"${blocker.attributeName}" of ${blocker.ownerName}${blocker.why ? ` (${blocker.why})` : ""}`,
  );
}

/** A calculated value a rule reads that cannot be calculated, and why. */
export type RuleBlocker = { ownerId: string; ownerName: string; attributeName: string; why: string };

/**
 * `ruleBlockers`, as parts. A side of an `and` that is false without any
 * missing value decides the condition, and so does a side of an `or` that
 * holds (#180): what the other side reads cannot change the result, so it
 * is not listed (`[spare price] is set and ...` for an element without one).
 */
export function ruleBlockerDetails(condition: RuleCondition | null, element: GraphElement, calculator: RelatedCalculator): RuleBlocker[] {
  const found = new Map<string, RuleBlocker>();
  const check = (owner: GraphElement, attribute: GraphAttribute | null) => {
    if (!attribute || !isCalculatedAttribute(attribute) || calculator.hasValue(owner, attribute)) return;
    const key = `${owner.id}\u0000${attribute.id}`;
    if (found.has(key)) return;
    const problem = calculator.explain(owner.id, attribute.id).problem;
    // Not reached (a decision took another outcome): nothing to check there, and nothing to fill in (#219).
    if (problem?.notReached) return;
    const why = problem?.message?.trim().replace(/\.$/, "") ?? "";
    found.set(key, { ownerId: owner.id, ownerName: owner.name || "an element", attributeName: attribute.name, why });
  };
  const operand = (side: RuleOperand | null) => {
    if (!side) return;
    const plain = plainOf(side);
    if (plain?.kind === "attribute") return check(element, attributeOf(element, plain.name));
    if (side.kind === "value") {
      for (const name of formulaReferenceNames(side.node)) check(element, attributeOf(element, name));
    }
  };
  const where = (node: ConditionNode | null | undefined, candidate: RelatedElement) => {
    if (!node) return;
    if (node.kind !== "compare") {
      where(node.left, candidate);
      where(node.right, candidate);
      return;
    }
    if (node.own) check(element, attributeOf(element, node.own.name));
    if (node.field.kind !== "attribute") return;
    try {
      const { owner, attribute } = resolveRelatedAttribute(node.field.name, candidate);
      check(owner, attribute);
    } catch {
      // Without the attribute, the comparison is about a missing value: nothing to calculate.
    }
  };
  const walk = (node: RuleCondition | null) => {
    if (!node) return;
    switch (node.kind) {
      case "and":
      case "or": {
        // A side that decides the result on its own leaves nothing to check.
        const decides = (side: RuleCondition) =>
          ruleHolds(side, element, calculator) === (node.kind === "or") &&
          ruleBlockerDetails(side, element, calculator).length === 0;
        if (decides(node.left) || decides(node.right)) return;
        walk(node.left);
        walk(node.right);
        return;
      }
      case "not":
        walk(node.operand);
        return;
      case "compare":
        operand(node.left);
        operand(node.right);
        return;
      case "related":
        for (const candidate of calculator.related(element.id, node.selector)) {
          where(node.where, candidate);
          where(node.has, candidate);
        }
        return;
    }
  };
  walk(condition);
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
export function ruleWitnesses(condition: RuleCondition | null, element: GraphElement, calculator: RelatedCalculator): RuleWitness[] {
  const found = new Map<string, RuleWitness>();
  const shown = (owner: GraphElement, attribute: GraphAttribute) => {
    const value = calculator.currentValue(owner, attribute);
    return value === undefined || value === null || value === "" ? "no value" : String(value);
  };
  const compared = (node: ConditionNode, candidate: RelatedElement, values: string[]) => {
    if (node.kind !== "compare") {
      compared(node.left, candidate, values);
      compared(node.right, candidate, values);
      return;
    }
    if (node.field.kind === "attribute") {
      try {
        const { owner, attribute } = resolveRelatedAttribute(node.field.name, candidate);
        values.push(`${attribute.name} = ${shown(owner, attribute)}`);
      } catch {
        // Not an attribute of this element: nothing to show.
      }
    }
    if (node.own) {
      const own = attributeOf(element, node.own.name);
      if (own) values.push(`${own.name} of ${element.name || "this element"} = ${shown(element, own)}`);
    }
  };
  const walk = (node: RuleCondition | null) => {
    if (!node || !ruleHolds(node, element, calculator)) return;
    switch (node.kind) {
      case "and":
      case "or":
        walk(node.left);
        walk(node.right);
        return;
      case "related": {
        if (node.quantifier === "none") return;
        const candidates = calculator.related(element.id, node.selector);
        const kept = node.where ? candidates.filter((candidate) => calculator.meets(candidate, node.where!, false, element)) : candidates;
        const matching = node.has ? kept.filter((candidate) => calculator.meets(candidate, node.has!, false, element)) : kept;
        for (const candidate of matching) {
          if (found.has(candidate.id)) continue;
          const values: string[] = [];
          if (node.has) compared(node.has, candidate, values);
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
function closestName(name: string, known: Iterable<string>): string | null {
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
  condition: RuleCondition | null,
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
  const read = (name: string, related: boolean) => {
    const key = attributeKey(name);
    if (!key || key.startsWith(ATTRIBUTE_ID_PREFIX) || (related && FIELD_NAMES.has(key)) || found.has(key)) return;
    const known = related ? everywhere() : own;
    if (known.has(key)) return;
    found.set(key, { name: name.trim(), related, suggestion: closestName(name, known.values()) });
  };
  const operand = (side: RuleOperand | null) => {
    if (side?.kind !== "value") return;
    for (const name of formulaReferenceNames(side.node)) read(name, false);
  };
  const where = (node: ConditionNode | null) => {
    if (!node) return;
    if (node.kind !== "compare") {
      where(node.left);
      where(node.right);
      return;
    }
    if (node.own) read(node.own.name, false);
    if (node.field.kind === "attribute") read(node.field.name, true);
  };
  const walk = (node: RuleCondition) => {
    switch (node.kind) {
      case "and":
      case "or":
        walk(node.left);
        walk(node.right);
        return;
      case "not":
        walk(node.operand);
        return;
      case "compare":
        operand(node.left);
        operand(node.right);
        return;
      case "related":
        where(node.where);
        where(node.has);
        return;
    }
  };
  walk(condition);
  return Array.from(found.values());
}
