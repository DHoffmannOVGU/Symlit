/**
 * Whether a model rule's condition holds for an element. Rules look at the
 * whole project, as Related Formulas do: an element's relationships are
 * those of all diagrams (each once), and a rule's condition is calculated
 * by the same calculator as a formula's (shared/related-formula.ts). What a
 * rule adds is here: what it could not check, which related elements made
 * it hold, and which attributes it reads that are nowhere.
 */
import { unlessTooMuch, Work } from "./calculation-work";
import type { ModelRule } from "./contracts";
import { formulaReferenceNames, frameReferences, printExpression, scopedReferences, wantedEntry, type Expr, type ReferenceExpr } from "./expression";
import {
  isCalculatedAttribute,
  isOfTargetType,
  nameAsWritten,
  resolveAttributeReference,
  resolveRelatedAttribute,
  type GraphAttribute,
  type GraphElement,
  type RelatedElement,
  RelatedCalculator,
  type RelatedGraph,
} from "./related-formula";
import { closestName, LOOKING_FOR_NAMES } from "./closest-name";
import type { WantedEntry } from "./value-lists";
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

const ATTRIBUTE_ID_PREFIX = "attr:";

/** Without `wanted`, any entry of an attribute with a value for each entry of a list: whether it is there. */
const attributeOf = (element: GraphElement, name: string, wanted: WantedEntry = "any"): GraphAttribute | null => {
  try {
    return resolveAttributeReference(name, element.attributes, undefined, wanted);
  } catch {
    return null;
  }
};

interface SameAttributes {
  nameOf: Map<string, string>;
  /** Which attributes one is said to be the same as, by their ids. */
  pairsOf: Map<string, string[]>;
}
const sameAttributes = new WeakMap<NonNullable<RelatedGraph["sameAs"]>, SameAttributes>();

/** What Same as says about attributes, worked out once for all elements. */
function attributesOfSameAs(sameAs: NonNullable<RelatedGraph["sameAs"]>): SameAttributes {
  let known = sameAttributes.get(sameAs);
  if (!known) {
    const pairsOf = new Map<string, string[]>();
    const add = (from: string, to: string) => {
      const others = pairsOf.get(from);
      if (others) others.push(to);
      else pairsOf.set(from, [to]);
    };
    for (const [a, b] of sameAs.flatMap((pair) => pair.same)) {
      add(a, b);
      add(b, a);
    }
    known = { nameOf: new Map(sameAs.flatMap((pair) => pair.attributes.flat().map(({ id, name }) => [id, name] as const))), pairsOf };
    sameAttributes.set(sameAs, known);
  }
  return known;
}

/**
 * An element as a rule for `target` sees it. One the rule reaches only
 * because its type is Same as the rule's (#382) is read by the rule's names:
 * an attribute said to be the same, or of the same name, stands for the one
 * the rule reads. What it has none for is `absent`: the rule cannot be
 * checked for it, where "is not set" would report every such element.
 */
