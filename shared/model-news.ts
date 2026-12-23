/**
 * The model's front page (an experiment). Two states of a model, an earlier
 * one and the one of now, told the way a newspaper would: what matters most
 * first, why it happened, and the small things last.
 *
 * - A rule that turned, or a calculated number that moved, is a story.
 * - Its causes are found by trying: every single thing that was changed in
 *   between is taken back alone in the model of now, and the model is
 *   calculated again. What the number does then is what that change did.
 * - Numbers that only stand behind another story's number are told there.
 *
 * Nothing here is written, and nothing knows where the two states come from.
 */
import type { ModelRule } from "./contracts";
import type { Expr } from "./expression";
import { evaluateModelRuleResults } from "./model-rules";
import {
  graphElementOf,
  graphRelationshipOf,
  isCalculatedAttribute,
  isOfTargetType,
  RelatedCalculator,
  resolveAttributeReference,
  type FlowLike,
  type GraphAttribute,
  type GraphElement,
  type RelatedGraph,
} from "./related-formula";
import { asRuleSeesIt, ruleConditionOf } from "./rule-evaluation";

/** More changes than this are not taken back one by one. */
export const MOST_TRIED = 80;
/** Stories told in full; the others are left to the table of numbers. */
const MOST_STORIES = 7;
const MOST_CAUSES = 5;
/** A number that moved by less than this share is no story of its own. */
const WORTH_A_STORY = 0.02;

type NewsNode = FlowLike["nodes"][number];
type NewsEdge = FlowLike["edges"][number];

/** A diagram at one moment, with the rules that look at its elements. */
export interface NewsDiagram {
  id: number;
  name: string;
  nodes: NewsNode[];
  edges: NewsEdge[];
  rules: ModelRule[];
}

/** Makes the graph the calculator reads, with what the metamodels know. */
export type LinkGraph = (diagrams: NewsDiagram[]) => RelatedGraph;

export interface Moved {
  elementId: string;
  element: string;
  attribute: string;
  unit: string;
  /** Null: there was, or is, no number. */
  before: number | null;
  now: number | null;
}

export interface Cause {
  /** What was changed: "attendances per day of Northgate ED: 280 → 320 patients/day". */
  what: string;
  elementId: string;
  /** What it did to the story's number, on its own; null where there is no number. */
  effect: number | null;
  /** Taken back alone, the rule would not have turned. */
  decides: boolean;
}

export interface Story {
  id: string;
  kind: "issue" | "tag" | "solved" | "number" | "lost";
  kicker: string;
  headline: string;
  deck: string;
  elementId: string;
  /** The number the story is about. */
  subject: Moved | null;
  /** What the number is measured against. */
  limit: number | null;
  causes: Cause[];
  /** Causes that did less than the ones listed. */
  moreCauses: number;
  /** What the changes did only together, beyond what each did alone. */
  together: number | null;
  /** Other numbers that moved on the way from the causes to the subject. */
  way: Moved[];
  /** Other rules that turned on the same number. */
  also: string[];
  /** The diagram that shows most of it. */
  viewId: number | null;
  /** What stands on the elements in the picture. */
  marks: Array<{ elementId: string; text: string }>;
}

export interface Notice {
  text: string;
  elementId?: string;
}

export interface ModelNews {
  stories: Story[];
  /** Every calculated number that moved, the largest move first. */
  numbers: Moved[];
  /** Rules that do not report yet, but came close. */
  close: Notice[];
  /** Issues that were there before and still are. */
  stillOpen: Notice[];
  arrivals: Notice[];
  departures: Notice[];
  renamed: Notice[];
  /** Entered values that were changed and that no number and no rule took notice of. */
  withoutEffect: Notice[];
  relationships: { added: number; removed: number; changed: number };
  changes: number;
  /** False: there were too many changes to try each. */
  tried: boolean;
  openIssues: { before: number; now: number };
  viewOf: Record<string, number>;
}

/* ---- words ---- */

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const quoted = (text: string) => `“${text}”`;

/** Decimals that let a difference show with two digits. */
export function decimalsFor(difference: number): number {
  if (!Number.isFinite(difference) || difference === 0) return 2;
  return Math.min(6, Math.max(0, 1 - Math.floor(Math.log10(Math.abs(difference)))));
}

export const sayNumber = (value: number, decimals = 2) => value.toLocaleString("en-GB", { maximumFractionDigits: decimals });

export const withUnit = (text: string, unit: string) => (unit ? `${text} ${unit}` : text);

/** "77 → 88 %" */
export function sayMove(move: Pick<Moved, "before" | "now" | "unit">): string {
  const decimals = move.before !== null && move.now !== null ? decimalsFor(move.now - move.before) : 2;
  const side = (value: number | null) => (value === null ? "none" : sayNumber(value, decimals));
  return withUnit(`${side(move.before)} → ${side(move.now)}`, move.unit);
}

