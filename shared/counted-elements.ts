import { pathExpressions, pathsReadingInstances, printExpression, readFormula, readOptionsOf, scopedReferences, type AggregateExpr, type Expr } from "./expression";
import { groupedFormulaIssues, type FormulaProblem, type ValidationIssue } from "./model-validation";
import {
  isCalculatedAttribute,
  nameAsWritten,
  resolveAttributeReference,
  type GraphAttribute,
  type GraphElement,
  type RelatedCalculator,
  type RelatedElement,
  type RelatedGraph,
  uncountedText,
} from "./related-formula";
import { leadsToPart, quantityLabel, relationshipQuantity } from "./relationships";

/** The numbers a value is made from: the named attributes of a related element and of the relationship to it, and what those are calculated from. */
function numbersRead(calculator: RelatedCalculator, related: RelatedElement, names: string[]): Set<number> {
  const numbers = new Set<number>();
  const seen = new Set<string>();
  const read = (element: GraphElement, name: string) => {
    let attribute: GraphAttribute;
    try {
      attribute = resolveAttributeReference(name, element.attributes, undefined, "any");
    } catch {
      return false; // An attribute it does not have.
    }
    const key = `${element.id}\u0000${attribute.id}`;
    if (seen.has(key)) return true;
    seen.add(key);
    const value = String(calculator.currentValue(element, attribute) ?? "").trim();
    if (value !== "" && Number.isFinite(Number(value))) numbers.add(Number(value));
    if (isCalculatedAttribute(attribute) && attribute.formula) {
      try {
        for (const reference of scopedReferences(readFormula(attribute.formula, { ...readOptionsOf(attribute.type), related: true }))) {
          if (reference.within === null) read(element, reference.name);
        }
      } catch {
        // invalidFormulaIssues reports it.
      }
    }
    return true;
  };
  for (const name of names) if (!read(related, name) && related.via) read(related.via, name);
  return numbers;
}

/** How many an element stands for; null when that cannot be told. */
function instancesOrNull(calculator: RelatedCalculator, id: string): number | null {
  try {
    return calculator.instancesOf(id);
  } catch {
    return null;
  }
}

/** The aggregate with each value times how many its element stands for; `shared`: per one of the formula's own element, which stands for many too. */
const timesInstances = (aggregate: AggregateExpr, shared: boolean) =>
  printExpression({ ...aggregate, value: { kind: "binary", operator: "*", left: aggregate.value!, right: { kind: "instances", scope: "focus" } } }) +
  (shared ? " / own instances" : "");

/**
 * Aggregates that add up elements standing for many as if they were one
 * (#316): "Booster rack ×116" on the relationship to its whole, and a cooling
 * loop's `sum([power] of "cools")` over another relationship, which says
 * nothing about how many. The total is then too small by that factor.
 *
 * A quantity both ends share says nothing (a pump and the board it cools in
 * the same rack ×116). What already takes the number into account is left
 * alone: a relationship with a quantity of its own, a formula that reads one
 * or multiplies by `instances`, or a value calculated with that very number ([installed] * [rate per unit]).
 *
 * `along "consists of"` reaches the parts of the parts, but not how many of
 * each there are, so there the parts themselves are looked at too (#147).
 *
 * Where a sum does count them, a quantity that `instances` leaves out is
 * named, as the line shows it all the same (#656).
 */
