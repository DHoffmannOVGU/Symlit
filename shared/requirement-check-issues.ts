/** What Validate says of the checks on requirements (shared/requirement-check.ts). */
import { isCheckKind } from "./attribute-kinds";
import { frameReferences } from "./expression";
import { groupedFormulaIssues, type FormulaHolder, type FormulaProblem, type ValidationIssue } from "./model-validation";
import { ENDS_OUTSIDE, nameAsWritten, type RelatedCalculator, type RelatedGraph } from "./related-formula";
import { evaluateCheck, givenRelationship, readCheck, relationshipText, type CheckedElement, type CheckResult } from "./requirement-check";
import { closestName, lookingIn } from "./closest-name";

const LISTED = 5;
const listed = (found: CheckedElement[], text: (one: CheckedElement) => string) =>
  found.slice(0, LISTED).map(text).join("; ") + (found.length > LISTED ? `; and ${found.length - LISTED} more` : "");
const nameOf = ({ element }: CheckedElement) => element.name.trim() || "an unnamed element";

/** The elements that break a check, each with its values: West ([spacing] = 565 m). */
export const failingText = (result: CheckResult) =>
  [
    ...(result.failing.length > 0 ? [listed(result.failing, (one) => (one.because.length > 0 ? `${nameOf(one)} (${one.because.join(", ")})` : nameOf(one)))] : []),
    ...(result.together.length > 0 ? [`all of them together (${result.together.join(", ")})`] : []),
  ].join("; and by ");

/** Why a check cannot be decided: what each element lacks. */
export const undecidedText = (result: CheckResult) =>
  [...result.togetherUndecided, ...(result.undecided.length > 0 ? [listed(result.undecided, (one) => one.because.join(", ") || nameOf(one))] : [])].join("; ");

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

/** What a check gives, in one or two sentences. */
export function describeCheck(result: CheckResult): { text: string; tone: "good" | "bad" | "open" } {
  const { state, elements, leftOut, follows } = result;
  const left = leftOut.length > 0 ? ` Left out, because the check reads nothing they have: ${leftOut.map(({ name }) => name).join(", ")}.` : "";
  const open = undecidedText(result);
  switch (state) {
    case "passed":
      return { text: `Passed by ${elements.length === 1 ? elements[0].name : plural(elements.length - leftOut.length, "element")}.${left}`, tone: "good" };
    case "failed":
      return { text: `Failed: broken by ${failingText(result)}.${open ? ` Not decided yet: ${open}.` : ""}${left}`, tone: "bad" };
    case "undecided":
      return { text: `Not decided yet: ${open}.${left}`, tone: "open" };
    case "unallocated":
      return { text: `Nothing satisfies it yet: no element is joined to it by ${relationshipText(follows)}.`, tone: "open" };
    case "units":
      return { text: `Not decided, because the units do not fit: ${result.problems.join("; ")}.`, tone: "bad" };
    case "mistake":
      return { text: result.problems.map((problem) => `${problem[0]?.toUpperCase()}${problem.slice(1).replace(/\.$/, "")}${problem.endsWith("?") ? "" : "."}`).join(" "), tone: "bad" };
  }
}

/**
 * What a model's requirements do not keep: one issue for each, naming the
 * requirement, its check with the limit, and the elements with their values.
 * A requirement nothing satisfies yet is not reported here: whether one may
 * be left like that is for the metamodel's rules. `relationNames`: the
 * relationships its metamodels define.
 */
export function requirementCheckIssues(
  graph: RelatedGraph,
  calculator: RelatedCalculator,
  elementIds: Iterable<string>,
  relationNames: Iterable<string | undefined> = [],
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  let known: string[] | null = null;
  for (const id of Array.from(new Set(elementIds))) {
    const requirement = calculator.element(id);
    for (const attribute of requirement?.attributes ?? []) {
      const check = attribute.formula?.trim();
      if (!requirement || !isCheckKind(attribute.type) || !check) continue;
      let result: CheckResult;
      try {
        result = evaluateCheck(calculator, requirement, attribute);
      } catch {
        continue; // In a loop of formulas: formulaLoopIssues reports it.
      }
      const name = requirement.name.trim() || "a requirement";
      const called = nameAsWritten(attribute).trim();
      const which = called.toLowerCase() === "check" ? "check" : `"${called}"`;
      const say = (message: string, related: CheckedElement[] = []) =>
        issues.push({
          type: "node",
          id,
          message,
          ...(related.length > 0 ? { relatedNodeIds: [id, ...related.map(({ element }) => element.id)] } : {}),
        });
      const open = undecidedText(result);
      switch (result.state) {
        case "failed":
          say(
            `"${name}" is not met: its ${which} ${check} is broken by ${failingText(result)}.${open ? ` Not decided yet: ${open}.` : ""}`,
            [...result.failing, ...result.undecided],
          );
          break;
        case "undecided":
          say(`Whether "${name}" is met cannot be decided yet: ${open}. Its ${which}: ${check}`, result.undecided);
          break;
        case "mistake":
          for (const problem of result.problems) say(`The ${which} of "${name}" cannot be used: ${problem.replace(/\.$/, "")}${/\?$/.test(problem) ? "" : "."} It reads: ${check}`);
          break;
        case "units":
          for (const problem of result.problems) say(`Units: the ${which} of "${name}" is not decided: ${problem}. It reads: ${check}`);
          break;
        case "unallocated": {
          const given = givenRelationship(attribute);
          if (!given) break;
          known ??= [...graph.relationships.map((relationship) => relationship.name), ...Array.from(relationNames, (relation) => relation ?? "")].filter((each) => each.trim());
          if (known.some((each) => each.trim().toLowerCase() === given.relationship.toLowerCase())) break;
          const close = closestName(given.relationship, known, lookingIn(calculator));
          say(`The ${which} of "${name}" cannot be used: it is read on the elements of ${relationshipText(given)}, but no relationship is named that.${close ? ` Did you mean "${close}"?` : ""}`);
          break;
        }
        default:
          break;
      }
    }
  }
  return issues;
}

/** Why a check cannot be used where it is only defined, on a type: it cannot be read, or reads an attribute of its own (`own [limit]`) that the type lacks. */
export function definedCheckError(check: string, own: Array<{ name?: unknown }>): string | null {
  try {
    const node = readCheck(check);
    for (const reference of node ? frameReferences(node) : []) {
      if (reference.scope === "source" || reference.scope === "target") return ENDS_OUTSIDE;
      const has = own.some(({ name }) => typeof name === "string" && name.trim().toLowerCase() === reference.name.trim().toLowerCase());
      if (reference.scope === "own" && !has) return `Unknown attribute "${reference.name.trim()}".`;
    }
    return null;
  } catch (error) {
    return (error as Error).message;
  }
}

/** The checks types define that can never be decided, as invalidFormulaIssues reports their formulas. */
export function invalidCheckIssues(types: Iterable<FormulaHolder>): ValidationIssue[] {
  const problems: FormulaProblem[] = [];
  for (const type of Array.from(types)) {
    for (const attribute of type.attributes ?? []) {
      const formula = attribute.formula?.trim();
      if (!isCheckKind(attribute.type) || !formula) continue;
      const problem = definedCheckError(formula, [...(type.attributes ?? []), ...(type.inherited ?? [])]);
      if (problem) problems.push({ attribute: attribute.name ?? "", formula, problem, elementId: type.id, elementName: type.name });
    }
  }
  return groupedFormulaIssues(problems, (group) => `The check "${group.attribute}" ${group.where} cannot be used: ${group.problem.replace(/\.$/, "")}. It reads: ${group.formula}`);
}
