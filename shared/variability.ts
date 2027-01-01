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
  const visited = new Set<string>();
  const visit = (parent: string) => {
    if (visited.has(parent)) return; // Two options of one name, one below the other.
    visited.add(parent);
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
 * The configuration after ticking or unticking one option, kept valid where
 * the model leaves no choice: what an option refines comes along with it and
 * brings its mandatory options, alternatives give way to each other, and what
 * refines an unticked option goes with it. Real choices stay open: a group
 * nothing is chosen of, requires and excludes (`configurationProblems` names them).
 */
export function toggleFeature(model: FeatureModel, configuration: Iterable<string>, name: string, on: boolean): string[] {
  const chosen = new Map([...configuration].map((entry) => [key(entry), entry]));
  const feature = model.features.find((candidate) => key(candidate.name) === key(name));
  if (!feature) return [...chosen.values()];
  const childrenOf = (parent: Feature) => model.features.filter((candidate) => parentKey(candidate) === key(parent.name));

  const untick = (option: Feature, seen = new Set<Feature>()) => {
    if (seen.has(option)) return;
    seen.add(option);
    chosen.delete(key(option.name));
    childrenOf(option).forEach((child) => untick(child, seen));
  };
  const tickMandatoryBelow = (option: Feature, seen = new Set<Feature>()) => {
    if (seen.has(option)) return;
    seen.add(option);
    for (const child of childrenOf(option).filter((candidate) => candidate.link === "mandatory")) {
      chosen.set(key(child.name), child.name);
      tickMandatoryBelow(child, seen);
    }
  };

  if (!on) {
    untick(feature);
    return [...chosen.values()];
  }
  // The option, then everything it refines, each as if ticked itself.
  const path = new Set<Feature>();
  for (let option: Feature | undefined = feature; option && !path.has(option); ) {
    path.add(option);
    const above = parentKey(option);
    option = model.features.find((candidate) => key(candidate.name) === above);
  }
  for (const option of path) {
    if (option.link !== "alternative") continue;
    model.features
      .filter((other) => other !== option && other.link === "alternative" && parentKey(other) === parentKey(option))
      .forEach((other) => untick(other));
  }
  for (const option of path) {
    chosen.set(key(option.name), option.name);
    tickMandatoryBelow(option);
  }
  return [...chosen.values()];
}

/*
 * What the options set (#134). An element of a pattern may say how often it
 * is copied (`data.repeat`) and which values its attributes get
 * (`data.valuesByOption`), both depending on the chosen options. Each is a
 * list of entries, one per line or separated by ";", the first whose
 * condition holds counting:
 *
 *   repeat:          12 if "12 modules"; 9 if "9 modules"; 8
 *   valuesByOption:  [mass] = 119 if "12 modules"
 *                    [mass] = 96 if "9 modules"
 *
 * An entry without "if" always holds. A value with spaces or ";" goes in quotes.
 *
 * What differs from insert to insert without being an option is asked for
 * (#379): `{level}` in `[level] = {level}`, or as a count in `{apartments}`.
 * An entry whose blank was left empty does not hold.
 */
export interface OptionChoice {
  value: string;
  /** The condition, as written; empty: always. */
  when: string;
}

/** Splits at ";" and line ends outside quotes. */
function entriesOf(text: string): string[] {
  const entries: string[] = [];
  let current = "";
  let quote: string | null = null;
  for (const char of text) {
    if (quote) {
      if (char === quote) quote = null;
      current += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      current += char;
    } else if (char === ";" || char === "\n") {
      entries.push(current);
      current = "";
    } else current += char;
  }
  entries.push(current);
  return entries.map((entry) => entry.trim()).filter(Boolean);
}

/** `<value> if <condition>` or `<value>`; the value may be in quotes. */
function choiceOf(entry: string): OptionChoice {
  let value: string;
  let rest: string;
  const quoted = /^(["'])(.*?)\1(.*)$/s.exec(entry);
  if (quoted) {
    value = quoted[2];
    rest = quoted[3].trim();
  } else {
    const at = entry.search(/\sif\s/i);
    value = (at < 0 ? entry : entry.slice(0, at)).trim();
    rest = at < 0 ? "" : entry.slice(at).trim();
  }
  if (rest && !/^if\s/i.test(rest)) throw new PresenceSyntaxError(`After the value comes "if" and a condition, not "${rest}"`);
  const when = rest.replace(/^if\s+/i, "").trim();
  if (rest && !when) throw new PresenceSyntaxError('"if" needs a condition');
  parsePresence(when);
  return { value, when };
}

/** The first choice whose condition holds, or null. */
function chooseFor(choices: OptionChoice[], chosen: ReadonlySet<string>): OptionChoice | null {
  return choices.find((choice) => evaluatePresence(parsePresence(choice.when), chosen)) ?? null;
}

/** What an insert fills in, by the blank's name in lower case (`fillsFrom`). */
export type Fills = ReadonlyMap<string, string>;

const BLANK = /\{(\p{L}[\p{L}\p{N} _-]{0,39})\}/gu;

/** The blanks a text has, `{name}` and the copy's number `{n}` included, as written. */
const blanksIn = (text: unknown): string[] => (typeof text === "string" ? Array.from(text.matchAll(BLANK), (match) => match[1].trim()) : []);

/** The text with what is known filled in; other blanks stay as they are. */
function fillText(text: string, fills: Fills): string {
  let size = text.length;
  return text.replace(BLANK, (blank, name: string) => {
    const value = fills.get(key(name));
    size += value?.length ?? 0;
    if (size > MAX_COPIED_TEXT) throw new PresenceSyntaxError("With its blanks filled in, a text gets too long");
    return value ?? blank;
  });
}

/** What was typed on insert, ready to be looked up; empty answers are left out. */
export function fillsFrom(values: Record<string, string> | undefined, name?: string): Map<string, string> {
  const given = [...Object.entries(values ?? {}), ...(name ? [["name", name] as const] : [])];
  return new Map(given.flatMap(([blank, value]) => (value.trim() ? [[key(blank), value.trim()] as const] : [])));
}

/** A blank that inserting a pattern asks for, besides `{name}`. */
export interface PatternBlank {
  name: string;
  /** What it fills: how often something is copied, a number attribute, or any text. */
  kind: "count" | "number" | "text";
  /** The unit of the number attribute it fills. */
  unit?: string;
}

const sameBlank = (value: string) => {
  const [only, ...more] = blanksIn(value);
  return only !== undefined && more.length === 0 && value.trim() === `{${only}}` ? only : null;
};

/** The blanks of a pattern, in the order its elements are drawn. Options are not copied, so theirs do not count. */
export function blanksOf(nodes: { id: string; data?: unknown; position?: { x: number; y: number } | null }[]): { blanks: PatternBlank[]; asksForName: boolean } {
  const found = new Map<string, PatternBlank>();
  const rank = { text: 0, number: 1, count: 2 };
  const add = (name: string, kind: PatternBlank["kind"], unit?: string) => {
    const known = found.get(key(name));
    if (!known) found.set(key(name), { name, kind, ...(unit ? { unit } : {}) });
    else if (rank[kind] > rank[known.kind]) found.set(key(name), { name: known.name, kind, ...(unit ? { unit } : {}) });
  };
  for (const node of inDrawnOrder(nodes.filter((candidate) => !featureOf(candidate.data)))) {
    const data = (node.data ?? {}) as Record<string, unknown>;
    const attributes = Array.isArray(data.attributes) ? (data.attributes as Array<Record<string, unknown>>) : [];
    for (const text of [data.label, data.description, ...attributes.map((attribute) => attribute?.value)]) {
      blanksIn(text).forEach((name) => add(name, "text"));
    }
    try {
      for (const entry of parseRepeat(textOf(data, "repeat"))) if (entry.blank) add(entry.blank, "count");
      for (const entry of parseValuesByOption(textOf(data, "valuesByOption"))) {
        const attribute = attributes.find((candidate) => typeof candidate?.name === "string" && key(candidate.name) === key(entry.attribute));
        const whole = sameBlank(entry.value);
        if (whole && attribute?.type === "number") add(whole, "number", typeof attribute.unit === "string" ? attribute.unit : undefined);
        else blanksIn(entry.value).forEach((name) => add(name, "text"));
      }
    } catch {
      // A setting that cannot be read is refused on insert, where the element is named.
    }
  }
  const asksForName = found.delete("name");
  found.delete("n");
  return { blanks: Array.from(found.values()), asksForName };
}

/** How many elements, and how many relationships, repeating makes of a pattern at most. */
export const MAX_COPIES = 10_000;
/** How many characters the copies may have together: about what one project can hold. */
const MAX_COPIED_TEXT = 12_000_000;

/** A whole number from 0 to 500, or null. */
export function readCount(text: string): number | null {
  const count = Number(text);
  return text.trim() !== "" && Number.isInteger(count) && count >= 0 && count <= 500 ? count : null;
}

/**
 * How often an element is copied, by option: `12 if "12 modules"; 9 if "9 modules"; 8`.
 * A count asked for on insert (`{modules}`) is null until `fills` has it.
 */
export function parseRepeat(text: string | null | undefined, fills?: Fills): Array<{ count: number | null; blank?: string; when: string }> {
  return entriesOf(text ?? "").map((entry) => {
    const choice = choiceOf(entry);
    const blank = sameBlank(choice.value);
    const usable = blank && !["name", "n"].includes(key(blank)) ? blank : null;
    const given = usable ? fills?.get(key(usable)) : choice.value;
    if (usable && given === undefined) return { count: null, blank: usable, when: choice.when };
    const count = readCount(given!);
    if (count === null) {
      throw new PresenceSyntaxError(`"${given}" is not a count (a whole number from 0 to 500)${usable ? `, for {${usable}}` : ""}`);
    }
    return { count, ...(usable ? { blank: usable } : {}), when: choice.when };
  });
}

/** Attribute values by option: `[mass] = 119 if "12 modules"`, one per line. */
export function parseValuesByOption(text: string | null | undefined): Array<{ attribute: string } & OptionChoice> {
  return entriesOf(text ?? "").map((entry) => {
    const match = /^\[([^\]]+)\]\s*=\s*(.*)$/s.exec(entry);
    if (!match) throw new PresenceSyntaxError(`Write [attribute] = value if condition, not "${entry}"`);
    return { attribute: match[1].trim(), ...choiceOf(match[2].trim()) };
  });
}

const textOf = (data: unknown, key: "repeat" | "valuesByOption") => {
  const value = (data as Record<string, unknown> | null | undefined)?.[key];
  return typeof value === "string" ? value : value == null ? "" : String(value);
};

/** How often an element is copied in a configuration (1 without `repeat`, or when no entry holds). */
export function repeatCount(data: unknown, chosen: ReadonlySet<string>, fills?: Fills): number {
  const choices = parseRepeat(textOf(data, "repeat"), fills);
  return choices.find((choice) => choice.count !== null && evaluatePresence(parsePresence(choice.when), chosen))?.count ?? 1;
}

/** Without its condition: what a configuration keeps is simply there (V3). */
function withoutPresence<T extends { data?: unknown }>(item: T): T {
  if (!item.data || typeof item.data !== "object" || !("presence" in item.data)) return item;
  const { presence: _presence, ...data } = item.data;
  return { ...item, data };
}

/** The element's data with the values its options set, and without what configured it. */
function configuredData(written: unknown, chosen: ReadonlySet<string>, fills: Fills): unknown {
  if (!written || typeof written !== "object") return written;
  const data = filledIn(written as Record<string, unknown>, fills);
  const record = data as Record<string, unknown>;
  if (!("repeat" in record) && !("valuesByOption" in record)) return data;
  const { repeat: _repeat, valuesByOption, ...rest } = record;
  const entries = parseValuesByOption(typeof valuesByOption === "string" ? valuesByOption : "");
  if (entries.length === 0) return rest;
  const attributes = Array.isArray(rest.attributes) ? [...(rest.attributes as Array<Record<string, unknown>>)] : [];
  const byAttribute = new Map<string, Array<{ attribute: string } & OptionChoice>>();
  for (const entry of entries) {
    const name = key(entry.attribute);
    byAttribute.set(name, [...(byAttribute.get(name) ?? []), entry]);
  }
  for (const [name, choices] of Array.from(byAttribute)) {
    const index = attributes.findIndex((attribute) => typeof attribute?.name === "string" && key(attribute.name) === name);
    if (index < 0) throw new PresenceSyntaxError(`It has no attribute [${choices[0].attribute}] to set`);
    // `{n}` is the copy's number, which `numbered` fills in.
    const answered = choices.filter((choice) => blanksIn(choice.value).every((blank) => key(blank) === "n" || fills.has(key(blank))));
    const choice = chooseFor(answered, chosen);
    if (choice) attributes[index] = { ...attributes[index], value: fillText(choice.value, fills) };
  }
  return { ...rest, attributes };
}

/** The element's name, description and attribute values with the insert's answers in them. */
function filledIn(data: Record<string, unknown>, fills: Fills): Record<string, unknown> {
  if (fills.size === 0) return data;
  const filled = { ...data };
  for (const field of ["label", "description"]) {
    const text = filled[field];
    if (typeof text === "string") filled[field] = fillText(text, fills);
  }
  return withAttributeValues(filled, (value) => fillText(value, fills));
}

/** The same data when no attribute's value changes. */
function withAttributeValues(data: Record<string, unknown>, change: (value: string) => string): Record<string, unknown> {
  if (!Array.isArray(data.attributes)) return data;
  let changed = false;
  const attributes = (data.attributes as Array<Record<string, unknown>>).map((attribute) => {
    if (typeof attribute?.value !== "string") return attribute;
    const value = change(attribute.value);
    if (value === attribute.value) return attribute;
    changed = true;
    return { ...attribute, value };
  });
  return changed ? { ...data, attributes } : data;
}

/** `{n}` in a repeated element's name or values is its number; without one in the name, the number is added. */
function numbered(data: unknown, n: number, count: number): unknown {
  if (!data || typeof data !== "object") return data;
  const record = withAttributeValues(data as Record<string, unknown>, (value) => value.split("{n}").join(String(n)));
  const label = typeof record.label === "string" ? record.label : "";
  if (label.includes("{n}")) return { ...record, label: label.split("{n}").join(String(n)) };
  return count > 1 ? { ...record, label: label ? `${label} ${n}` : String(n) } : record;
}

/**
 * A pattern as one configuration of it: elements and relationships whose
 * condition does not hold are left out, and so are relationships to left-out
 * elements and elements nested in them. What is kept carries no condition any
 * more. Throws PresenceSyntaxError for a broken condition, naming the element.
 */
export function configurePattern<
  N extends { id: string; parentId?: string | null; data?: unknown },
  E extends { source: string; target: string; data?: unknown },
>(flow: { nodes: N[]; edges: E[] }, chosenNames: Iterable<string>, fills: Fills = new Map()): { nodes: N[]; edges: E[] } {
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
  const kept = flow.nodes.filter((node) => present(node)).map(withoutPresence);
  const keptIds = new Set(kept.map((node) => node.id));
  const keptEdges = flow.edges
    .filter((edge) => keptIds.has(edge.source) && keptIds.has(edge.target) && holdsFor(edge.data))
    .map(withoutPresence);

  // What the options set (#134): values, and how often an element is copied.
  const labelOf = (data: unknown) => {
    const label = (data as { label?: unknown } | null)?.label;
    return typeof label === "string" && label ? `"${label}"` : "an element";
  };
  const counts = new Map<string, number>();
  for (const node of kept) {
    const slot = (node.data as { slot?: unknown } | null)?.slot;
    try {
      // A slot takes one existing element: it is never repeated.
      counts.set(node.id, slot ? 1 : repeatCount(node.data, chosen, fills));
    } catch (error) {
      throw new PresenceSyntaxError(`Repeat of ${labelOf(node.data)}: ${(error as Error).message}`);
    }
  }
  if (Array.from(counts.values()).every((count) => count === 1) && kept.every((node) => !hasOptionSettings(node.data))) {
    if (fills.size === 0) return { nodes: kept, edges: keptEdges };
    return { nodes: kept.map((node) => ({ ...node, data: configuredData(node.data, chosen, fills) })), edges: keptEdges };
  }
  const tooMany = () => {
    throw new PresenceSyntaxError(`Repeat: this makes more than ${MAX_COPIES} elements or relationships. Repeat fewer, or nest them less deep`);
  };
  let copied = 0;
  let written = 0;
  const write = (data: unknown, copies: number) => {
    if (copies < 2) return;
    written += (JSON.stringify(data) ?? "").length * copies;
    if (written > MAX_COPIED_TEXT) throw new PresenceSyntaxError("Repeat: the copies hold too much text together. Repeat fewer, or shorten their names and values");
  };
  /** The ids of an element's copies: one per repeat, and per copy of what it is nested in. */
  const copyIds = new Map<string, Array<{ id: string; parentId: string | null; n: number; count: number }>>();
  const copiesOf = (node: N, depth = 0): Array<{ id: string; parentId: string | null; n: number; count: number }> => {
    const known = copyIds.get(node.id);
    if (known) return known;
    const parent = node.parentId && keptIds.has(node.parentId) ? byId.get(node.parentId)! : undefined;
    const parents = parent && depth < 50 ? copiesOf(parent, depth + 1) : [{ id: "", parentId: null, n: 1, count: 1 }];
    const count = counts.get(node.id) ?? 1;
    // An element repeated inside a repeated one multiplies.
    copied += parents.length * count;
    if (copied > MAX_COPIES) tooMany();
    const result = parents.flatMap((parentCopy, parentIndex) =>
      Array.from({ length: count }, (_, index) => ({
        // The first copy keeps the pattern element's id, so that updates and slots find it.
        id: parentIndex === 0 && index === 0 ? node.id : `${node.id}#${parentCopy.id ? `${parentIndex + 1}.` : ""}${index + 1}`,
        parentId: parent ? parentCopy.id : (node.parentId ?? null),
        n: index + 1,
        count,
      })),
    );
    copyIds.set(node.id, result);
    return result;
  };
  const SPACING = 120;
  const nodes: N[] = kept.flatMap((node) => {
    let data: unknown;
    try {
      data = configuredData(node.data, chosen, fills);
    } catch (error) {
      throw new PresenceSyntaxError(`Values of ${labelOf(node.data)}: ${(error as Error).message}`);
    }
    const copies = copiesOf(node);
    write(data, copies.length);
    return copies.map((copy) => {
      const position = (node as { position?: { x: number; y: number } }).position;
      return {
        ...node,
        id: copy.id,
        ...(node.parentId !== undefined || copy.parentId ? { parentId: copy.parentId } : {}),
        ...(position ? { position: { x: position.x, y: position.y + (copy.n - 1) * SPACING } } : {}),
        data: copy.count > 1 || hasNumberPlaceholder(data) ? numbered(data, copy.n, copy.count) : data,
      };
    });
  });
  // A relationship goes with each copy of its ends; between two repeated elements, copy i to copy i.
  let connected = 0;
  const edges: E[] = keptEdges.flatMap((edge) => {
    const sources = copyIds.get(edge.source) ?? [{ id: edge.source, parentId: null, n: 1, count: 1 }];
    const targets = copyIds.get(edge.target) ?? [{ id: edge.target, parentId: null, n: 1, count: 1 }];
    connected += sources.length > 1 && sources.length === targets.length ? sources.length : sources.length * targets.length;
    if (connected > MAX_COPIES) tooMany();
    const pairs: Array<[string, string]> =
      sources.length > 1 && targets.length > 1
        ? sources.length === targets.length
          ? sources.map((source, index) => [source.id, targets[index].id])
          : sources.flatMap((source) => targets.map((target) => [source.id, target.id] as [string, string]))
        : sources.flatMap((source) => targets.map((target) => [source.id, target.id] as [string, string]));
    write(edge.data, pairs.length);
    const id = (edge as { id?: string }).id;
    return pairs.map(([source, target], index) => ({
      ...edge,
      ...(id !== undefined ? { id: index === 0 ? id : `${id}#${index + 1}` } : {}),
      source,
      target,
    }));
  });
  return { nodes, edges };
}

function hasOptionSettings(data: unknown): boolean {
  const record = data as Record<string, unknown> | null | undefined;
  return !!record && ("repeat" in record || "valuesByOption" in record);
}

function hasNumberPlaceholder(data: unknown): boolean {
  const { label, attributes } = (data ?? {}) as { label?: unknown; attributes?: unknown };
  const has = (text: unknown) => typeof text === "string" && text.includes("{n}");
  return has(label) || (Array.isArray(attributes) && attributes.some((attribute) => has(attribute?.value)));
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

/**
 * Options in the order they are drawn: from left to right, and from top to
 * bottom where they stand below each other. The database returns a diagram's
 * elements in no fixed order, and which option comes first decides which
 * alternative a pattern starts with (#424). Without a position, as given.
 */
function inDrawnOrder<N extends { id: string; position?: { x: number; y: number } | null }>(nodes: N[]): N[] {
  if (nodes.some((node) => !node.position)) return nodes;
  return [...nodes].sort(
    (a, b) => a.position!.x - b.position!.x || a.position!.y - b.position!.y || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

/** The feature model drawn in a pattern, its options in the order they are drawn; null when the pattern has no options. */
export function featureModelOf(flow: {
  nodes: { id: string; data?: unknown; position?: { x: number; y: number } | null }[];
  edges: { source: string; target: string; data?: unknown }[];
}): FeatureModel | null {
  const options = new Map(
    inDrawnOrder(flow.nodes.filter((node) => featureOf(node.data))).flatMap((node) => {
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
