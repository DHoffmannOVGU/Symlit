/*
 * Experiment: a guided tour that a model drafts of itself.
 *
 * A tour is a list of stops. Each stop is a place in one diagram (the whole
 * diagram, or a few elements the picture moves to) and a few sentences to say
 * there. `draftTour` writes a first tour from what the model holds: its
 * diagrams, the most connected elements, a path that runs through a diagram,
 * a number that is calculated from others, and what Validate still reports.
 * The sentences are made of the metamodel's own words (type and relationship
 * names). Nothing here asks a server or an AI; the same model gives the same
 * tour.
 */

export type TourLength = "short" | "medium" | "long";

export interface TourAttribute {
  name: string;
  type?: string;
  unit?: string;
  value?: unknown;
  formula?: string;
}

export interface TourElement {
  id: string;
  name: string;
  type: string;
  description?: string;
  attributes: TourAttribute[];
}

export interface TourRelationship {
  /** Linked copies of one relationship in several diagrams share it. */
  key?: string;
  source: string;
  target: string;
  name: string;
  kind?: string;
  viewId?: number;
}

export interface TourDiagram {
  id: number;
  name: string;
  description?: string | null;
  /** The elements it shows. */
  elementIds: string[];
}

export interface TourIssue {
  /** The element (or relationship) Validate reports. */
  id: string;
  message: string;
}

export interface TourInput {
  projectName: string;
  description?: string | null;
  /** The metamodels the model builds on, by name. */
  metamodels?: string[];
  diagrams: TourDiagram[];
  elements: TourElement[];
  relationships: TourRelationship[];
  issues?: TourIssue[];
  length?: TourLength;
}

export type TourStopKind = "opening" | "diagram" | "element" | "path" | "number" | "issue" | "closing" | "note";

export interface TourStop {
  id: string;
  kind: TourStopKind;
  /** The diagram the stop is in. */
  viewId: number;
  /** The elements the picture moves to and lights up; none: the whole diagram. */
  focus: string[];
  /** The one element the stop is about. */
  main?: string;
  title: string;
  text: string;
}

/** How much each length tells. */
const DETAIL: Record<TourLength, { hubs: number; paths: boolean; numbers: boolean; issues: number }> = {
  short: { hubs: 0, paths: false, numbers: false, issues: 0 },
  medium: { hubs: 1, paths: true, numbers: true, issues: 3 },
  long: { hubs: 3, paths: true, numbers: true, issues: 6 },
};

/** A stop never frames more elements than this around its main one. */
const MAX_NEIGHBOURS = 8;

// ── words ────────────────────────────────────────────────────────────────

const PREPOSITIONS = new Set(["by", "to", "in", "during", "at", "on", "of", "with", "for", "from", "into", "over", "under"]);
const HELPER_VERBS = new Set(["must", "can", "may", "should", "will"]);
const SEQUENCE = new Set(["then", "followed by", "next", "precedes"]);

export const article = (word: string) => (/^[aeiou]/i.test(word.trim()) && !/^(uni|use|usa|eu|one)/i.test(word.trim()) ? "an" : "a");

export function plural(word: string): string {
  const trimmed = word.trim();
  if (/[^aeiou]y$/i.test(trimmed)) return `${trimmed.slice(0, -1)}ies`;
  if (/(s|x|z|ch|sh)$/i.test(trimmed)) return `${trimmed}es`;
  return `${trimmed}s`;
}

const count = (n: number, word: string) => `${n} ${n === 1 ? word : plural(word)}`;

