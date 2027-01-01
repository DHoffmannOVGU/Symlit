/**
 * Validate's hints for formulas and rules that are written correctly but
 * cannot do what they say: a Choice compared with a value that is none of its
 * options (#421), a rule that compares kW with MW (#410), an `ifempty`
 * whose default is never used (#415), and a rule that adds up a single value
 * (#566). Values and tags stay as they are.
 */
import type { ModelRule } from "./contracts";
import { callsOf, frameReferences, literalValue, pathExpressions, readFormula, readOptionsOf, scopedComparisons, type Expr, type ReferenceExpr } from "./expression";
import { quoteText } from "./formula";
import { FormulaUnits } from "./formula-units";
import { groupedFormulaIssues, type FormulaProblem, type ValidationIssue } from "./model-validation";
import { isCalculatedAttribute, isOfTargetType, nameAsWritten, type GraphAttribute, type GraphElement, type RelatedCalculator, type RelatedGraph } from "./related-formula";
import { Work } from "./calculation-work";
import { closestName, LOOKING_FOR_NAMES } from "./closest-name";
import { ruleConditionOf } from "./rule-evaluation";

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
function impossibleOptions(node: Expr, own: () => KnownOptions, anywhere: () => KnownOptions, work: Work): string[] {
  return scopedComparisons(node).flatMap(({ node: comparison, related }) => {
    if (comparison.operator !== "equals" && comparison.operator !== "not-equals") return [];
    const sides = [comparison.left, comparison.right];
    const reference = sides.find((side): side is ReferenceExpr => side?.kind === "reference");
    const written = sides.map(literalValue).find((value) => value !== null)?.trim();
    if (!reference || !written) return [];
    const known = (related && reference.scope !== "own" ? anywhere() : own()).get(key(reference.name));
    if (!known?.options || known.options.some((option) => key(option) === key(written))) return [];
    const suggestion = closestName(written, known.options, work);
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

/** What adds up or compares several values, and does nothing to one. */
const OVER_SEVERAL = ["sum", "avg", "min", "max"] as const;

/**
 * `sum([power]) > 2000` in a rule looks as if it added up the elements the
 * rule is for, but reads each one's own power (#566). So does
 * `sum([power] of all)`: `all` are the related elements, and gives nothing
 * where none is related (`inModel`: in a metamodel, relationships are between types).
 * Says so with the way there is, for the elements a rule looks at.
 */
export function ownTotalAdvice(condition: Expr, targets: GraphElement[], calculator: RelatedCalculator, inModel = true): string[] {
  const found = new Set<string>();
  const way = (fn: string, name: string) =>
    `To ${fn === "sum" ? "add up" : "take together"} several elements, relate them to one element and give that one the rule, with ${fn}([${name}] of "the relationship")`;
  // Inside `where` and `has`, [x] is another element's: what is read there is not looked at.
  const ownReferences = new Set(frameReferences(condition));
  for (const fn of OVER_SEVERAL) {
    for (const { args } of callsOf(condition, fn)) {
      const [value] = args;
      if (args.length !== 1 || value.kind !== "reference" || !ownReferences.has(value)) continue;
      const read = targets.flatMap((target) => calculator.named(value, target, target) ?? []);
      // A value for each entry of a list is several values.
      if (read.length === 0 || read.some(({ attribute }) => attribute.of)) continue;
      const name = nameAsWritten(read[0].attribute).trim();
      found.add(`${fn}([${name}]) is only the element's own ${name}. ${way(fn, name)}`);
    }
  }
  if (!inModel || targets.length === 0) return Array.from(found);
  for (const { node, nested } of pathExpressions(condition)) {
    if (nested || node.kind !== "aggregate" || !(OVER_SEVERAL as readonly string[]).includes(node.fn) || node.value?.kind !== "reference") continue;
    const { selector } = node.path[0];
    if (selector.relationship || targets.some((target) => calculator.related(target.id, selector).length > 0)) continue;
    const known = calculator.named(node.value, targets[0], targets[0]);
    const name = known ? nameAsWritten(known.attribute).trim() : node.value.name.trim();
    found.add(`"of all" means all related elements, and nothing is related to the elements it looks at. ${way(node.fn, name)}`);
  }
  return Array.from(found);
}

/** What a rule compares in units that do not fit, each problem once. */
export const unitMisfits = (condition: Expr, targets: GraphElement[], units: FormulaUnits): string[] =>
  Array.from(new Set(targets.flatMap((target) => units.conditionProblems(target, condition))));

/** What a number without a unit in a rule is compared with, where that is in several units, and the way there is (#641). */
export const mixedUnitAdvice = (condition: Expr, targets: GraphElement[], units: FormulaUnits): string[] =>
  units
    .mixedUnitProblems(targets, condition)
    .map((problem) => `${problem}. Write the number with its unit, as in [mass] > 5 kg, and each value is converted`);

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

  const work = new Work(LOOKING_FOR_NAMES);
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
      for (const problem of [...impossibleOptions(node, own, anywhere, work), ...(unused ? [unused] : [])]) {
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
    for (const problem of impossibleOptions(condition, () => optionsOf(targets.map((target) => target.attributes)), anywhere, work)) {
      issues.push({ type: "node", id: targets[0].id, message: `Rule "${rule.name}" may not be what is meant: ${problem}.` });
    }
    for (const problem of ownTotalAdvice(condition, targets, calculator)) {
      issues.push({ type: "node", id: targets[0].id, message: `Rule "${rule.name}" may not be what is meant: ${problem}.` });
    }
    if (units.usedUp) continue;
    // Those of the other diagrams too: the rule's number is the same for them.
    const shown = new Set(targets.map((target) => target.id));
    const everywhere = [...targets, ...graph.elements.filter((element) => !shown.has(element.id) && isOfTargetType(element, rule.targetType ?? "all", graph.typeParents, graph.typeNames))];
    for (const problem of mixedUnitAdvice(condition, everywhere, units)) {
      issues.push({ type: "node", id: targets[0].id, message: `Units: rule "${rule.name}" may be off: ${problem}.` });
    }
    const misfits = new Map<string, GraphElement[]>();
    for (const target of targets) {
      for (const problem of units.conditionProblems(target, condition)) {
        const found = misfits.get(problem);
        if (found) found.push(target);
        else misfits.set(problem, [target]);
      }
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
