/**
 * "Take it away" (an experiment): what a model would be without one of its
 * elements, or without several. The elements and their relationships are left
 * out, everything is calculated and every rule is read again, and the two
 * states are compared:
 *
 * - issues that rules report now, and issues that are gone;
 * - calculated numbers that are lost, and numbers that moved;
 * - elements that no longer hang together with the rest.
 *
 * Tried with every element, this sorts a model into what it objects to, what
 * it feels, what only falls apart in the picture, and what it does not notice.
 * Nothing here is written.
 */
import type { ModelRule } from "./contracts";
import { evaluateModelRuleResults, type RuleEdge, type RuleNode } from "./model-rules";
import { isCalculatedAttribute, RelatedCalculator, type RelatedGraph } from "./related-formula";

export interface WithoutDiagram {
  id: number;
  nodes: RuleNode[];
  edges: RuleEdge[];
  /** The rules that look at its elements. */
  rules: ModelRule[];
}

export interface WithoutModel {
  /** The whole model, linked to its metamodels. */
  graph: RelatedGraph;
  diagrams: WithoutDiagram[];
}

/** From "a rule or a number breaks" down to "nothing happens". */
export type Reaction = "objects" | "feels" | "splits" | "silent";
export const REACTIONS: Reaction[] = ["objects", "feels", "splits", "silent"];

export interface MovedNumber {
  elementId: string;
  element: string;
  attribute: string;
  unit: string;
  before: number;
  /** Null: it can no longer be calculated. */
  now: number | null;
}

export interface RuleTurn {
  elementId: string;
  text: string;
}

export interface Fall {
  reaction: Reaction;
  /** Issues the rules report only now. */
  came: RuleTurn[];
  /** Issues that are gone, on elements that are still there and still calculated. */
  went: RuleTurn[];
  lost: MovedNumber[];
  /** The largest move first. */
  moved: MovedNumber[];
  cutOff: string[];
}

export interface Tried {
  elementId: string;
  reaction: Reaction;
  came: number;
  went: number;
  lost: number;
  moved: number;
  cutOff: number;
  /** The one thing to say about it. */
  says: string;
}

const same = (a: number, b: number) => a === b || Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b));
const placeOf = (elementId: string, attributeId: string) => `${elementId}\u0000${attributeId}`;
/** How far a number moved, as a share of the larger of the two. */
export const moveOf = ({ before, now }: Pick<MovedNumber, "before" | "now">) =>
  now === null ? 1 : same(before, now) ? 0 : Math.abs(now - before) / Math.max(Math.abs(before), Math.abs(now));

/** Digits that let the difference of two numbers show. */
export function sayMoved({ before, now, unit }: Pick<MovedNumber, "before" | "now" | "unit">): string {
  const difference = now === null ? 0 : Math.abs(now - before);
  const digits = difference > 0 ? Math.min(6, Math.max(0, 1 - Math.floor(Math.log10(difference)))) : 2;
  const say = (value: number) => value.toLocaleString("en-GB", { maximumFractionDigits: digits });
  return `${say(before)} → ${now === null ? "no value" : say(now)}${unit && now !== null ? ` ${unit}` : ""}`;
}

/** The model with some of its elements, and their relationships, left out. */
export function leaveOut(model: WithoutModel, out: ReadonlySet<string>): WithoutModel {
  if (out.size === 0) return model;
  const stays = (link: { source: string; target: string }) => !out.has(link.source) && !out.has(link.target);
  return {
    graph: { ...model.graph, elements: model.graph.elements.filter((element) => !out.has(element.id)), relationships: model.graph.relationships.filter(stays) },
    diagrams: model.diagrams.map((diagram) => ({ ...diagram, nodes: diagram.nodes.filter((node) => !out.has(node.id)), edges: diagram.edges.filter(stays) })),
  };
}

interface State {
  model: WithoutModel;
  numbers: Map<string, Omit<MovedNumber, "before" | "now"> & { value: number | null }>;
  issues: Map<string, RuleTurn>;
}

function read(model: WithoutModel): State {
  const calculator = new RelatedCalculator(model.graph);
  const numbers: State["numbers"] = new Map();
  for (const element of model.graph.elements) {
    for (const attribute of element.attributes) {
      if (!isCalculatedAttribute(attribute)) continue;
      let value: unknown = null;
      try {
        value = calculator.value(element.id, attribute.id);
      } catch {
        // A loop, or something it needs is missing: no number.
      }
      numbers.set(placeOf(element.id, attribute.id), {
        elementId: element.id,
        element: element.name.trim() || "(no name)",
        attribute: attribute.name,
        unit: attribute.unit?.trim() ?? "",
        value: typeof value === "number" && Number.isFinite(value) ? value : null,
      });
    }
  }
  const issues: State["issues"] = new Map();
  for (const diagram of model.diagrams) {
    for (const result of evaluateModelRuleResults(diagram.rules, diagram.nodes, diagram.edges, model.graph)) {
      if (result.outcome.kind !== "issue") continue;
      issues.set(placeOf(result.nodeId, result.ruleId), { elementId: result.nodeId, text: `${result.ruleName} (${result.nodeLabel})` });
    }
  }
  return { model, numbers, issues };
}