/** "A", "A and B", "A, B and C"; past `most` names the rest is counted. */
export function listNames(names: string[], most = 3): string {
  const shown = names.length > most + 1 ? names.slice(0, most) : names;
  const rest = names.length - shown.length;
  const parts = rest > 0 ? [...shown, `${rest} more`] : shown;
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

/** A number as people write it: 2943728 → "2,943,728", 0.12345 → "0.123". */
export function formatNumber(value: number): string {
  const size = Math.abs(value);
  const digits = size === 0 || size >= 100 ? 0 : size >= 1 ? 2 : 3;
  const rounded = Number(value.toFixed(Number.isInteger(value) ? 0 : digits));
  return rounded.toLocaleString("en-US", { maximumFractionDigits: digits });
}

function numberOf(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string" || value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

const isCalculated = (attribute: TourAttribute) =>
  attribute.type === "related" || attribute.type === "derived" || Boolean(attribute.formula?.trim());

function valueText(attribute: TourAttribute): string | null {
  const number = numberOf(attribute.value);
  if (number !== null && attribute.type !== "string" && attribute.type !== "date") {
    return `${formatNumber(number)}${attribute.unit ? ` ${attribute.unit}` : ""}`;
  }
  if (typeof attribute.value === "boolean") return attribute.value ? "yes" : "no";
  if (typeof attribute.value !== "string" || attribute.value.trim() === "" || attribute.value.length > 40) return null;
  return `${attribute.value}${attribute.unit ? ` ${attribute.unit}` : ""}`;
}

type Phrase = "verb" | "passive" | "sequence" | "label";

/** How a relationship's name can be said in a sentence. */
export function phraseOf(name: string): Phrase {
  const words = name.trim().toLowerCase().split(/\s+/);
  const first = words[0] ?? "";
  const last = words.at(-1) ?? "";
  if (SEQUENCE.has(words.join(" "))) return "sequence";
  if (HELPER_VERBS.has(first) || first === "is" || (first.length > 2 && first.endsWith("s") && !first.endsWith("ss"))) return "verb";
  if (words.length > 1 && PREPOSITIONS.has(last)) return "passive";
  return "label";
}

/** "It carries A and B." */
function outgoingSentence(name: string, targets: string[]): string {
  const list = listNames(targets);
  switch (phraseOf(name)) {
    case "sequence":
      return name.trim().toLowerCase() === "precedes" ? `It precedes ${list}.` : `Then ${targets.length === 1 ? "comes" : "come"} ${list}.`;
    case "verb":
      return `It ${name} ${list}.`;
    case "passive":
      return `It is ${name} ${list}.`;
    default:
      return `Its "${name}" ${targets.length === 1 ? "is" : "are"} ${list}.`;
  }
}

/** "A and B use it." is not safe to build, so: "It is a tank of A." or "A uses it." */
function incomingSentence(name: string, kind: string | undefined, sources: string[]): string {
  const list = listNames(sources);
  const words = name.trim().split(/\s+/);
  const lower = words.map((word) => word.toLowerCase());
  const phrase = phraseOf(name);
  if (phrase === "sequence") return `It comes after ${list}.`;
  if (lower[0] === "has" && words.length > 1) {
    const rest = words.slice(1).join(" ");
    return `It is ${article(rest)} ${rest} of ${list}.`;
  }
  if (kind === "composition") return `It is part of ${list}.`;
  if (phrase === "verb" && sources.length === 1 && (words.length === 1 || PREPOSITIONS.has(lower.at(-1) ?? "") || HELPER_VERBS.has(lower[0]))) {
    return `${list} ${name} it.`;
  }
  if (phrase === "passive" && sources.length === 1) return `${list} is ${name} it.`;
  return `${list} ${sources.length === 1 ? "is" : "are"} joined to it by "${name}".`;
}

const firstSentence = (text: string | undefined | null) => {
  const trimmed = (text ?? "").trim();
  if (!trimmed) return "";
  const end = trimmed.search(/[.!?](\s|$)/);
  const sentence = end === -1 ? trimmed : trimmed.slice(0, end + 1);
  return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
};

// ── the model, indexed ───────────────────────────────────────────────────

interface Index {
  input: TourInput;
  elementById: Map<string, TourElement>;
  /** One entry per relationship: a linked copy in a second diagram is the same one. */
  relationships: TourRelationship[];
  byDiagram: Map<number, TourRelationship[]>;
}

function indexOf(input: TourInput): Index {
  const elementById = new Map(input.elements.map((element) => [element.id, element]));
  const seen = new Set<string>();
  const relationships: TourRelationship[] = [];
  const byDiagram = new Map<number, TourRelationship[]>();
  for (const relationship of input.relationships) {
    if (!elementById.has(relationship.source) || !elementById.has(relationship.target)) continue;
    if (relationship.viewId !== undefined) {
      const list = byDiagram.get(relationship.viewId) ?? [];
      list.push(relationship);
      byDiagram.set(relationship.viewId, list);
    }
    const key = relationship.key ?? `${relationship.source}|${relationship.name}|${relationship.target}`;
    if (seen.has(key)) continue;
    seen.add(key);
    relationships.push(relationship);
  }
  return { input, elementById, relationships, byDiagram };
}

/** The relationships a diagram draws between elements it shows. */
function diagramRelationships(index: Index, diagram: TourDiagram): TourRelationship[] {
  const shown = new Set(diagram.elementIds);
  return (index.byDiagram.get(diagram.id) ?? []).filter((relationship) => shown.has(relationship.source) && shown.has(relationship.target));
}

function countTypes(elements: TourElement[]): Array<[string, number]> {
  const counts = new Map<string, number>();
  for (const element of elements) counts.set(element.type, (counts.get(element.type) ?? 0) + 1);
  return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
}

const typeList = (elements: TourElement[], most = 3) => {
  const counts = countTypes(elements).filter(([type]) => type.trim() !== "");
  const shown = counts.slice(0, most).map(([type, n]) => count(n, type));
  const rest = counts.slice(most).reduce((sum, [, n]) => sum + n, 0);
  if (rest > 0) shown.push(`${rest} of other types`);
  return shown.length <= 1 ? shown.join("") : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`;
};

// ── stops ────────────────────────────────────────────────────────────────

/** What can be said about one element where it stands in a diagram. */
export function elementStop(input: TourInput, viewId: number, elementId: string): TourStop | null {
  return writeElementStop(indexOf(input), viewId, elementId);
}

function writeElementStop(index: Index, viewId: number, elementId: string): TourStop | null {
  const element = index.elementById.get(elementId);
  const diagram = index.input.diagrams.find((candidate) => candidate.id === viewId);
  if (!element || !diagram) return null;
  const name = (id: string) => index.elementById.get(id)?.name ?? "?";
  const sentences: string[] = [element.type ? `${element.name} is ${article(element.type)} ${element.type}.` : `This is ${element.name}.`];
  const described = firstSentence(element.description);
  if (described) sentences.push(described);

  // What it is joined to, anywhere in the model; the picture shows the part that is in this diagram.
  const outgoing = new Map<string, string[]>();
  const incoming = new Map<string, { kind?: string; sources: string[] }>();
  for (const relationship of index.relationships) {
    if (relationship.source === elementId && relationship.target !== elementId) {
      outgoing.set(relationship.name, [...(outgoing.get(relationship.name) ?? []), name(relationship.target)]);
    } else if (relationship.target === elementId && relationship.source !== elementId) {
      const entry = incoming.get(relationship.name) ?? { kind: relationship.kind, sources: [] };
      entry.sources.push(name(relationship.source));
      incoming.set(relationship.name, entry);
    }
  }
  const bySize = <T,>(size: (entry: T) => number) => (a: [string, T], b: [string, T]) => size(b[1]) - size(a[1]);
  const outgoingGroups = Array.from(outgoing.entries())
    .filter(([relationName]) => relationName.trim())
    .sort(bySize<string[]>((targets) => targets.length));
  const incomingGroups = Array.from(incoming.entries())
    .filter(([relationName]) => relationName.trim())
    .sort(bySize<{ sources: string[] }>((entry) => entry.sources.length));
  for (const [relationName, targets] of outgoingGroups.slice(0, 3)) sentences.push(outgoingSentence(relationName, targets));
  for (const [relationName, entry] of incomingGroups.slice(0, 2)) sentences.push(incomingSentence(relationName, entry.kind, entry.sources));

  // Its numbers: what is calculated first, then what was entered.
  const values = element.attributes
    .map((attribute) => ({ attribute, text: valueText(attribute), number: numberOf(attribute.value) }))
    .filter((entry): entry is { attribute: TourAttribute; text: string; number: number | null } => entry.text !== null && entry.attribute.name.trim() !== "")
    .sort((a, b) => Number(isCalculated(b.attribute)) - Number(isCalculated(a.attribute)) || Number(b.number !== null) - Number(a.number !== null))
    .slice(0, 3)
    .map(({ attribute, text }) => `${attribute.name} ${text}${isCalculated(attribute) ? " (calculated)" : ""}`);
  if (values.length > 0) sentences.push(`Its values: ${values.join(", ")}.`);

  const shown = new Set(diagram.elementIds);
  const neighbours: string[] = [];
  for (const relationship of diagramRelationships(index, diagram)) {
    const other = relationship.source === elementId ? relationship.target : relationship.target === elementId ? relationship.source : null;
    if (other && other !== elementId && shown.has(other) && !neighbours.includes(other)) neighbours.push(other);
  }
  return {
    id: `element:${viewId}:${elementId}`,
    kind: "element",
    viewId,
    main: elementId,
    focus: neighbours.length <= MAX_NEIGHBOURS ? [elementId, ...neighbours] : [elementId],
    title: element.name,
    text: sentences.join(" "),
  };
}

/** The longest run of one relationship through a diagram ("then", "feeds"): a path to walk. */
function longestPath(relationships: TourRelationship[]): { name: string; ids: string[] } | null {
  const names = new Set(relationships.filter((relationship) => relationship.kind !== "composition").map((relationship) => relationship.name));
  let best: { name: string; ids: string[] } | null = null;
  for (const name of Array.from(names)) {
    if (!name.trim()) continue;
    const next = new Map<string, string[]>();
    const hasIncoming = new Set<string>();
    for (const relationship of relationships) {
      if (relationship.name !== name || relationship.source === relationship.target) continue;
      next.set(relationship.source, [...(next.get(relationship.source) ?? []), relationship.target]);
      hasIncoming.add(relationship.target);
    }
    const starts = Array.from(next.keys()).filter((id) => !hasIncoming.has(id));
    let budget = 20_000;
    const walk = (id: string, path: string[]): string[] => {
      let longest = path;
      for (const target of next.get(id) ?? []) {
        if (path.includes(target) || budget-- <= 0) continue;
        const candidate = walk(target, [...path, target]);
        if (candidate.length > longest.length) longest = candidate;
      }
      return longest;
    };
    for (const start of starts) {
      const path = walk(start, [start]);
      const better = !best || path.length > best.ids.length || (path.length === best.ids.length && phraseOf(name) === "sequence" && phraseOf(best.name) !== "sequence");
      if (better) best = { name, ids: path };
    }
  }
  return best && best.ids.length >= 4 ? best : null;
}

function pathStop(index: Index, diagram: TourDiagram): TourStop | null {
  const path = longestPath(diagramRelationships(index, diagram));
  if (!path) return null;
  const names = path.ids.map((id) => index.elementById.get(id)?.name ?? "?");
  const middle = names.slice(1, -1);
  const through = middle.length > 5 ? `${middle.slice(0, 3).join(", ")}, ${middle.length - 3} more` : middle.join(", ");
  return {
    id: `path:${diagram.id}:${path.name}`,
    kind: "path",
    viewId: diagram.id,
    focus: path.ids,
    title: `From ${names[0]} to ${names.at(-1)}`,
    text: `A path runs through this diagram along "${path.name}": it starts at ${names[0]}, goes through ${through} and ends at ${names.at(-1)}. That is ${count(path.ids.length, "stop")} on the way.`,
  };
}

/** Added up from other values by a formula: a total worth asking "where does it come from?". */
const isTotal = (attribute: TourAttribute) => isCalculated(attribute) && /\bsum\s*\(/i.test(attribute.formula ?? "");

type NumberEntry = { element: TourElement; attribute: TourAttribute; value: number };

/** A total of the diagram that the model adds up, and where most of it sits. */
function numberStop(index: Index, diagram: TourDiagram, told: Set<string>): TourStop | null {
  const byName = new Map<string, NumberEntry[]>();
  for (const id of diagram.elementIds) {
    const element = index.elementById.get(id);
    for (const attribute of element?.attributes ?? []) {
      const value = numberOf(attribute.value);
      if (!element || value === null || attribute.type === "string" || attribute.type === "date" || !attribute.name.trim()) continue;
      byName.set(attribute.name, [...(byName.get(attribute.name) ?? []), { element, attribute, value }]);
    }
  }
  let best: { name: string; top: NumberEntry; rest: NumberEntry[] } | null = null;
  for (const [name, entries] of Array.from(byName.entries())) {
    const top = entries.reduce((a, b) => (Math.abs(b.value) > Math.abs(a.value) ? b : a));
    // A total with a unit that nothing else in the diagram reaches.
    if (!isTotal(top.attribute) || !top.attribute.unit?.trim() || top.value === 0 || told.has(`${name}|${top.element.id}`)) continue;
    const rest = entries.filter((entry) => entry.element.id !== top.element.id).sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
    if (rest.some((entry) => Math.abs(entry.value) >= Math.abs(top.value))) continue;
    if (!best || rest.length > best.rest.length) best = { name, top, rest };
  }
  if (!best) return null;
  told.add(`${best.name}|${best.top.element.id}`);
  const unit = (attribute: TourAttribute) => (attribute.unit ? ` ${attribute.unit}` : "");
  const shown = best.rest.slice(0, 3);
  const others = shown.map((entry) => `${entry.element.name} (${formatNumber(entry.value)}${unit(entry.attribute)})`);
  return {
    id: `number:${diagram.id}:${best.name}`,
    kind: "number",
    viewId: diagram.id,
    main: best.top.element.id,
    focus: [best.top.element.id, ...shown.map((entry) => entry.element.id)],
    title: `${best.name}: ${formatNumber(best.top.value)}${unit(best.top.attribute)}`,
    text: [
      `The ${best.name} of ${best.top.element.name} is ${formatNumber(best.top.value)}${unit(best.top.attribute)}.`,
      "Nobody typed that number: the model adds it up from other values.",
      others.length >= 2 ? `${best.rest.length} more elements of this diagram carry the same number; the largest are ${listNames(others, 3)}.` : "",
    ]
      .filter(Boolean)
      .join(" "),
  };
}

/** "Meta rule · Nurse shortfall (Zone): Majors matches this condition." as a title and a sentence. */
export function issueWords(message: string): { title: string; text: string } {
  const rule = /^(?:Meta|Instance) rule · (.+)$/s.exec(message.trim());
  if (!rule) return { title: "Still open", text: message.trim() };
  const holds = /^(.+?): (.+) matches this condition\.$/s.exec(rule[1]);
  if (holds) return { title: `Still open: ${holds[1]}`, text: `The rule "${holds[1]}" holds for ${holds[2]}. Validate reports it as an issue.` };
  const unchecked = /^(.+?): could not be checked for (.+?): (.+)$/s.exec(rule[1]);
  if (unchecked) return { title: `Not checked: ${unchecked[1]}`, text: `The rule "${unchecked[1]}" could not be checked for ${unchecked[2]}. ${firstSentence(unchecked[3].charAt(0).toUpperCase() + unchecked[3].slice(1))}` };
  const colon = rule[1].indexOf(":");
  return colon === -1 ? { title: "Still open", text: rule[1] } : { title: `Still open: ${rule[1].slice(0, colon)}`, text: rule[1].slice(colon + 1).trim() };
}

/**
 * A first tour of a model, drafted from the model alone: an opening, each
 * diagram with what stands out in it, what Validate still reports, an end.
 */
export function draftTour(input: TourInput): TourStop[] {
  const detail = DETAIL[input.length ?? "medium"];
  const index = indexOf(input);
  const diagrams = input.diagrams.filter((diagram) => diagram.elementIds.some((id) => index.elementById.has(id)));
  if (diagrams.length === 0) return [];
  const issues = input.issues ?? [];
  const stops: TourStop[] = [];

  const metamodels = (input.metamodels ?? []).filter((name) => name.trim());
  const opening = [
    `${input.projectName} is a model of ${count(input.elements.length, "element")} and ${count(index.relationships.length, "relationship")} in ${count(diagrams.length, "diagram")}.`,
    firstSentence(input.description),
    metamodels.length > 0 ? `It builds on ${listNames(metamodels, 3)}.` : "",
    input.elements.length > 0 ? `Most of it: ${typeList(input.elements)}.` : "",
  ];
  stops.push({ id: "opening", kind: "opening", viewId: diagrams[0].id, focus: [], title: input.projectName, text: opening.filter(Boolean).join(" ") });

  const featured = new Set<string>();
  const toldNumbers = new Set<string>();
  for (const diagram of diagrams) {
    const elements = diagram.elementIds.map((id) => index.elementById.get(id)).filter((element): element is TourElement => Boolean(element));
    const relationships = diagramRelationships(index, diagram);
    const names = new Map<string, number>();
    for (const relationship of relationships) if (relationship.name.trim()) names.set(relationship.name, (names.get(relationship.name) ?? 0) + 1);
    const lines = Array.from(names.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
      .map(([name, n]) => `"${name}" (${n})`);
    stops.push({
      id: `diagram:${diagram.id}`,
      kind: "diagram",
      viewId: diagram.id,
      focus: [],
      title: diagram.name,
      text: [
        `"${diagram.name}" shows ${typeList(elements)}.`,
        firstSentence(diagram.description),
        lines.length > 0 ? `${lines.length === 1 ? "Most of its lines say" : "Its lines mostly say"} ${lines.join(" and ")}.` : "",
      ]
        .filter(Boolean)
        .join(" "),
    });

    if (detail.hubs > 0) {
      const degree = new Map<string, number>();
      for (const relationship of relationships) {
        degree.set(relationship.source, (degree.get(relationship.source) ?? 0) + 1);
        degree.set(relationship.target, (degree.get(relationship.target) ?? 0) + 1);
      }
      const hubs = elements
        .filter((element) => !featured.has(element.id) && (degree.get(element.id) ?? 0) > 0)
        .sort((a, b) => (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0))
        .slice(0, detail.hubs);
      for (const hub of hubs) {
        const stop = writeElementStop(index, diagram.id, hub.id);
        if (!stop) continue;
        featured.add(hub.id);
        stops.push(stop);
      }
    }
    if (detail.paths) {
      const stop = pathStop(index, diagram);
      if (stop) stops.push(stop);
    }
    if (detail.numbers) {
      const stop = numberStop(index, diagram, toldNumbers);
      if (stop) stops.push(stop);
    }
  }

  const place = (id: string) => diagrams.find((diagram) => diagram.elementIds.includes(id));
  issues.slice(0, detail.issues).forEach((issue, position) => {
    const diagram = place(issue.id);
    const words = issueWords(issue.message);
    stops.push({
      id: `issue:${position}:${issue.id}`,
      kind: "issue",
      viewId: (diagram ?? diagrams[0]).id,
      main: diagram ? issue.id : undefined,
      focus: diagram ? [issue.id] : [],
      title: words.title,
      text: words.text,
    });
  });

  const untold = issues.length - Math.min(issues.length, detail.issues);
  const open =
    issues.length === 0
      ? "Validate reports nothing open."
      : untold === 0
        ? `Validate reports ${count(issues.length, "open issue")}, and the tour has shown ${issues.length === 1 ? "it" : "them all"}.`
        : `Validate reports ${count(issues.length, "open issue")}${untold < issues.length ? `, ${untold} of them not shown here` : ""}.`;
  stops.push({
    id: "closing",
    kind: "closing",
    viewId: diagrams[0].id,
    focus: [],
    title: "Where it stands",
    text: `That was ${input.projectName} in ${count(diagrams.length, "diagram")}. ${open}`,
  });
  return stops;
}

/** The tour as a text to send or to read out: one paragraph per stop, under its diagram. */
export function tourAsText(stops: TourStop[], diagramNames: Map<number, string>): string {
  const lines: string[] = [];
  let viewId: number | null = null;
  stops.forEach((stop, position) => {
    if (stop.viewId !== viewId) {
      viewId = stop.viewId;
      lines.push(`## ${diagramNames.get(stop.viewId) ?? "Diagram"}`, "");
    }
    lines.push(`${position + 1}. ${stop.title}`, stop.text, "");
  });
  return lines.join("\n").trimEnd() + "\n";
}
