/**
 * Validate's hints for formulas and rules that are written correctly but
 * cannot do what they say: a Choice compared with a value that is none of its
 * options (#421), a rule that compares kW with MW (#410), and an `ifempty`
 * whose default is never used (#415). Values and tags stay as they are.
 */
import type { ModelRule } from "./contracts";
import { callsOf, literalValue, readFormula, readOptionsOf, scopedComparisons, type Expr, type ReferenceExpr } from "./expression";
import { quoteText } from "./formula";
import { FormulaUnits } from "./formula-units";
import { groupedFormulaIssues, type FormulaProblem, type ValidationIssue } from "./model-validation";
import { isCalculatedAttribute, isOfTargetType, type GraphAttribute, type GraphElement, type RelatedCalculator, type RelatedGraph } from "./related-formula";
import { closestName, ruleConditionOf } from "./rule-evaluation";

const key = (text: string) => text.trim().toLowerCase();
const attributeKeys = (attribute: GraphAttribute) => [key(attribute.name), `attr:${attribute.id}`.toLowerCase()];

/** An attribute's options, or null when some attribute of that name can hold anything. */
type KnownOptions = Map<string, { name: string; options: string[] | null }>;

function optionsOf(holders: Iterable<GraphAttribute[] | undefined>): KnownOptions {
  const known: KnownOptions = new Map();
  for (const attributes of Array.from(holders)) {
    for (const attribute of attributes ?? []) {
      const given = (attribute as { options?: unknown }).options;
      const chosen = attribute.type === "list" || attribute.type === "multiselect";
      const own = chosen && Array.isArray(given) && given.length > 0 ? given.map(String) : null;
      for (const name of attributeKeys(attribute)) {
        const before = known.get(name);
        const options = own === null || before?.options === null ? null : Array.from(new Set([...(before?.options ?? []), ...own]));
        known.set(name, { name: attribute.name, options });
      }
    }
  }
  return known;
}

/** Comparisons with a value that the attribute they read cannot have, in words. */
function impossibleOptions(node: Expr, own: () => KnownOptions, anywhere: () => KnownOptions): string[] {
  return scopedComparisons(node).flatMap(({ node: comparison, related }) => {
    if (comparison.operator !== "equals" && comparison.operator !== "not-equals") return [];
    const sides = [comparison.left, comparison.right];
    const reference = sides.find((side): side is ReferenceExpr => side?.kind === "reference");
    const written = sides.map(literalValue).find((value) => value !== null)?.trim();
    if (!reference || !written) return [];
    const known = (related && reference.scope !== "own" ? anywhere() : own()).get(key(reference.name));
    if (!known?.options || known.options.some((option) => key(option) === key(written))) return [];
    const suggestion = closestName(written, known.options);
    const LISTED = 6;
    const hint = suggestion
      ? `did you mean ${quoteText(suggestion)}?`
      : `its options are ${known.options.slice(0, LISTED).join(", ")}${known.options.length > LISTED ? ", …" : ""}`;
    return [`it compares [${known.name}] with ${quoteText(written)}, which is not one of its options (${hint})`];
  });
}

/**
 * `ifempty(sum(… of …), start)` never gives the start: over no related
 * elements sum and count are 0, not empty. A default of 0 does no harm.
 */
function unusedDefault(node: Expr): string | null {
  for (const { args: [value, fallback] } of callsOf(node, "ifempty")) {
    if (value.kind !== "aggregate" || (value.fn !== "sum" && value.fn !== "count")) continue;
    if (fallback.kind === "number" && fallback.value === 0) continue;
    return `ifempty never uses its default here: over no related elements ${value.fn} gives 0, which is not empty. Ask for the count instead, as in if(count(of "…") = 0, default, ${value.fn}(…))`;
  }
  return null;
}

/** The same for a formula's text; null also while it cannot be read. */
export function unusedDefaultOf(formula: string): string | null {
  try {
    return unusedDefault(readFormula(formula, { related: true }));
  } catch {
    return null;
  }
}

/**
 * The hints for these elements' formulas, grouped as the other formula checks
 * are, and for the rules that look at them, one per rule and problem.
 */
export function comparisonAdviceIssues(
  graph: RelatedGraph,
  calculator: RelatedCalculator,
  elementIds: Iterable<string>,
  rules: ModelRule[],
): ValidationIssue[] {
  let known: KnownOptions | null = null;
  const anywhere = () =>
    (known ??= optionsOf([...graph.elements, ...graph.relationships].map((holder) => holder.attributes)));
  const elements = Array.from(new Set(elementIds)).flatMap((id) => calculator.element(id) ?? []);

  const inFormulas: FormulaProblem[] = [];
  for (const element of elements) {
    const own = () => optionsOf([element.attributes]);
    for (const attribute of element.attributes) {
      const formula = isCalculatedAttribute(attribute) && typeof attribute.formula === "string" ? attribute.formula.trim() : "";
      if (!formula) continue;
      let node: Expr;
      try {
        node = readFormula(formula, readOptionsOf(attribute.type));
      } catch {
        continue; // invalidFormulaIssues reports it.
      }
      const unused = unusedDefault(node);
      for (const problem of [...impossibleOptions(node, own, anywhere), ...(unused ? [unused] : [])]) {
        inFormulas.push({ attribute: attribute.name, formula, problem, elementId: element.id, elementName: element.name });
      }
    }
  }
  const issues = groupedFormulaIssues(
    inFormulas,
    (group) => `"${group.attribute}" ${group.where} may not be what is meant: ${group.problem}. Formula: ${group.formula}`,
  );

  const units = new FormulaUnits(calculator);
  for (const rule of rules) {
    if (!rule.enabled || rule.check || !rule.outcome) continue;
    let condition: Expr | null;
    try {
      condition = ruleConditionOf(rule);
    } catch {
      continue; // The rule's panel says why it cannot be read.
    }
    if (!condition) continue;
    const targets = elements.filter((element) => isOfTargetType(element, rule.targetType ?? "all", graph.typeParents, graph.typeNames));
    if (targets.length === 0) continue;
    for (const problem of impossibleOptions(condition, () => optionsOf(targets.map((target) => target.attributes)), anywhere)) {
      issues.push({ type: "node", id: targets[0].id, message: `Rule "${rule.name}" may not be what is meant: ${problem}.` });
    }
    const misfits = new Map<string, GraphElement[]>();
    for (const target of targets) {
      for (const problem of units.conditionProblems(target, condition)) misfits.set(problem, [...(misfits.get(problem) ?? []), target]);
    }
    for (const [problem, found] of Array.from(misfits)) {
      issues.push({
        type: "node",
        id: found[0].id,
        message: `Units: rule "${rule.name}" may be off for ${found.length === 1 ? found[0].name || "an element" : `${found.length} elements`}: ${problem}.`,
        ...(found.length > 1 ? { relatedNodeIds: found.map((target) => target.id) } : {}),
      });
    }
  }
  return issues;
}
