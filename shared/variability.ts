/*
 * Variability in patterns: a feature model says which options a pattern has,
 * presence conditions on its elements and relationships say which options
 * they belong to, and a configuration (the options chosen on insert) decides
 * what is copied. Rules V1 to V6 are in docs/decisions/patterns.md.
 *
 * Presence conditions are boolean expressions over feature names:
 *   Welding and not Manual
 *   (Screwing or Welding) and "Quality check"
 * Names with spaces or keywords are written in quotes. Without a condition an
 * element is always present.
 */

export type PresenceExpression =
  | { kind: "feature"; name: string }
  | { kind: "not"; operand: PresenceExpression }
  | { kind: "and" | "or"; operands: PresenceExpression[] }
  | { kind: "constant"; value: boolean };

export class PresenceSyntaxError extends Error {}

type Token = { kind: "name" | "and" | "or" | "not" | "(" | ")"; text: string; at: number };

const KEYWORDS: Record<string, Token["kind"]> = { and: "and", or: "or", not: "not", "&&": "and", "||": "or", "!": "not" };

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < input.length) {
    const char = input[i];
    if (/\s/.test(char)) {
      i++;
    } else if (char === "(" || char === ")") {
      tokens.push({ kind: char, text: char, at: i });
      i++;
    } else if (char === '"' || char === "'") {
      const end = input.indexOf(char, i + 1);
      if (end < 0) throw new PresenceSyntaxError(`A quote opened at ${i + 1} is not closed`);
      const name = input.slice(i + 1, end).trim();
      if (!name) throw new PresenceSyntaxError("Empty name in quotes");
      tokens.push({ kind: "name", text: name, at: i });
      i = end + 1;
    } else if (input.startsWith("&&", i) || input.startsWith("||", i)) {
      tokens.push({ kind: KEYWORDS[input.slice(i, i + 2)], text: input.slice(i, i + 2), at: i });
      i += 2;
    } else if (char === "!") {
      tokens.push({ kind: "not", text: "!", at: i });
      i++;
    } else {
      let end = i;
      while (end < input.length && /[\p{L}\p{N}_\-.]/u.test(input[end])) end++;
      if (end === i) throw new PresenceSyntaxError(`Unexpected "${char}"`);
      const word = input.slice(i, end);
      const keyword = KEYWORDS[word.toLowerCase()];
      tokens.push({ kind: keyword ?? "name", text: word, at: i });
      i = end;
    }
  }
  return tokens;
}

/** Parses a presence condition; an empty one is always true. */
export function parsePresence(input: string | null | undefined): PresenceExpression {
  const text = (input ?? "").trim();
  if (!text) return { kind: "constant", value: true };
  const tokens = tokenize(text);
  let position = 0;
  const peek = () => tokens[position];
  const take = (kind: Token["kind"]) => {
    const token = tokens[position];
    if (!token || token.kind !== kind) {
      throw new PresenceSyntaxError(token ? `Expected ${kind === "name" ? "an option name" : `"${kind}"`} before "${token.text}"` : "The condition ends too early");
    }
    position++;
    return token;
  };
  const primary = (): PresenceExpression => {
    const token = peek();
    if (!token) throw new PresenceSyntaxError("The condition ends too early");
    if (token.kind === "not") {
      position++;
      return { kind: "not", operand: primary() };
    }
    if (token.kind === "(") {
      position++;
      const inner = disjunction();
      take(")");
      return inner;
    }
    return { kind: "feature", name: take("name").text };
  };
  const conjunction = (): PresenceExpression => {
    const operands = [primary()];
    while (peek()?.kind === "and") {
      position++;
      operands.push(primary());
    }
    return operands.length === 1 ? operands[0] : { kind: "and", operands };
  };
  const disjunction = (): PresenceExpression => {
    const operands = [conjunction()];
    while (peek()?.kind === "or") {
      position++;
      operands.push(conjunction());
    }
    return operands.length === 1 ? operands[0] : { kind: "or", operands };
  };
  const result = disjunction();
  if (position < tokens.length) throw new PresenceSyntaxError(`Unexpected "${tokens[position].text}"`);
  return result;
}

const key = (name: string) => name.trim().toLowerCase();

