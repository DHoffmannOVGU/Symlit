/**
 * Validate's hint for an aggregate that looks for one element by its name and
 * can never find it (#596): `sum([gives] of "does" where name = own [doing])`
 * gives 0 without a word when "Work and liesure" is misspelt in a Lookup
 * table, or when the element got another name. Only names that no element of
 * the whole model has are told: a filter that finds nothing among the related
 * elements can be meant to.
 */
import { Work } from "./calculation-work";
import { literalValue, pathExpressions, readFormula, readOptionsOf, type CompareExpr, type Expr, type ReferenceExpr } from "./expression";
import { closestName, LOOKING_FOR_NAMES } from "./closest-name";
import { quoteText } from "./formula";
import { groupedFormulaIssues, type FormulaProblem, type ValidationIssue } from "./model-validation";
import { isCalculatedAttribute, nameAsWritten, type GraphElement, type RelatedCalculator, type RelatedGraph } from "./related-formula";

const key = (text: string) => text.trim().toLowerCase();

/** The comparisons a `where` asks for: joined by and/or, not what it leaves out with not. */
function wantedComparisons(node: Expr): CompareExpr[] {
  if (node.kind === "and" || node.kind === "or") return [...wantedComparisons(node.left), ...wantedComparisons(node.right)];
  return node.kind === "compare" ? [node] : [];
}

/** What a formula's aggregates look for by name: a text as written, or an attribute of the formula's own element. */
function namesLookedFor(formula: Expr): Array<string | ReferenceExpr> {
  return pathExpressions(formula).flatMap(({ node, nested }) => {
    // The own element of an aggregate inside another is still the formula's; what it is related to is not known here.
    if (nested || node.kind !== "aggregate") return [];
    return node.path.flatMap(({ where }) =>
      (where ? wantedComparisons(where) : []).flatMap(({ operator, left, right }): Array<string | ReferenceExpr> => {
        if (operator !== "equals" || !right) return [];
        const isName = (side: Expr) => side.kind === "field" && side.scope === "focus" && side.field === "name";
        const other = isName(left) ? right : isName(right) ? left : null;
        if (!other) return [];
        if (other.kind === "reference") return other.scope === "own" ? [other] : [];
        const text = literalValue(other);
        return text === null ? [] : [text];
      }),
    );
  });
}

/** A name that an attribute gives and no element has, with the moment it first does ("at 3 h") over a time span. */
type Missing = { name: string; moment: string };

/** For the elements of a model, not for a metamodel's types: those do not have the names of their elements. */
export function unmatchedNameIssues(graph: RelatedGraph, calculator: RelatedCalculator, elementIds: Iterable<string>): ValidationIssue[] {
  const names = new Set(graph.elements.map((element) => key(element.name ?? "")));
  const isMissing = (name: string) => name.trim() !== "" && !names.has(key(name));

  type Read = { element: GraphElement; reference: ReferenceExpr };
  type Look = { element: GraphElement; attribute: string; formula: string; text?: string; read?: Read };
  const looks: Look[] = [];
  // Many formulas of an element look for the same name ("takes", "gives", for each gas): it is read once.
  const reads = new Map<string, Read>();
  for (const id of Array.from(new Set(elementIds))) {
    const element = calculator.element(id);
    for (const attribute of element?.attributes ?? []) {
      const formula = isCalculatedAttribute(attribute) && typeof attribute.formula === "string" ? attribute.formula.trim() : "";
      if (!element || !formula) continue;
      let node: Expr;
      try {
        node = readFormula(formula, readOptionsOf(attribute.type));
      } catch {
        continue; // invalidFormulaIssues reports it.
      }
      for (const wanted of namesLookedFor(node)) {
        const look = { element, attribute: nameAsWritten(attribute), formula };
        if (typeof wanted === "string") {
          looks.push({ ...look, text: wanted });
          continue;
        }
        const place = `${id}\u0000${key(wanted.name)}\u0000${key(wanted.picked?.entry ?? "")}`;
        const read = reads.get(place) ?? { element, reference: wanted };
        reads.set(place, read);
        looks.push({ ...look, read });
      }
    }
  }
  if (looks.length === 0) return [];

  const nameOf = ({ element, reference }: Read): string => {
    try {
      // As the comparison reads it: a value entered in a Text attribute, or what a formula gives.
      const attribute = calculator.named(reference, element, element)?.attribute;
      return attribute ? String(calculator.currentValue(element, attribute) ?? "") : "";
    } catch {
      return ""; // Empty, or reported by the check for what is wrong with it.
    }
  };
  const missing = new Map<Read, Missing>();
  const moving = calculator.overMoments(Array.from(reads.values()), nameOf, (read, moment) => {
    const name = nameOf(read);
    if (!isMissing(name)) return false;
    missing.set(read, { name, moment: ` ${moment.charAt(0).toLowerCase()}${moment.slice(1)}` });
    return true;
  });
  for (const read of Array.from(reads.values())) {
    if (moving.has(read)) continue;
    const name = nameOf(read);
    if (isMissing(name)) missing.set(read, { name, moment: "" });
  }

  const known = graph.elements.map((each) => each.name ?? "").filter(Boolean);
  const work = new Work(LOOKING_FOR_NAMES);
  // Many formulas look for the same name.
  const suggestions = new Map<string, string | null>();
  const suggestionFor = (name: string): string | null => {
    const suggestion = suggestions.has(name) ? suggestions.get(name)! : closestName(name, known, work);
    suggestions.set(name, suggestion);
    return suggestion;
  };
  const problems = looks.flatMap(({ element, attribute, formula, text, read }): FormulaProblem[] => {
    const found = read ? missing.get(read) : text !== undefined && isMissing(text) ? { name: text, moment: "" } : undefined;
    if (!found) return [];
    const suggestion = suggestionFor(found.name);
    const from = read ? nameWritten(calculator, read) : "";
    const problem = `it looks for an element named ${quoteText(found.name)}${from}${found.moment}, but no element of the model has that name${suggestion ? ` (did you mean ${quoteText(suggestion)}?)` : ""}`;
    return [{ attribute, formula, problem, elementId: element.id, elementName: element.name }];
  });
  return groupedFormulaIssues(problems, (group) => `"${group.attribute}" ${group.where} finds nothing: ${group.problem}. Formula: ${group.formula}`);
}

/** Where the name comes from, by the attribute's name also when the formula holds its id. */
function nameWritten(calculator: RelatedCalculator, { element, reference }: { element: GraphElement; reference: ReferenceExpr }): string {
  const attribute = calculator.named(reference, element, element)?.attribute;
  return ` (its [${(attribute?.name ?? reference.name).trim()}])`;
}