/** The connected pieces of a graph, the largest first. */
export function piecesOf(graph: Pick<RelatedGraph, "elements" | "relationships">): string[][] {
  const next = new Map<string, string[]>(graph.elements.map((element) => [element.id, []]));
  for (const { source, target } of graph.relationships) {
    if (!next.has(source) || !next.has(target)) continue;
    next.get(source)!.push(target);
    next.get(target)!.push(source);
  }
  const seen = new Set<string>();
  const pieces: string[][] = [];
  for (const { id } of graph.elements) {
    if (seen.has(id)) continue;
    seen.add(id);
    const piece = [id];
    for (let at = 0; at < piece.length; at += 1) {
      for (const other of next.get(piece[at])!) {
        if (seen.has(other)) continue;
        seen.add(other);
        piece.push(other);
      }
    }
    pieces.push(piece);
  }
  return pieces.sort((a, b) => b.length - a.length);
}

/** Elements that hung together with others before, and now are not in the largest rest of that piece. */
function cutOffBetween(before: string[][], now: string[][], out: ReadonlySet<string>): string[] {
  const pieceOf = new Map(before.flatMap((piece, index) => piece.map((id) => [id, index] as const)));
  const touched = new Set(Array.from(out, (id) => pieceOf.get(id)));
  const kept = new Set<number>();
  const cut: string[] = [];
  for (const piece of now) {
    const from = pieceOf.get(piece[0])!;
    if (!touched.has(from)) continue;
    if (kept.has(from)) cut.push(...piece);
    else kept.add(from);
  }
  return cut;
}

function compare(before: State, piecesBefore: string[][], now: State, out: ReadonlySet<string>): Fall {
  const lost: MovedNumber[] = [];
  const moved: MovedNumber[] = [];
  now.numbers.forEach(({ value, ...place }, key) => {
    const earlier = before.numbers.get(key)?.value ?? null;
    if (earlier === null) return;
    if (value === null) lost.push({ ...place, before: earlier, now: null });
    else if (!same(earlier, value)) moved.push({ ...place, before: earlier, now: value });
  });
  // Of two that moved as far, the larger number: a total rather than a part of it.
  moved.sort((a, b) => moveOf(b) - moveOf(a) || Math.abs(b.before) - Math.abs(a.before));
  const came = Array.from(now.issues).flatMap(([key, turn]) => (before.issues.has(key) ? [] : [turn]));
  // A rule on an element that lost a number has not been solved: it can no longer be read.
  const unsure = new Set(lost.map((number) => number.elementId));
  const went = Array.from(before.issues).flatMap(([key, turn]) => (now.issues.has(key) || out.has(turn.elementId) || unsure.has(turn.elementId) ? [] : [turn]));
  const cutOff = cutOffBetween(piecesBefore, piecesOf(now.model.graph), out);
  const reaction: Reaction = came.length + lost.length > 0 ? "objects" : moved.length + went.length > 0 ? "feels" : cutOff.length > 0 ? "splits" : "silent";
  return { reaction, came, went, lost, moved, cutOff };
}

const others = (count: number) => (count > 0 ? `, and ${count} more` : "");

function sayFall(fall: Fall): string {
  if (fall.came.length > 0) return `New issue: ${fall.came[0].text}${others(fall.came.length - 1)}`;
  if (fall.lost.length > 0) return `No value any more: ${fall.lost[0].attribute} of ${fall.lost[0].element}${others(fall.lost.length - 1)}`;
  if (fall.went.length > 0) return `An issue is gone: ${fall.went[0].text}${others(fall.went.length - 1)}`;
  if (fall.moved.length > 0) return `${fall.moved[0].attribute} of ${fall.moved[0].element} ${sayMoved(fall.moved[0])}`;
  if (fall.cutOff.length > 0) return `${fall.cutOff.length} ${fall.cutOff.length === 1 ? "element is" : "elements are"} cut off`;
  return "Nothing happens";
}

const weightOf = (fall: Fall) => [REACTIONS.length - REACTIONS.indexOf(fall.reaction), fall.came.length * 3 + fall.lost.length, fall.moved.length > 0 ? moveOf(fall.moved[0]) : 0, fall.moved.length, fall.cutOff.length];

/** What the model looks like without these elements, compared with the whole model. */
export function fallWithout(model: WithoutModel, out: ReadonlySet<string>): Fall {
  return compare(read(model), piecesOf(model.graph), read(leaveOut(model, out)), out);
}

/**
 * Every element taken away alone, from the model as it is without `out`; what
 * the model reacts to most comes first. Stops when the time is up: the
 * elements not reached are counted.
 */
export function tryEach(model: WithoutModel, out: ReadonlySet<string>, timeMs = Infinity): { tried: Tried[]; notReached: number } {
  const base = leaveOut(model, out);
  const before = read(base);
  const pieces = piecesOf(base.graph);
  const until = Date.now() + timeMs;
  const found: Array<{ tried: Tried; weight: number[] }> = [];
  for (const { id } of base.graph.elements) {
    if (Date.now() > until) break;
    const alone = new Set([id]);
    const fall = compare(before, pieces, read(leaveOut(base, alone)), alone);
    found.push({
      weight: weightOf(fall),
      tried: { elementId: id, reaction: fall.reaction, came: fall.came.length, went: fall.went.length, lost: fall.lost.length, moved: fall.moved.length, cutOff: fall.cutOff.length, says: sayFall(fall) },
    });
  }
  found.sort((a, b) => {
    const at = a.weight.findIndex((value, index) => value !== b.weight[index]);
    return at < 0 ? 0 : b.weight[at] - a.weight[at];
  });
  return { tried: found.map((entry) => entry.tried), notReached: base.graph.elements.length - found.length };
}