/** Whether an expression holds for the chosen features (names compared without case). */
export function evaluatePresence(expression: PresenceExpression, chosen: ReadonlySet<string>): boolean {
  switch (expression.kind) {
    case "constant":
      return expression.value;
    case "feature":
      return chosen.has(key(expression.name));
    case "not":
      return !evaluatePresence(expression.operand, chosen);
    case "and":
      return expression.operands.every((operand) => evaluatePresence(operand, chosen));
    case "or":
      return expression.operands.some((operand) => evaluatePresence(operand, chosen));
  }
}

/** The feature names an expression uses. */
export function presenceFeatures(expression: PresenceExpression): string[] {
  switch (expression.kind) {
    case "constant":
      return [];
    case "feature":
      return [expression.name];
    case "not":
      return presenceFeatures(expression.operand);
    default:
      return expression.operands.flatMap(presenceFeatures);
  }
}

/** The condition an element or relationship carries (`data.presence`), or null. */
export function presenceOf(data: unknown): string | null {
  const value = (data as { presence?: unknown } | null | undefined)?.presence;
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/*
 * Feature models. A feature hangs below its parent as mandatory or optional;
 * the children of a group feature are alternatives (exactly one) or an or
 * group (at least one). Cross-tree constraints: requires, excludes.
 */
export type FeatureLink = "mandatory" | "optional" | "alternative" | "or";

export interface Feature {
  name: string;
  /** The feature it refines; null below the pattern itself. */
  parent: string | null;
  /** How the feature hangs below its parent. */
  link: FeatureLink;
}

export interface FeatureConstraint {
  kind: "requires" | "excludes";
  from: string;
  to: string;
}

export interface FeatureModel {
  features: Feature[];
  constraints: FeatureConstraint[];
}

const parentKey = (feature: Feature) => (feature.parent === null ? "" : key(feature.parent));

/** Why a configuration is not allowed; empty when it is. */
export function configurationProblems(model: FeatureModel, chosenNames: Iterable<string>): string[] {
  const chosen = new Set([...chosenNames].map(key));
  const problems: string[] = [];
  const byName = new Map(model.features.map((feature) => [key(feature.name), feature]));
  for (const name of chosen) {
    if (!byName.has(name)) problems.push(`"${name}" is not an option of this pattern`);
  }
  // "" stands for the pattern itself, which is always there.
  const isChosen = (name: string) => name === "" || chosen.has(name);
  for (const feature of model.features) {
    const own = chosen.has(key(feature.name));
    const parentChosen = isChosen(parentKey(feature));
    if (own && !parentChosen) problems.push(`"${feature.name}" needs "${feature.parent}"`);
    if (parentChosen && feature.link === "mandatory" && !own) problems.push(`"${feature.name}" is required`);
  }
  const groups = new Map<string, Feature[]>();
  for (const feature of model.features) {
    groups.set(parentKey(feature), [...(groups.get(parentKey(feature)) ?? []), feature]);
  }
  for (const [parent, children] of groups) {
    if (!isChosen(parent)) continue;
    const alternatives = children.filter((feature) => feature.link === "alternative");
    const ors = children.filter((feature) => feature.link === "or");
    const count = (list: Feature[]) => list.filter((feature) => chosen.has(key(feature.name))).length;
    if (alternatives.length > 0 && count(alternatives) !== 1) {
      problems.push(`Choose exactly one of ${alternatives.map((feature) => `"${feature.name}"`).join(", ")}`);
    }
    if (ors.length > 0 && count(ors) === 0) {
      problems.push(`Choose at least one of ${ors.map((feature) => `"${feature.name}"`).join(", ")}`);
    }
  }
  for (const constraint of model.constraints) {
    const from = chosen.has(key(constraint.from));
    const to = chosen.has(key(constraint.to));
    if (constraint.kind === "requires" && from && !to) problems.push(`"${constraint.from}" requires "${constraint.to}"`);
    if (constraint.kind === "excludes" && from && to) problems.push(`"${constraint.from}" excludes "${constraint.to}"`);
  }
  return problems;
}

/** The configuration to start from: mandatory features, and the first of each alternative or or group. */
export function defaultConfiguration(model: FeatureModel): string[] {
  const chosen: string[] = [];
  const visit = (parent: string) => {
    let alternativeTaken = false;
    let orTaken = false;
    for (const feature of model.features.filter((candidate) => parentKey(candidate) === parent)) {
      const take =
        feature.link === "mandatory" ||
        (feature.link === "alternative" && !alternativeTaken) ||
        (feature.link === "or" && !orTaken);
      if (!take) continue;
      if (feature.link === "alternative") alternativeTaken = true;
      if (feature.link === "or") orTaken = true;
      chosen.push(feature.name);
      visit(key(feature.name));
    }
  };
  visit("");
  return chosen;
}

/**
 * A pattern as one configuration of it: elements and relationships whose
 * condition does not hold are left out, and so are relationships to left-out
 * elements and elements nested in them. Throws PresenceSyntaxError for a
 * broken condition, naming the element.
 */
export function configurePattern<
  N extends { id: string; parentId?: string | null; data?: unknown },
  E extends { source: string; target: string; data?: unknown },
>(flow: { nodes: N[]; edges: E[] }, chosenNames: Iterable<string>): { nodes: N[]; edges: E[] } {
  const chosen = new Set([...chosenNames].map(key));
  const holdsFor = (data: unknown) => {
    const condition = presenceOf(data);
    if (!condition) return true;
    try {
      return evaluatePresence(parsePresence(condition), chosen);
    } catch (error) {
      const label = (data as { label?: unknown } | null)?.label;
      throw new PresenceSyntaxError(
        `Condition of ${typeof label === "string" && label ? `"${label}"` : "an element"}: ${(error as Error).message}`,
      );
    }
  };
  const byId = new Map(flow.nodes.map((node) => [node.id, node]));
  const present = (node: N, depth = 0): boolean => {
    if (!holdsFor(node.data)) return false;
    const parent = node.parentId ? byId.get(node.parentId) : undefined;
    return !parent || depth > 50 || present(parent, depth + 1);
  };
  const nodes = flow.nodes.filter((node) => present(node));
  const kept = new Set(nodes.map((node) => node.id));
  const edges = flow.edges.filter((edge) => kept.has(edge.source) && kept.has(edge.target) && holdsFor(edge.data));
  return { nodes, edges };
}

/*
 * A pattern's feature model is drawn in the pattern diagram itself: elements
 * marked as options (`data.feature = { link }`) are its features, a
 * relationship from one option to another makes the second refine the first,
 * and relationships named "requires" or "excludes" are constraints. Options
 * and the relationships between them are never copied (V1).
 */
export const FEATURE_LINKS: FeatureLink[] = ["mandatory", "optional", "alternative", "or"];

/** How an element hangs in the pattern's feature model, or null when it is not an option. */
export function featureOf(data: unknown): { link: FeatureLink } | null {
  const feature = (data as { feature?: unknown } | null | undefined)?.feature;
  if (!feature || typeof feature !== "object") return null;
  const link = (feature as { link?: unknown }).link;
  return { link: FEATURE_LINKS.includes(link as FeatureLink) ? (link as FeatureLink) : "optional" };
}

const labelText = (data: unknown) => {
  const label = (data as { label?: unknown } | null | undefined)?.label;
  return typeof label === "string" ? label.trim() : "";
};

/** The feature model drawn in a pattern; null when the pattern has no options. */
export function featureModelOf(flow: {
  nodes: { id: string; data?: unknown }[];
  edges: { source: string; target: string; data?: unknown }[];
}): FeatureModel | null {
  const options = new Map(
    flow.nodes.flatMap((node) => {
      const feature = featureOf(node.data);
      const name = labelText(node.data);
      return feature && name ? [[node.id, { name, link: feature.link }] as const] : [];
    }),
  );
  if (options.size === 0) return null;
  const parents = new Map<string, string>();
  const constraints: FeatureConstraint[] = [];
  for (const edge of flow.edges) {
    const from = options.get(edge.source);
    const to = options.get(edge.target);
    if (!from || !to) continue;
    const kind = labelText(edge.data).toLowerCase();
    if (kind === "requires" || kind === "excludes") constraints.push({ kind, from: from.name, to: to.name });
    else if (!parents.has(edge.target)) parents.set(edge.target, from.name);
  }
  return {
    features: [...options].map(([id, option]) => ({ name: option.name, link: option.link, parent: parents.get(id) ?? null })),
    constraints,
  };
}

/** The pattern without its feature model: what inserting copies from. */
export function withoutFeatureModel<
  N extends { id: string; data?: unknown },
  E extends { source: string; target: string },
>(flow: { nodes: N[]; edges: E[] }): { nodes: N[]; edges: E[] } {
  const options = new Set(flow.nodes.filter((node) => featureOf(node.data)).map((node) => node.id));
  return {
    nodes: flow.nodes.filter((node) => !options.has(node.id)),
    edges: flow.edges.filter((edge) => !options.has(edge.source) && !options.has(edge.target)),
  };
}
