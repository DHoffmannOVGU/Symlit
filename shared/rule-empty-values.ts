/**
 * What the rules say nothing about yet (#581): `[noise level] > 85` does not
 * hold for a machine whose noise level nobody has entered, as it does not for
 * a quiet one. The rules stay as they are, an empty value is no issue, but
 * Validate must not say that such an element follows them.
 */
import type { ModelRule } from "./contracts";
import { frameReferences, type CompareExpr, type Expr } from "./expression";
import { calculatorFor, conditionsOf, diagramGraph, nodeMatchesTarget, readRuleCondition, type RuleEdge, type RuleNode } from "./model-rules";
import type { ValidationIssue } from "./model-validation";
import { graphElementOf, nameAsWritten, SIZE_OPERATORS, type GraphAttribute, type GraphElement, type RelatedCalculator, type RelatedGraph, type Verdict } from "./related-formula";
import { asRuleSeesIt, ruleHolds } from "./rule-evaluation";

/** Whether a condition holds, undefined where that depends on values that are not entered yet: `empty`. */
type Answer = { holds: Verdict; empty: GraphAttribute[] };

/** One of `answers` decides when it is `decides`; otherwise one that is open leaves it open. */
function together(answers: Answer[], decides: boolean): Answer {
  if (answers.some(({ holds }) => holds === decides)) return { holds: decides, empty: [] };
  const open = answers.filter(({ holds }) => holds === undefined);
  return open.length > 0 ? { holds: undefined, empty: open.flatMap(({ empty }) => empty) } : { holds: !decides, empty: [] };
}

/** The empty entered values that keep a side of a comparison from having a value; none for `ifempty([x], 0)`. */
function emptyIn(side: Expr, element: GraphElement, calculator: RelatedCalculator): GraphAttribute[] {
  const empty = frameReferences(side).flatMap((reference) => {
    const found = calculator.named(reference, element, element);
    return found && calculator.isEmpty(found) ? [found.attribute] : [];
  });
  if (empty.length === 0 || side.kind === "reference") return empty;
  return calculator.hasResult(element, side) ? [] : empty;
}

/** A comparison by size with an empty value is open; `=` and `is set` have an answer for one. */
function comparison(node: CompareExpr, element: GraphElement, calculator: RelatedCalculator): Answer {
  const holds = calculator.verdict(element, node);
  if (holds !== false || !node.right || !SIZE_OPERATORS.has(node.operator)) return { holds, empty: [] };
  const empty = [node.left, node.right].flatMap((side) => emptyIn(side, element, calculator));
  return empty.length > 0 ? { holds: undefined, empty } : { holds, empty };
}

function answerOf(node: Expr, element: GraphElement, calculator: RelatedCalculator): Answer {
  const answer = (part: Expr) => answerOf(part, element, calculator);
  switch (node.kind) {
    case "and":
      return together([answer(node.left), answer(node.right)], false);
    case "or":
      return together([answer(node.left), answer(node.right)], true);
    case "not": {
      const { holds, empty } = answer(node.operand);
      return { holds: holds === undefined ? undefined : !holds, empty };
    }
    case "compare":
      return comparison(node, element, calculator);
    default:
      // A phrase over related elements too: where one of those has no value, that mostly means that it does not apply.
      return { holds: calculator.verdict(element, node), empty: [] };
  }
}

const LISTED = 5;
const listed = (names: string[]) => names.slice(0, LISTED).join(", ") + (names.length > LISTED ? ` and ${names.length - LISTED} more` : "");
const nameOf = (element: GraphElement) => element.name.trim() || "Unnamed element";

/**
 * One hint for each rule and attribute: which elements of the diagram have no
 * value there that the rule could look at. Not issues: a model that is being
 * filled in is not wrong.
 */
export function undecidedRuleHints(rules: ModelRule[], nodes: RuleNode[], edges: RuleEdge[], graph?: RelatedGraph | null): ValidationIssue[] {
  const calculator = calculatorFor(graph ?? diagramGraph(nodes, edges));
  return rules.filter((rule) => rule.enabled && !rule.check && rule.outcome).flatMap((rule) => {
    const condition = readRuleCondition(rule);
    if (condition instanceof Error || !condition) return [];
    /** By attribute: the elements without a value there. */
    const missing = new Map<string, { name: string; elements: Map<string, GraphElement> }>();
    for (const node of nodes) {
      if (!nodeMatchesTarget(node, rule.targetType, graph?.typeParents, graph?.typeNames)) continue;
      const element = asRuleSeesIt(calculator.element(node.id) ?? graphElementOf(node), rule.targetType, condition, graph);
      for (const each of conditionsOf(condition, element, calculator)) {
        if (!each.condition || ruleHolds(each.condition, element, calculator)) continue;
        const { holds, empty } = answerOf(each.condition, element, calculator);
        if (holds !== undefined) continue;
        for (const attribute of empty) {
          const name = nameAsWritten(attribute).trim();
          const entry = missing.get(name.toLowerCase()) ?? { name, elements: new Map() };
          entry.elements.set(element.id, element);
          missing.set(name.toLowerCase(), entry);
        }
      }
    }
    return Array.from(missing.values(), ({ name, elements }) => {
      const ids = Array.from(elements.keys());
      return {
        type: "node" as const,
        id: ids[0],
        message: `"${name}" of ${listed(Array.from(elements.values(), nameOf))} has no value yet, so the rule "${rule.name}" says nothing about ${ids.length === 1 ? "it" : "them"}.`,
        ...(ids.length > 1 ? { relatedNodeIds: ids } : {}),
      };
    });
  });
}