export function uncountedElementIssues(
  graph: RelatedGraph,
  calculator: RelatedCalculator,
  elementIds: Iterable<string>,
): ValidationIssue[] {
  const wholes = new Map<string, Array<{ whole: string; key: string; quantity: number }>>();
  let counted = false;
  for (const relationship of graph.relationships) {
    if (!leadsToPart(relationship)) continue;
    const quantity = relationshipQuantity(relationship) ?? 1;
    if (quantity > 1) counted = true;
    const above = wholes.get(relationship.target) ?? [];
    const key = relationship.key ?? relationship.id ?? `${relationship.source}\u0000${relationship.target}`;
    if (!above.some((entry) => entry.key === key)) above.push({ whole: relationship.source, key, quantity });
    wholes.set(relationship.target, above);
  }

  // The quantities on the way up from an element, one per relationship.
  const factors = new Map<string, Map<string, number>>();
  const factorsOf = (id: string): Map<string, number> => {
    const known = factors.get(id);
    if (known) return known;
    const found = new Map<string, number>();
    factors.set(id, found);
    const seen = new Set([id]);
    const queue = [id];
    for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
      for (const { whole, key, quantity } of wholes.get(next) ?? []) {
        if (quantity > 1) found.set(key, quantity);
        if (!seen.has(whole)) {
          seen.add(whole);
          queue.push(whole);
        }
      }
    }
    return found;
  };

  const problems: FormulaProblem[] = [];
  for (const id of Array.from(new Set(elementIds))) {
    const element = calculator.element(id);
    for (const attribute of element?.attributes ?? []) {
      if (!readOptionsOf(attribute.type).related || typeof attribute.formula !== "string" || !attribute.formula.trim()) continue;
      const formula = attribute.formula.trim();
      let node: Expr;
      try {
        node = readFormula(formula, { related: true });
      } catch {
        continue; // invalidFormulaIssues reports it.
      }
      const references = scopedReferences(node);
      const countsInstances = pathsReadingInstances(node);
      const readsQuantity = (aggregate: AggregateExpr) =>
        references.some((reference) => reference.within === aggregate && /quantity|count/i.test(reference.name));
      for (const { node: aggregate, nested } of pathExpressions(node)) {
        if (!nested && aggregate.kind === "aggregate" && countsInstances.has(aggregate)) {
          const leftOut = calculator
            .related(id, aggregate.path[0].selector)
            .map((related) => calculator.uncountedQuantity(related.id, id))
            .find(Boolean);
          if (leftOut) {
            problems.push({ attribute: nameAsWritten(attribute), formula, problem: uncountedText(leftOut), elementId: id, elementName: element!.name });
          }
          continue;
        }
        if (!counted) continue;
        if (nested || aggregate.kind !== "aggregate" || aggregate.fn !== "sum" || readsQuantity(aggregate)) continue;
        const own = factorsOf(id);
        const { selector } = aggregate.path[0];
        for (const related of calculator.related(id, selector)) {
          if (relationshipQuantity(related.via) !== undefined) continue;
          // Reached as a part or as the whole: the quantity on that relationship is the formula's to read.
          if (!selector.along && (wholes.get(related.id) ?? []).some((entry) => entry.whole === id)) continue;
          if ((wholes.get(id) ?? []).some((entry) => entry.whole === related.id)) continue;
          const many = Array.from(factorsOf(related.id)).filter(([key]) => !own.has(key));
          if (many.length === 0) continue;
          const product = many.reduce((total, [, quantity]) => total * quantity, 1);
          const numbers = numbersRead(calculator, related, references.filter((reference) => reference.within === aggregate).map((reference) => reference.name));
          const instances = instancesOrNull(calculator, related.id);
          // What both ends share is not the factor: only without that is it how many there are.
          const stands = own.size === 0 && instances !== null ? instances : product;
          if (numbers.has(product) || numbers.has(stands) || many.some(([, quantity]) => numbers.has(quantity))) continue;
          problems.push({
            attribute: nameAsWritten(attribute),
            formula,
            problem: `${related.name || "an element"} stands for ${quantityLabel(stands)} in its whole, and is added up once. ${
              selector.along
                ? '"along" takes each element once and cannot read quantities; to count them, let each level add up the one below: [mass] + sum([quantity] * [total mass] of "consists of")'
                : instances === null
                  ? "If it means all of them, give the relationship a quantity and multiply by it"
                  : `If it means all of them, multiply by how many there are: ${timesInstances(aggregate, own.size > 0)}`
            }`,
            elementId: id,
            elementName: element!.name,
          });
          break; // One example per formula is enough.
        }
      }
    }
  }
  return groupedFormulaIssues(problems, (group) => `"${group.attribute}" ${group.where} may be too small: ${group.problem}. Formula: ${group.formula}`);
}
