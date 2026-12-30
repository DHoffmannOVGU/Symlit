/**
 * A relationship that a rule or a formula names and that nothing here has
 * (#179, #622): `sum([power] of "consists of") > 2000` never holds where the
 * lines have no label, and without a word it passes for a rule that is
 * followed.
 */
import { Work } from "./calculation-work";
import { closestName, LOOKING_FOR_NAMES } from "./closest-name";
import type { ModelRule } from "./contracts";
import { namedSelectors, type Expr } from "./expression";
import type { ValidationIssue } from "./model-validation";
import { isOfTargetType, type RelatedGraph } from "./related-formula";
import { ruleConditionOf } from "./rule-evaluation";

const lower = (name: string | undefined) => (name ?? "").trim().toLowerCase();

/** Tells what is wrong with a relationship a formula names, or null; `relationNames`: those the metamodels define. */
export function relationshipNameCheck(graph: Pick<RelatedGraph, "relationships">, relationNames: Iterable<string | undefined> = []) {
  const names = [...Array.from(relationNames), ...graph.relationships.map(({ name }) => name)].filter((name): name is string => !!name?.trim());
  const known = new Set(names.map(lower));
  const unlabelled = graph.relationships.filter(({ name }) => !name.trim()).length;
  // Many formulas name the same relationship, and all that ask share one limit.
  const work = new Work(LOOKING_FOR_NAMES);
  const suggestions = new Map<string, string | null>();
  const suggestionFor = (name: string) => {
    const suggestion = suggestions.has(name) ? suggestions.get(name)! : closestName(name, names, work);
    suggestions.set(name, suggestion);
    return suggestion;
  };
  return ({ relationship, direction }: { relationship: string | null; direction?: string }): string | null => {
    const name = relationship?.trim() ?? "";
    if (!name || name.startsWith("rel:") || known.has(lower(name))) return null;
    const suggestion = suggestionFor(name);
    const all = `of all ${direction === "incoming" ? "incoming" : "outgoing"}`;
    const why = suggestion
      ? `did you mean "${suggestion}"?`
      : graph.relationships.length === 0
        ? "there are no relationships here yet"
        : unlabelled === graph.relationships.length
          ? `the relationships here have no label: ${all} takes them all`
          : unlabelled > 0
            ? `${unlabelled} of the ${graph.relationships.length} relationships here have no label: ${all} takes them too`
            : "";
    return `no relationship is named "${name}"${why ? ` (${why})` : ""}`;
  };
}

/** The same for each relationship an expression names, once each. */
export function unknownRelationshipsIn(node: Expr, check: ReturnType<typeof relationshipNameCheck>): string[] {
  return Array.from(new Set(namedSelectors(node).flatMap((selector) => check(selector) ?? [])));
}

/** One issue per rule that names such a relationship, on the first of these elements the rule looks at. */
export function ruleRelationshipIssues(
  rules: ModelRule[],
  graph: RelatedGraph,
  elementIds: Iterable<string>,
  relationNames: Iterable<string | undefined> = [],
): ValidationIssue[] {
  const check = relationshipNameCheck(graph, relationNames);
  const shown = new Set(elementIds);
  return rules.flatMap((rule): ValidationIssue[] => {
    if (!rule.enabled || rule.check || !rule.outcome) return [];
    let condition: Expr | null;
    try {
      condition = ruleConditionOf(rule);
    } catch {
      return []; // The rule's panel says why it cannot be read.
    }
    const problems = condition ? unknownRelationshipsIn(condition, check) : [];
    if (problems.length === 0) return [];
    const first = graph.elements.find((element) => shown.has(element.id) && isOfTargetType(element, rule.targetType ?? "all", graph.typeParents, graph.typeNames));
    if (!first) return [];
    return [{ type: "node", id: first.id, message: `Rule "${rule.name}" finds nothing where it looks: ${problems.join("; ")}. Check the name in the rule.` }];
  });
}