export function asRuleSeesIt(element: GraphElement, target: string | undefined, condition: Expr | null, graph: RelatedGraph | null | undefined): GraphElement {
  const { sameAs, generalizations, typeNames } = graph ?? {};
  if (!condition || !target || !sameAs || isOfTargetType(element, target, generalizations, typeNames)) return element;
  const attributes = [...element.attributes];
  const has = (name: string) => !!attributeOf({ ...element, attributes }, name);
  const byId = (id: string) => `${ATTRIBUTE_ID_PREFIX}${id}`;
  const { nameOf, pairsOf } = attributesOfSameAs(sameAs);
  const stoodFor = new Set<string>();
  const standFor = (own: GraphAttribute, id: string) => {
    const name = nameOf.get(id) ?? own.name;
    attributes.push({ ...own, id, name: has(name) ? `${name} (${element.type})` : name });
  };
  // From what the element has itself on to what is said to be the same: Same as goes on from type to type.
  const reached = new Map<string, GraphAttribute>();
  for (const from of Array.from(pairsOf.keys())) {
    const own = attributeOf(element, byId(from)) ?? attributeOf(element, nameOf.get(from) ?? "");
    if (own) reached.set(from, own);
  }
  for (const [from, own] of reached) {
    for (const to of pairsOf.get(from)!) {
      if (attributeOf(element, byId(to)) || stoodFor.has(to)) continue;
      stoodFor.add(to);
      standFor(own, to);
      if (!reached.has(to)) reached.set(to, own);
    }
  }
  const reads = [
    ...formulaReferenceNames(condition),
    ...scopedReferences(condition).flatMap((reference) => (reference.within === null ? [reference.name] : [])),
  ];
  for (const reference of reads) {
    if (has(reference)) continue;
    const id = reference.trim().startsWith(ATTRIBUTE_ID_PREFIX) ? reference.trim().slice(ATTRIBUTE_ID_PREFIX.length) : null;
    const name = id === null ? reference.trim() : nameOf.get(id);
    const sameName = id !== null && name ? attributeOf(element, name) : null;
    if (sameName) standFor(sameName, id!);
    else attributes.push({ id: id ?? reference, name: name ?? "an attribute", type: "derived", absent: `${element.type} has no attribute said to be the same` });
  }
  return { ...element, attributes };
}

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
  if (reference.scope === "source" || reference.scope === "target") return null;
  const wanted = wantedEntry(reference);
  if (reference.scope === "link") {
    const attribute = related?.via ? attributeOf(related.via, reference.name, wanted) : null;
    return attribute ? { owner: related!.via!, attribute } : null;
  }
  if (!related || reference.scope === "own") {
    const attribute = attributeOf(element, reference.name, wanted);
    return attribute ? { owner: element, attribute } : null;
  }
  try {
    return resolveRelatedAttribute(reference.name, related, wanted);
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
export type RuleBlocker = { ownerId: string; ownerName: string; name: string; calculation: boolean; why: string; absent?: boolean };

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
  const add = (owner: GraphElement, id: string, blocker: Pick<RuleBlocker, "name" | "calculation" | "absent">, message = "") => {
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
      const itself: Expr = { kind: "reference", scope: "focus", name: `${ATTRIBUTE_ID_PREFIX}${attribute.id}` };
      add(owner, attribute.id, { name: attribute.name, calculation: false, ...(attribute.absent ? { absent: true } : {}) }, calculator.calculationProblem(owner, itself) ?? "");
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
        for (const candidate of unlessTooMuch(() => calculator.phraseElements(node, focus, element).undecided, [])) {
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
        for (const candidate of unlessTooMuch(() => calculator.phraseElements(node, element).matching, [])) {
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

export { closestName };

/** An attribute a rule reads that nothing it looks at has (#215), and the closest name there is. */
export type UnknownRuleAttribute = { name: string; related: boolean; suggestion: string | null };

const FIELD_NAMES = new Set(["name", "type", "description"]);
const attributeKey = (name: string) => name.trim().toLowerCase();

/** What looking for misspelt names in a model took so far, for all its rules together. */
const looking = new WeakMap<GraphElement[], Work>();
function lookingIn(elements: GraphElement[]): Work {
  const work = looking.get(elements) ?? new Work(LOOKING_FOR_NAMES);
  looking.set(elements, work);
  return work;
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
  for (const target of targets) for (const attribute of target.attributes) own.set(attributeKey(nameAsWritten(attribute)), nameAsWritten(attribute));
  let anywhere: Map<string, string> | null = null;
  const everywhere = () => {
    if (!anywhere) {
      anywhere = new Map(own);
      for (const element of graph.elements) for (const attribute of element.attributes) anywhere.set(attributeKey(nameAsWritten(attribute)), nameAsWritten(attribute));
      for (const relationship of graph.relationships) {
        for (const attribute of relationship.attributes ?? []) anywhere.set(attributeKey(nameAsWritten(attribute)), nameAsWritten(attribute));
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
    found.set(key, { name: reference.name.trim(), related, suggestion: closestName(reference.name, known.values(), lookingIn(graph.elements)) });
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