/** "3 Care steps: A, B and C" */
function sayList(names: string[], most = 4): string {
  const shown = names.length > most ? [...names.slice(0, most - 1), `${names.length - most + 1} more`] : names;
  return shown.length < 2 ? (shown[0] ?? "") : `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
}

/** "up 15 %,", "down 4 points,", "up from 0": what comes before "to 12 kg". */
function sayChange(move: Moved): string {
  const { before, now, unit } = move;
  if (before === null || now === null) return "";
  const way = now > before ? "up" : "down";
  const difference = Math.abs(now - before);
  if (unit === "%") return `${way} ${sayNumber(difference, decimalsFor(difference))} points,`;
  if (before === 0 || now === 0 || Math.sign(before) !== Math.sign(now)) return `${way} from ${sayNumber(before, decimalsFor(difference))}`;
  const share = (difference / Math.abs(before)) * 100;
  if (share >= 200) return `${way} from ${sayNumber(before, decimalsFor(difference))}`;
  return `${way} ${share < 1 ? sayNumber(share, 1) : sayNumber(share, 0)} %,`;
}

/* ---- comparing the two states ---- */

const recordOf = (value: unknown): Record<string, unknown> => (typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {});
const plain = (value: unknown) => (value === undefined || value === null ? "" : typeof value === "object" ? JSON.stringify(value) : String(value).trim());
const same = (a: number, b: number) => a === b || Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b));

function elementsOf(diagrams: NewsDiagram[]): Map<string, NewsNode> {
  const elements = new Map<string, NewsNode>();
  for (const diagram of diagrams) for (const node of diagram.nodes) if (!elements.has(node.id)) elements.set(node.id, node);
  return elements;
}

/** The relationships, each once however many diagrams show it. */
function relationshipsOf(diagrams: NewsDiagram[]): Map<string, NewsEdge> {
  const relationships = new Map<string, NewsEdge>();
  for (const diagram of diagrams) {
    for (const edge of diagram.edges) {
      const key = keyOfEdge(edge);
      if (!relationships.has(key)) relationships.set(key, edge);
    }
  }
  return relationships;
}

const keyOfEdge = (edge: NewsEdge) => graphRelationshipOf(edge).key ?? edge.id ?? `${edge.source} ${edge.target}`;

/** What is entered on an attribute: its value, or the formula that gives it. */
const enteredOf = (attribute: GraphAttribute) =>
  isCalculatedAttribute(attribute) ? `= ${plain(attribute.formula)}` : plain(attribute.value) + (attribute.values ? plain(attribute.values) : "");

interface Change {
  what: string;
  elementId: string;
  /** Kept out of "without effect" unless a value was entered. */
  isValue: boolean;
  undo: (diagrams: NewsDiagram[]) => NewsDiagram[];
  mark?: { elementId: string; text: string };
}

const nameOf = (node: NewsNode) => graphElementOf(node).name.trim() || "an unnamed element";
const setData = (node: NewsNode, id: string, data: (old: Record<string, unknown>) => Record<string, unknown>): NewsNode =>
  node.id === id ? { ...node, data: data(recordOf(node.data)) } : node;

/** An attribute list with one attribute as it was: put back, taken out or replaced. */
function withAttribute(attributes: unknown, id: string, earlier: GraphAttribute | undefined): GraphAttribute[] {
  const list = Array.isArray(attributes) ? (attributes as GraphAttribute[]) : [];
  if (!earlier) return list.filter((attribute) => attribute.id !== id);
  return list.some((attribute) => attribute.id === id) ? list.map((attribute) => (attribute.id === id ? earlier : attribute)) : [...list, earlier];
}

/** The attributes that differ, with a text saying how. */
function changedAttributes(earlier: GraphAttribute[], later: GraphAttribute[]) {
  const before = new Map(earlier.map((attribute) => [attribute.id, attribute]));
  const now = new Map(later.map((attribute) => [attribute.id, attribute]));
  const changed: Array<{ id: string; name: string; earlier?: GraphAttribute; text: string }> = [];
  for (const id of Array.from(new Set([...Array.from(before.keys()), ...Array.from(now.keys())]))) {
    const old = before.get(id);
    const current = now.get(id);
    const oldText = old ? enteredOf(old) : "";
    const newText = current ? enteredOf(current) : "";
    if (oldText === newText && (old?.unit ?? "") === (current?.unit ?? "")) continue;
    const { name, unit } = (current ?? old)!;
    const calculated = isCalculatedAttribute((current ?? old)!);
    const side = (text: string) => {
      const number = text === "" ? NaN : Number(text);
      return text === "" ? "none" : Number.isFinite(number) ? sayNumber(number, 6) : text.length > 40 ? `${text.slice(0, 39)}…` : text;
    };
    changed.push({ id, name, earlier: old, text: calculated ? "another formula" : withUnit(`${side(oldText)} → ${side(newText)}`, unit?.trim() ?? "") });
  }
  return changed;
}

/** Everything that was changed by hand between the two states, each with how to take it back. */
function changesBetween(before: NewsDiagram[], now: NewsDiagram[]) {
  const earlier = elementsOf(before);
  const later = elementsOf(now);
  const changes: Change[] = [];
  const added: NewsNode[] = [];
  const removed: NewsNode[] = [];
  const renamed: Notice[] = [];
  const relationships = { added: 0, removed: 0, changed: 0 };

  for (const [id, node] of Array.from(later)) {
    const old = earlier.get(id);
    if (!old) {
      added.push(node);
      changes.push({
        what: `${nameOf(node)} (${graphElementOf(node).type}) is new`,
        elementId: id,
        isValue: false,
        mark: { elementId: id, text: "new" },
        undo: (diagrams) =>
          diagrams.map((diagram) => ({
            ...diagram,
            nodes: diagram.nodes.filter((candidate) => candidate.id !== id),
            edges: diagram.edges.filter((edge) => edge.source !== id && edge.target !== id),
          })),
      });
      continue;
    }
    if (nameOf(old) !== nameOf(node)) renamed.push({ text: `${nameOf(old)} is now called ${nameOf(node)}`, elementId: id });
    for (const change of changedAttributes(graphElementOf(old).attributes, graphElementOf(node).attributes)) {
      changes.push({
        what: `${change.name} of ${nameOf(node)}: ${change.text}`,
        elementId: id,
        isValue: true,
        mark: { elementId: id, text: `${change.name} ${change.text}` },
        undo: (diagrams) =>
          diagrams.map((diagram) => ({
            ...diagram,
            nodes: diagram.nodes.map((candidate) => setData(candidate, id, (data) => ({ ...data, attributes: withAttribute(data.attributes, change.id, change.earlier) }))),
          })),
      });
    }
  }
  for (const [id, node] of Array.from(earlier)) {
    if (later.has(id)) continue;
    removed.push(node);
    changes.push({
      what: `${nameOf(node)} (${graphElementOf(node).type}) is gone`,
      elementId: id,
      isValue: false,
      undo: (diagrams) =>
        diagrams.map((diagram) => {
          const old = before.find((candidate) => candidate.id === diagram.id);
          const back = old?.nodes.find((candidate) => candidate.id === id);
          if (!old || !back) return diagram;
          const present = new Set([id, ...diagram.nodes.map((candidate) => candidate.id)]);
          const edges = old.edges.filter((edge) => (edge.source === id || edge.target === id) && present.has(edge.source) && present.has(edge.target));
          return { ...diagram, nodes: [...diagram.nodes, back], edges: [...diagram.edges, ...edges] };
        }),
    });
  }

  const earlierLinks = relationshipsOf(before);
  const laterLinks = relationshipsOf(now);
  const linkText = (edge: NewsEdge) => {
    const name = (id: string) => nameOf(later.get(id) ?? earlier.get(id)!);
    return `${name(edge.source)} → ${graphRelationshipOf(edge).name || "…"} → ${name(edge.target)}`;
  };
  for (const [key, edge] of Array.from(laterLinks)) {
    const old = earlierLinks.get(key);
    if (!old) {
      relationships.added += 1;
      // The relationships of a new element came with it.
      if (!earlier.has(edge.source) || !earlier.has(edge.target)) continue;
      changes.push({
        what: `${linkText(edge)} is new`,
        elementId: edge.source,
        isValue: false,
        undo: (diagrams) => diagrams.map((diagram) => ({ ...diagram, edges: diagram.edges.filter((candidate) => keyOfEdge(candidate) !== key) })),
      });
      continue;
    }
    const changed = changedAttributes(graphRelationshipOf(old).attributes ?? [], graphRelationshipOf(edge).attributes ?? []);
    const [oldLink, newLink] = [graphRelationshipOf(old), graphRelationshipOf(edge)];
    if (changed.length > 0 || oldLink.name !== newLink.name || oldLink.source !== newLink.source || oldLink.target !== newLink.target) relationships.changed += 1;
    for (const change of changed) {
      changes.push({
        what: `${change.name} on ${linkText(edge)}: ${change.text}`,
        elementId: edge.source,
        isValue: true,
        undo: (diagrams) =>
          diagrams.map((diagram) => ({
            ...diagram,
            edges: diagram.edges.map((candidate) => {
              if (keyOfEdge(candidate) !== key) return candidate;
              const data = recordOf(candidate.data);
              return { ...candidate, data: { ...data, attributes: withAttribute(data.attributes, change.id, change.earlier) } };
            }),
          })),
      });
    }
    if (oldLink.source !== newLink.source || oldLink.target !== newLink.target || oldLink.name !== newLink.name) {
      const known = later.has(old.source) && later.has(old.target);
      changes.push({
        what: `${linkText(old)} became ${linkText(edge)}`,
        elementId: edge.source,
        isValue: false,
        undo: (diagrams) =>
          known
            ? diagrams.map((diagram) => ({
                ...diagram,
                edges: diagram.edges.map((candidate) => (keyOfEdge(candidate) === key ? { ...candidate, source: old.source, target: old.target, data: old.data } : candidate)),
              }))
            : diagrams,
      });
    }
  }
  for (const [key, edge] of Array.from(earlierLinks)) {
    if (laterLinks.has(key)) continue;
    relationships.removed += 1;
    if (!later.has(edge.source) || !later.has(edge.target)) continue;
    changes.push({
      what: `${linkText(edge)} is gone`,
      elementId: edge.source,
      isValue: false,
      undo: (diagrams) =>
        diagrams.map((diagram) => {
          const old = before.find((candidate) => candidate.id === diagram.id);
          const present = new Set(diagram.nodes.map((node) => node.id));
          const back = (old?.edges ?? []).filter((candidate) => keyOfEdge(candidate) === key && present.has(candidate.source) && present.has(candidate.target));
          return back.length > 0 ? { ...diagram, edges: [...diagram.edges, ...back] } : diagram;
        }),
    });
  }
  return { changes, added, removed, renamed, relationships };
}

/* ---- reading one state ---- */

const OPERATORS = new Set(["less-than", "less-than-or-equal", "greater-than", "greater-than-or-equal"]);
const placeOf = (elementId: string, attributeId: string) => `${elementId}\u0000${attributeId}`;
const verdictOf = (ruleId: string, elementId: string) => `${ruleId}\u0000${elementId}`;

const attributeOfSide = (side: Expr | null | undefined, element: GraphElement): GraphAttribute | null => {
  if (!side || side.kind !== "reference") return null;
  try {
    return resolveAttributeReference(side.name, element.attributes);
  } catch {
    return null;
  }
};

/** Two sides a rule compares by size, on one element. */
interface Sides {
  rule: ModelRule;
  elementId: string;
  left: { attribute: GraphAttribute | null; value: number | null };
  right: { attribute: GraphAttribute | null; value: number | null };
}

class State {
  readonly graph: RelatedGraph;
  readonly calculator: RelatedCalculator;
  readonly verdicts = new Map<string, { rule: ModelRule; elementId: string }>();
  readonly elements: Map<string, GraphElement>;

  constructor(
    readonly diagrams: NewsDiagram[],
    link: LinkGraph,
  ) {
    this.graph = link(diagrams);
    this.calculator = new RelatedCalculator(this.graph);
    this.elements = new Map(this.graph.elements.map((element) => [element.id, element]));
    for (const diagram of diagrams) {
      const rules = new Map(diagram.rules.map((rule) => [rule.id, rule]));
      for (const result of evaluateModelRuleResults(diagram.rules, diagram.nodes, diagram.edges, this.graph)) {
        const rule = rules.get(result.ruleId);
        if (rule) this.verdicts.set(verdictOf(rule.id, result.nodeId), { rule, elementId: result.nodeId });
      }
    }
  }

  number(elementId: string, attributeId: string): number | null {
    try {
      const value = this.calculator.value(elementId, attributeId);
      return typeof value === "number" && Number.isFinite(value) ? value : null;
    } catch {
      return null;
    }
  }

  /** Why a value cannot be calculated. */
  problem(elementId: string, attributeId: string): string {
    return this.calculator.explain(elementId, attributeId).problem?.message ?? "";
  }

  /** The calculated numbers, by place. */
  numbers(): Map<string, Moved & { attributeId: string }> {
    const numbers = new Map<string, Moved & { attributeId: string }>();
    for (const element of this.graph.elements) {
      for (const attribute of element.attributes) {
        if (!isCalculatedAttribute(attribute)) continue;
        const now = this.number(element.id, attribute.id);
        numbers.set(placeOf(element.id, attribute.id), {
          elementId: element.id,
          element: element.name.trim() || "an unnamed element",
          attribute: attribute.name,
          attributeId: attribute.id,
          unit: attribute.unit?.trim() ?? "",
          before: null,
          now,
        });
      }
    }
    return numbers;
  }

  sides(rule: ModelRule, elementId: string): Sides | null {
    const stored = this.elements.get(elementId);
    if (!stored || rule.check) return null;
    let condition: Expr | null;
    try {
      condition = ruleConditionOf(rule);
    } catch {
      return null;
    }
    if (condition?.kind !== "compare" || !OPERATORS.has(condition.operator) || !condition.right) return null;
    const element = asRuleSeesIt(stored, rule.targetType, condition, this.graph);
    const side = (node: Expr) => {
      let value: unknown = null;
      try {
        value = this.calculator.evaluateFor(element, node);
      } catch {
        // No value: the rule cannot be measured here.
      }
      const number = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
      return { attribute: attributeOfSide(node, element), value: Number.isFinite(number) ? number : null };
    };
    return { rule, elementId, left: side(condition.left), right: side(condition.right) };
  }

  /** The places a value is calculated from, through any number of formulas. */
  behind(elementId: string, attributeId: string): Set<string> {
    const read = new Set<string>();
    const graph: RelatedGraph = {
      ...this.graph,
      elements: this.graph.elements.map((element) => ({
        ...element,
        attributes: element.attributes.map((attribute) => {
          const watched = { ...attribute };
          const key = isCalculatedAttribute(attribute) ? "formula" : "value";
          const stored = attribute[key];
          Object.defineProperty(watched, key, { enumerable: true, get: () => (read.add(placeOf(element.id, attribute.id)), stored) });
          return watched;
        }),
      })),
    };
    try {
      const calculator = new RelatedCalculator(graph);
      read.clear();
      calculator.value(elementId, attributeId);
    } catch {
      // What was read until then stands.
    }
    read.delete(placeOf(elementId, attributeId));
    return read;
  }
}

/* ---- the page ---- */

/** Several texts for one element become one: the first, and how many more. */
function onePerElement(marks: Story["marks"]): Story["marks"] {
  const texts = new Map<string, string[]>();
  for (const mark of marks) texts.set(mark.elementId, [...(texts.get(mark.elementId) ?? []), mark.text]);
  return Array.from(texts, ([elementId, [first, ...more]]) => ({ elementId, text: more.length > 0 ? `${first}, ${more.length} more` : first }));
}

const emptyStory = () => ({ limit: null, causes: [], moreCauses: 0, together: null, way: [], also: [], viewId: null, marks: [] }) satisfies Partial<Story>;

type Target = { elementId: string; attributeId: string | null; verdict: string | null; heldNow: boolean };

interface Draft {
  story: Story;
  score: number;
  target: Target;
  behind: Set<string>;
}

export function modelNews(before: NewsDiagram[], now: NewsDiagram[], link: LinkGraph): ModelNews {
  const earlier = new State(before, link);
  const later = new State(now, link);
  const { changes, added, removed, renamed, relationships } = changesBetween(before, now);

  const viewOf: Record<string, number> = {};
  for (const diagram of now) for (const node of diagram.nodes) viewOf[node.id] ??= diagram.id;

  // The calculated numbers that moved.
  const old = earlier.numbers();
  const moved = new Map<string, Moved & { attributeId: string }>();
  for (const [place, number] of Array.from(later.numbers())) {
    if (!earlier.elements.has(number.elementId)) continue;
    const was = old.get(place)?.now ?? null;
    if (was === number.now || (was !== null && number.now !== null && same(was, number.now))) continue;
    moved.set(place, { ...number, before: was });
  }

  const drafts: Draft[] = [];

  // Rules that turned.
  const turned = (from: State, to: State) => Array.from(from.verdicts).filter(([key, { elementId }]) => !to.verdicts.has(key) && later.elements.has(elementId));
  const ruleDrafts = [
    ...turned(later, earlier).map(([key, verdict]) => ({ key, ...verdict, on: true })),
    ...turned(earlier, later).map(([key, verdict]) => ({ key, ...verdict, on: false })),
  ];
  for (const { key, rule, elementId, on } of ruleDrafts) {
    // A rule that was changed or deleted is no news about the model.
    if (!on && !now.some((diagram) => diagram.rules.some((candidate) => candidate.id === rule.id))) continue;
    const element = later.elements.get(elementId)!;
    const name = element.name.trim() || "an unnamed element";
    const isNew = !earlier.elements.has(elementId);
    const kind = on ? (rule.outcome?.kind === "tag" ? "tag" : "issue") : "solved";
    const current = later.sides(rule, elementId);
    const was = isNew ? null : earlier.sides(rule, elementId);
    const { attribute } = current?.left ?? { attribute: null };
    const unit = attribute?.unit?.trim() || current?.right.attribute?.unit?.trim() || "";
    const subject: Moved | null =
      attribute && current && current.left.value !== null
        ? { elementId, element: name, attribute: attribute.name, unit, before: was?.left.value ?? null, now: current.left.value }
        : null;
    const limit = current?.right.value ?? null;
    const measured = subject && limit !== null;
    const stands = measured ? withUnit(sayNumber(subject.now!, decimalsFor(subject.now! - limit)), unit) : "";
    const leftMoved = subject?.before != null && !same(subject.before, subject.now!);
    const verb = leftMoved ? "now at" : "at";
    const limitText = measured
      ? `${current!.right.attribute ? `${capital(current!.right.attribute.name)} is` : "The limit is"} ${withUnit(sayNumber(limit), unit)}${
          was?.right.value != null && !same(was.right.value, limit) ? `, and was ${sayNumber(was.right.value)}` : ""
        }.`
      : "";
    const tagged = rule.outcome?.kind === "tag" ? ` It is ${on ? "now" : "no longer"} marked ${quoted(rule.outcome.label)}.` : "";
    const severe = rule.outcome?.kind === "issue" && rule.outcome.severity === "error";
    drafts.push({
      score: kind === "issue" ? (severe ? 130 : 120) : kind === "solved" ? (rule.outcome?.kind === "tag" ? 65 : 100) : 70,
      target: { elementId, attributeId: subject ? attribute!.id : null, verdict: key, heldNow: on },
      behind: subject && isCalculatedAttribute(attribute!) ? later.behind(elementId, attribute!.id) : new Set(),
      story: {
        ...emptyStory(),
        id: `${kind}:${key}`,
        kind,
        kicker: `${kind === "issue" ? "New issue" : kind === "solved" ? "Solved" : "New mark"} · ${name}${isNew ? ", new in the model" : ""}`,
        headline: measured
          ? on
            ? `${rule.name}: ${subject.attribute} ${verb} ${stands}`
            : `${quoted(rule.name)} is over: ${subject.attribute} ${verb} ${stands}`
          : on
            ? `${rule.name}: ${name}`
            : `${quoted(rule.name)} is over for ${name}`,
        deck: `${leftMoved ? `It was ${withUnit(sayNumber(subject.before!, decimalsFor(subject.now! - subject.before!)), unit)}. ` : ""}${limitText}${tagged}`.trim(),
        elementId,
        subject: leftMoved ? subject : null,
        limit,
      },
    });
  }
  drafts.sort((a, b) => b.score - a.score);
  // Two rules that turned on one number are one story.
  for (let index = 0; index < drafts.length; index++) {
    const { target, story } = drafts[index];
    if (target.attributeId === null || !story.subject) continue;
    for (let other = drafts.length - 1; other > index; other--) {
      const twin = drafts[other];
      if (twin.target.attributeId !== target.attributeId || twin.target.elementId !== target.elementId) continue;
      const rule = (twin.story.kind === "solved" ? earlier : later).verdicts.get(twin.target.verdict!)!.rule;
      story.also.push(`${quoted(rule.name)} ${twin.story.kind === "solved" ? "is over" : "holds now"} too.`);
      drafts.splice(other, 1);
    }
  }

  // Numbers that moved and that no other moved number, and no story, is made of.
  const covered = new Set(drafts.flatMap((draft) => [...Array.from(draft.behind), ...(draft.target.attributeId ? [placeOf(draft.target.elementId, draft.target.attributeId)] : [])]));
  const behindOf = new Map(Array.from(moved).map(([place, move]) => [place, later.behind(move.elementId, move.attributeId)] as const));
  const inside = new Set(Array.from(behindOf.values()).flatMap((places) => Array.from(places)));
  // A number that got lost, or came to be. The ones that only follow from another lost one are not told.
  for (const [place, move] of Array.from(moved)) {
    if ((move.before === null) === (move.now === null)) continue;
    const follows = Array.from(behindOf.get(place)!).some((other) => {
      const source = moved.get(other);
      return source && (source.before === null) === (move.before === null) && (source.now === null) === (move.now === null);
    });
    if (follows || covered.has(place)) continue;
    const lost = move.now === null;
    drafts.push({
      score: lost ? 110 : 45,
      target: { elementId: move.elementId, attributeId: move.attributeId, verdict: null, heldNow: false },
      behind: behindOf.get(place)!,
      story: {
        ...emptyStory(),
        id: `number:${place}`,
        kind: lost ? "lost" : "number",
        kicker: `${lost ? "Value lost · " : ""}${move.element}`,
        headline: lost ? `${capital(move.attribute)} can no longer be calculated` : `${capital(move.attribute)} has a value: ${withUnit(sayNumber(move.now!), move.unit)}`,
        deck: lost ? `It was ${withUnit(sayNumber(move.before!), move.unit)}. ${later.problem(move.elementId, move.attributeId)}`.trim() : "There was none before.",
        elementId: move.elementId,
        subject: move,
      },
    });
  }
  const tips = Array.from(moved).filter(([place, move]) => !covered.has(place) && !inside.has(place) && move.now !== null && move.before !== null);
  for (const [place, move] of tips) {
    const size = sizeOf(move);
    // A tremor is for the table, unless it is all there is.
    if (size < WORTH_A_STORY && (ruleDrafts.length > 0 || tips.some(([, other]) => sizeOf(other) >= WORTH_A_STORY))) continue;
    const decimals = decimalsFor(move.now! - move.before!);
    drafts.push({
      // A large move of a number that much stands behind; never above a rule that turned.
      score: Math.min(60, 20 * Math.sqrt(size) * Math.log2(2 + behindOf.get(place)!.size)),
      target: { elementId: move.elementId, attributeId: move.attributeId, verdict: null, heldNow: false },
      behind: behindOf.get(place)!,
      story: {
        ...emptyStory(),
        id: `number:${place}`,
        kind: "number",
        kicker: move.element,
        headline: `${capital(move.attribute)} ${sayChange(move)} to ${withUnit(sayNumber(move.now!, decimals), move.unit)}`,
        deck: `It was ${withUnit(sayNumber(move.before!, decimals), move.unit)}.`,
        elementId: move.elementId,
        subject: move,
      },
    });
  }
  drafts.sort((a, b) => b.score - a.score);
  const told = drafts.slice(0, MOST_STORIES);

  // Why: each change taken back alone.
  const tried = changes.length <= MOST_TRIED;
  const withoutEffect: Notice[] = [];
  if (tried) {
    const numbersNow = later.numbers();
    for (const change of changes) {
      const without = new State(change.undo(now), link);
      let felt = false;
      for (const { story, target } of told) {
        const number = target.attributeId === null || !story.subject ? null : without.number(target.elementId, target.attributeId);
        const present = story.subject?.now ?? null;
        const effect = number === null || present === null || same(number, present) ? null : present - number;
        // It turned the rule, or it is why there is a value now, or why there is none.
        const decides =
          target.verdict !== null
            ? without.verdicts.has(target.verdict) !== target.heldNow
            : target.attributeId !== null && (present === null) !== (without.number(target.elementId, target.attributeId) === null);
        if (effect === null && !decides) continue;
        felt = true;
        story.causes.push({ what: change.what, elementId: change.elementId, effect, decides });
        if (change.mark && change.mark.elementId !== story.elementId) story.marks.push(change.mark);
      }
      if (felt || !change.isValue) continue;
      const numbers = without.numbers();
      const unmoved =
        Array.from(numbersNow).every(([place, { now: value }]) => {
          const other = numbers.get(place)?.now ?? null;
          return other === value || (other !== null && value !== null && same(other, value));
        }) &&
        without.verdicts.size === later.verdicts.size &&
        Array.from(without.verdicts.keys()).every((key) => later.verdicts.has(key));
      if (unmoved) withoutEffect.push({ text: change.what, elementId: change.elementId });
    }
  }

  // A sum that only passes on a rule's number, moved by nothing else, is told with it.
  for (const lead of told.filter((draft) => draft.target.verdict !== null && draft.target.attributeId !== null && draft.story.subject)) {
    const place = placeOf(lead.target.elementId, lead.target.attributeId!);
    const reasons = new Set(lead.story.causes.map((cause) => cause.what));
    for (let index = told.length - 1; index >= 0; index--) {
      const { story, target, behind } = told[index];
      if (story.kind !== "number" || target.verdict !== null || !behind.has(place) || story.causes.some((cause) => !reasons.has(cause.what))) continue;
      lead.story.also.push(`With it, ${story.subject!.attribute} of ${story.subject!.element} moved: ${sayMove(story.subject!)}.`);
      told.splice(index, 1);
    }
  }

  for (const { story, behind } of told) {
    const total = story.subject?.before != null && story.subject.now !== null ? story.subject.now - story.subject.before : null;
    story.causes.sort((a, b) => Math.abs(b.effect ?? 0) - Math.abs(a.effect ?? 0) || Number(b.decides) - Number(a.decides));
    if (total !== null && story.causes.length > 0) {
      const rest = total - story.causes.reduce((sum, cause) => sum + (cause.effect ?? 0), 0);
      if (Math.abs(rest) > Math.abs(total) * 0.05) story.together = rest;
    }
    const way = Array.from(moved).filter(([place]) => behind.has(place)).map(([, move]) => move);
    const near = (move: Moved) => (move.elementId === story.elementId ? 0 : 1);
    story.way = way.sort((a, b) => near(a) - near(b) || sizeOf(b) - sizeOf(a)).slice(0, 4);
    if (story.subject) story.marks.unshift({ elementId: story.elementId, text: `${story.subject.attribute} ${sayMove(story.subject)}` });
    story.marks.push(...story.way.filter((move) => !story.marks.some((mark) => mark.elementId === move.elementId)).map((move) => ({ elementId: move.elementId, text: `${move.attribute} ${sayMove(move)}` })));
    story.marks = onePerElement(story.marks);
    const wanted = new Set([...story.marks.map((mark) => mark.elementId), ...story.causes.map((cause) => cause.elementId)]);
    const shows = (diagram: NewsDiagram) => diagram.nodes.filter((node) => wanted.has(node.id)).length + (diagram.nodes.some((node) => node.id === story.elementId) ? 0.5 : 0);
    const best = [...now].sort((a, b) => shows(b) - shows(a))[0];
    story.viewId = best && shows(best) > 0 ? best.id : (viewOf[story.elementId] ?? null);
    story.moreCauses = Math.max(0, story.causes.length - MOST_CAUSES);
    story.causes = story.causes.slice(0, MOST_CAUSES);
  }

  // Not reported yet, but close: within a tenth of the limit and nearer than before.
  const close: Notice[] = [];
  const looked = new Set<string>();
  for (const diagram of now) {
    for (const rule of diagram.rules) {
      if (!rule.enabled || !rule.outcome) continue;
      for (const { id } of diagram.nodes) {
        const key = verdictOf(rule.id, id);
        const element = later.elements.get(id);
        if (!element || looked.has(key) || later.verdicts.has(key) || !earlier.elements.has(id)) continue;
        looked.add(key);
        if (!isOfTargetType(element, rule.targetType ?? "all", later.graph.typeParents, later.graph.typeNames)) continue;
        const [current, was] = [later.sides(rule, id), earlier.sides(rule, id)];
        if (!current?.left.attribute || current.left.value === null || !current.right.value || was?.left.value == null || was.right.value === null) continue;
        const gap = Math.abs(current.left.value - current.right.value);
        if (earlier.verdicts.has(key) || gap >= Math.abs(was.left.value - was.right.value) || gap > Math.abs(current.right.value) / 10) continue;
        const unit = current.left.attribute.unit?.trim() ?? "";
        close.push({
          text: `${rule.name}, ${element.name}: ${current.left.attribute.name} is ${withUnit(sayNumber(current.left.value), unit)}, the limit ${withUnit(sayNumber(current.right.value), unit)}`,
          elementId: id,
        });
      }
    }
  }

  const byType = (nodes: NewsNode[], verb: (many: boolean) => string): Notice[] => {
    const types = new Map<string, NewsNode[]>();
    for (const node of nodes) types.set(graphElementOf(node).type, [...(types.get(graphElementOf(node).type) ?? []), node]);
    return Array.from(types)
      .sort((a, b) => b[1].length - a[1].length)
      .map(([type, members]) => ({ text: `${sayList(members.map(nameOf))} (${type}) ${verb(members.length > 1)}`, elementId: members[0].id }));
  };
  const issues = (state: State) => Array.from(state.verdicts).filter(([, { rule }]) => rule.outcome?.kind !== "tag");

  return {
    stories: told.map(({ story }) => story),
    numbers: Array.from(moved.values(), ({ attributeId: _attributeId, ...move }) => move).sort((a, b) => sizeOf(b) - sizeOf(a)),
    close,
    stillOpen: issues(later)
      .filter(([key]) => earlier.verdicts.has(key))
      .map(([, { rule, elementId }]) => ({ text: `${rule.name}: ${later.elements.get(elementId)!.name}`, elementId })),
    arrivals: byType(added, (many) => (many ? "are new" : "is new")),
    departures: byType(removed, (many) => (many ? "have left" : "has left")).map(({ text }) => ({ text })),
    renamed,
    withoutEffect,
    relationships,
    changes: changes.length + renamed.length,
    tried,
    openIssues: { before: issues(earlier).length, now: issues(later).length },
    viewOf,
  };
}

const sizeOf = ({ before, now }: Moved) => (before === null || now === null ? 0 : Math.abs(now - before) / Math.max(Math.abs(now), Math.abs(before)));

/** The page as a text, to send to somebody. */
export function newsAsText(name: string, since: string, news: ModelNews): string {
  const lines = [`${name}: what is new since ${since}`, ""];
  for (const story of news.stories) {
    lines.push(`${story.headline}`, `  ${story.kicker}. ${story.deck}`.trimEnd());
    for (const cause of story.causes) lines.push(`  - ${cause.what}${sayEffect(story, cause)}`);
    lines.push("");
  }
  const section = (title: string, notices: Notice[]) => {
    if (notices.length > 0) lines.push(title, ...notices.map(({ text }) => `  - ${text}`), "");
  };
  section("In the model", [...news.arrivals, ...news.departures, ...news.renamed]);
  section("Close to a limit", news.close);
  section("Changed, and nothing took notice", news.withoutEffect);
  section("Still open", news.stillOpen);
  return lines.join("\n").trimEnd() + "\n";
}

/** What a cause did, in words: " (+11 of +11 points)". */
export function sayEffect(story: Pick<Story, "subject">, cause: Cause): string {
  const { subject } = story;
  if (cause.effect === null || !subject || subject.before === null || subject.now === null) return cause.decides ? " (without it, this would not have happened)" : "";
  const total = subject.now - subject.before;
  const decimals = Math.max(decimalsFor(total), 0);
  const signed = (value: number) => `${value > 0 ? "+" : "−"}${sayNumber(Math.abs(value), decimals)}`;
  const unit = subject.unit === "%" ? "points" : subject.unit;
  return ` (${withUnit(`${signed(cause.effect)} of ${signed(total)}`, unit)})`;
}
