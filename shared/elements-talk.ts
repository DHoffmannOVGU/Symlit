/**
 * The elements talk (an experiment). A change to a number travels through a
 * model along its formulas, and all anybody sees of it is that some numbers
 * are different. Here the elements tell it themselves, one after the other:
 * who is told something, who hears it from whom, what it does to them, and
 * who stands right beside and has nothing to say.
 *
 * - `listenTo` calculates a model and notes who reads what while it does. The
 *   calculator is watched, not changed: a formula is never read here.
 * - `conversationOf` compares two states and puts what changed in the order
 *   it was heard in.
 * - `aboutOf` is what an element can say of itself when it is asked.
 *
 * Nothing is written. The words are in client/src/components/talk/words.ts.
 */
import type { ModelRule } from "./contracts";
import type { Expr } from "./expression";
import { formatCalculatedValue, isCalculatedAttribute, isOfTargetType, RelatedCalculator, type GraphAttribute, type GraphElement, type RelatedGraph } from "./related-formula";
import { asRuleSeesIt, ruleConditionOf, ruleHolds } from "./rule-evaluation";

/** A graph as it travels to the browser: maps and sets as lists. */
export interface GraphOnTheWire extends Omit<RelatedGraph, "typeParents" | "generalizations" | "typeNames"> {
  typeParents: Array<[string, string[]]>;
  generalizations: Array<[string, string[]]>;
  typeNames: Array<[string, string]>;
}

/** The rules that look at a set of elements: a diagram's own rules at its elements, a metamodel's at all. */
export interface RuleScope {
  rules: ModelRule[];
  elementIds: string[];
}

export interface TalkModel {
  graph: GraphOnTheWire;
  looks: Record<string, { icon?: string; color?: string }>;
  diagrams: Array<{ id: number; name: string; elementIds: string[] }>;
  scopes: RuleScope[];
}

const pairs = (parents: RelatedGraph["typeParents"]) => Array.from(parents ?? []).map(([id, above]): [string, string[]] => [id, Array.from(above)]);
const sets = (listed: Array<[string, string[]]>) => new Map(listed.map(([id, above]) => [id, new Set(above)]));

export function packGraph(graph: RelatedGraph): GraphOnTheWire {
  return { ...graph, typeParents: pairs(graph.typeParents), generalizations: pairs(graph.generalizations), typeNames: Array.from(graph.typeNames ?? []) };
}

export function unpackGraph(graph: GraphOnTheWire): RelatedGraph {
  return { ...graph, typeParents: sets(graph.typeParents), generalizations: sets(graph.generalizations), typeNames: new Map(graph.typeNames) };
}

/* ---- listening ---- */

/** One thing an element can say: a value (its attribute's id), or that a rule holds for it. */
export type Key = string;
export const keyOf = (elementId: string, id: string): Key => `${elementId}\t${id}`;
export const elementOf = (key: Key) => key.slice(0, key.indexOf("\t"));
const RULE = "rule:";
/** Values on relationships are read as well, but nobody can be told one here. */
const LINK = "link:";

/** The entered values said to be different, by key. */
export type Said = Record<Key, string>;

export interface Value {
  key: Key;
  elementId: string;
  name: string;
  unit: string;
  type: string;
  text: string;
  calculated: boolean;
  options?: string[];
}

export interface Verdict {
  key: Key;
  elementId: string;
  rule: string;
  /** An issue, or a tag the element wears. */
  kind: "issue" | "tag";
  message?: string;
}

export interface Heard {
  values: Map<Key, Value>;
  /** The rules that hold. */
  verdicts: Map<Key, Verdict>;
  /** What each calculated value, and each rule on an element, was worked out from: one step back. */
  reads: Map<Key, Set<Key>>;
}

/** The two private things of the calculator that are watched. */
interface Watched {
  attributeValue: (element: GraphElement, attribute: GraphAttribute) => unknown;
  stack: Array<{ key: string; place: { elementId: string; attributeId: string } }>;
}

const plain = (value: unknown) => (typeof value === "string" ? value.trim() : typeof value === "number" || typeof value === "boolean" ? String(value) : Array.isArray(value) ? value.join(", ") : "");

export function listenTo(source: RelatedGraph, scopes: readonly RuleScope[], said: Said = {}): Heard {
  const reads: Heard["reads"] = new Map();
  let asking: Key | null = null;
  let watched: Watched | null = null;
  const heard = (key: Key) => {
    const place = watched?.stack[watched.stack.length - 1]?.place;
    const reader = place ? keyOf(place.elementId, place.attributeId) : asking;
    if (reader === null || reader === key) return;
    const known = reads.get(reader);
    if (known) known.add(key);
    else reads.set(reader, new Set([key]));
  };
  /** The same attribute, that reports being read. */
  const reporting = (holderId: string, attribute: GraphAttribute): GraphAttribute => {
    if (isCalculatedAttribute(attribute)) return attribute;
    const key = keyOf(holderId, attribute.id);
    const value = said[key] ?? attribute.value;
    return Object.defineProperty({ ...attribute }, "value", { enumerable: true, get: () => (heard(key), value) });
  };
  const graph: RelatedGraph = {
    ...source,
    elements: source.elements.map((element) => ({ ...element, attributes: element.attributes.map((attribute) => reporting(element.id, attribute)) })),
    relationships: source.relationships.map((relationship, index) =>
      relationship.attributes ? { ...relationship, attributes: relationship.attributes.map((attribute) => reporting(`${LINK}${index}`, attribute)) } : relationship,
    ),
  };
  const calculator = new RelatedCalculator(graph);
  watched = calculator as unknown as Watched;
  const inside = watched.attributeValue.bind(calculator);
  watched.attributeValue = (element, attribute) => {
    if (isCalculatedAttribute(attribute)) heard(keyOf(element.id, attribute.id));
    return inside(element, attribute);
  };

  const values: Heard["values"] = new Map();
  for (const element of graph.elements) {
    for (const attribute of element.attributes) {
      // One value for each entry of a list is not one thing to say.
      if (attribute.per) continue;
      const calculated = isCalculatedAttribute(attribute);
      const { options } = attribute as { options?: unknown };
      const key = keyOf(element.id, attribute.id);
      values.set(key, {
        key,
        elementId: element.id,
        name: attribute.name.trim(),
        unit: attribute.unit?.trim() ?? "",
        type: attribute.type ?? "",
        text: calculated ? textOf(calculator, element.id, attribute.id) : plain(attribute.value),
        calculated,
        ...(Array.isArray(options) ? { options: options.map(String) } : {}),
      });
    }
  }

  const verdicts: Heard["verdicts"] = new Map();
  for (const { rules, elementIds } of scopes) {
    for (const rule of rules) {
      if (!rule.enabled || rule.check || !rule.outcome) continue;
      let condition: Expr | null;
      try {
        condition = ruleConditionOf(rule);
      } catch {
        continue;
      }
      for (const elementId of elementIds) {
        const element = calculator.element(elementId);
        const key = keyOf(elementId, `${RULE}${rule.id}`);
        if (!element || reads.has(key) || !isOfTargetType(element, rule.targetType ?? "all", graph.typeParents, graph.typeNames)) continue;
        try {
          const seen = asRuleSeesIt(element, rule.targetType, condition, graph);
          asking = key;
          if (ruleHolds(condition, seen, calculator)) {
            const { outcome } = rule;
            verdicts.set(key, { key, elementId, rule: outcome.kind === "tag" ? outcome.label : rule.name, kind: outcome.kind, ...(outcome.kind === "issue" && outcome.message ? { message: outcome.message } : {}) });
          }
        } catch {
          // A rule that cannot be read says nothing here; Validate says why.
        } finally {
          asking = null;
        }
      }
    }
  }
  return { values, verdicts, reads };
}

function textOf(calculator: RelatedCalculator, elementId: string, attributeId: string): string {
  try {
    const value = calculator.value(elementId, attributeId);
    return value === null || value === undefined ? "" : formatCalculatedValue(value).trim();
  } catch {
    return "";
  }
}

/* ---- the conversation ---- */

export interface Line {
  elementId: string;
  name: string;
  unit: string;
  before: string;
  after: string;
}

/** What one element says, or several of a type that have the same to say. */
export interface Speech {
  speakers: string[];
  /** Whom they heard it from; themselves left out. */
  from: string[];
  /** The values that changed: of each speaker, one speaker after the other. */
  lines: Line[];
  /** Rules that hold now and did not, and the other way round: the same for all speakers. */
  starts: Verdict[];
  stops: Verdict[];
}

export interface Silent {
  elementId: string;
  /** "mute": it calculates nothing and no rule looks at it. "elsewhere": it does, but from other things. "unmoved": it heard it, and it changes nothing. */
  why: "mute" | "elsewhere" | "unmoved";
}

export interface Conversation {
  speeches: Speech[];
  /** The elements right beside the ones that were told something, that did not speak. */
  silent: Silent[];
}

const DATE = /^\d{4}-\d{2}-\d{2}/;
function differs(before: string, after: string): boolean {
  if (before === after) return false;
  const [a, b] = [Number(before), Number(after)];
  if (before === "" || after === "" || DATE.test(before) || Number.isNaN(a) || Number.isNaN(b)) return true;
  // The last digits of a loop's solution are not worth a word.
  return Math.abs(a - b) > 1e-9 * Math.max(Math.abs(a), Math.abs(b));
}

/** Everything read on the way to a key, one step or more back, as far as `stop` allows. */
function behind(key: Key, reads: ReadonlyArray<Heard["reads"]>, stop: (key: Key) => boolean): Key[] {
  const seen = new Set<Key>([key]);
  const queue = [key];
  const found: Key[] = [];
  for (const at of queue) {
    for (const map of reads) {
      map.get(at)?.forEach((next) => {
        if (seen.has(next)) return;
        seen.add(next);
        if (stop(next)) found.push(next);
        else if (next.startsWith(LINK)) queue.push(next);
      });
    }
  }
  return found;
}

export function conversationOf(graph: Pick<RelatedGraph, "elements" | "relationships">, before: Heard, after: Heard, told: readonly Key[]): Conversation {
  const lines = new Map<Key, Line>();
  after.values.forEach((value, key) => {
    const was = before.values.get(key)?.text ?? "";
    if (value.calculated && differs(was, value.text)) lines.set(key, { elementId: value.elementId, name: value.name, unit: value.unit, before: was, after: value.text });
  });
  const starts = Array.from(after.verdicts.values()).filter(({ key }) => !before.verdicts.has(key));
  const stops = Array.from(before.verdicts.values()).filter(({ key }) => !after.verdicts.has(key));
  const turned = new Map([...starts, ...stops].map((verdict) => [verdict.key, verdict]));

  const changed = new Set<Key>([...Array.from(lines.keys()), ...Array.from(turned.keys())]);
  const known = new Set<Key>(told);
  const both = [before.reads, after.reads];
  const causes = new Map(Array.from(changed).map((key) => [key, behind(key, both, (other) => changed.has(other) || known.has(other))]));
  const left = new Map<string, Key[]>();
  changed.forEach((key) => left.set(elementOf(key), [...(left.get(elementOf(key)) ?? []), key]));
  const typeOf = new Map(graph.elements.map(({ id, type }) => [id, type]));

  /** What an element can say by now: what follows from things that were said, or from its own that do. */
  const readyOf = (keys: Key[]) => {
    const ready = new Set<Key>();
    for (let more = true; more; ) {
      more = false;
      for (const key of keys) {
        if (ready.has(key) || !causes.get(key)!.every((cause) => known.has(cause) || ready.has(cause))) continue;
        ready.add(key);
        more = true;
      }
    }
    return keys.filter((key) => ready.has(key));
  };
  const speechOf = (elementId: string, keys: Key[]): Speech => ({
    speakers: [elementId],
    from: Array.from(new Set(keys.flatMap((key) => causes.get(key)!.map(elementOf)))).filter((id) => id !== elementId),
    lines: keys.flatMap((key) => lines.get(key) ?? []),
    starts: starts.filter(({ key }) => keys.includes(key)),
    stops: stops.filter(({ key }) => keys.includes(key)),
  });
  const alike = ({ speakers: [id], lines: said, starts: on, stops: off }: Speech) =>
    JSON.stringify([typeOf.get(id), said.map(({ name, before: was, after: is }) => [name, was === "", is === ""]), on.map(({ rule }) => rule), off.map(({ rule }) => rule)]);

  const speeches: Speech[] = [];
  let last: string[] = told.map(elementOf);
  while (left.size > 0) {
    const turns = Array.from(left).map(([elementId, keys]) => ({ elementId, keys, ready: readyOf(keys) }));
    // Best somebody who can say everything at once, and then somebody who just heard it.
    const worth = ({ elementId, keys, ready }: (typeof turns)[number]) => {
      if (ready.length === 0) return -1;
      const justHeard = ready.some((key) => causes.get(key)!.some((cause) => last.includes(elementOf(cause))));
      return (ready.length === keys.length ? 4 : 0) + (justHeard ? 2 : 0) + (last.includes(elementId) ? 1 : 0);
    };
    const next = turns.reduce((best, turn) => (worth(turn) > worth(best) ? turn : best));
    // In a loop everybody waits for somebody else: then one begins.
    const keys = next.ready.length > 0 ? next.ready : next.keys;
    const speech = speechOf(next.elementId, keys);
    const said = [{ elementId: next.elementId, keys }];
    if (next.ready.length > 0) {
      const same = alike(speech);
      for (const turn of turns) {
        if (turn === next || turn.ready.length !== turn.keys.length || typeOf.get(turn.elementId) !== typeOf.get(next.elementId)) continue;
        const other = speechOf(turn.elementId, turn.ready);
        if (alike(other) !== same) continue;
        speech.speakers.push(turn.elementId);
        speech.lines.push(...other.lines);
        speech.from = Array.from(new Set([...speech.from, ...other.from]));
        said.push({ elementId: turn.elementId, keys: turn.ready });
      }
      // What they heard from each other needs no mention.
      speech.from = speech.from.filter((id) => !speech.speakers.includes(id));
    }
    for (const { elementId, keys: spoken } of said) {
      spoken.forEach((key) => known.add(key));
      const rest = left.get(elementId)!.filter((key) => !spoken.includes(key));
      if (rest.length > 0) left.set(elementId, rest);
      else left.delete(elementId);
    }
    speeches.push(speech);
    last = speech.speakers;
  }

  const tellers = new Set(told);
  const toldElements = new Set(told.map(elementOf));
  const spoke = new Set([...speeches.flatMap(({ speakers }) => speakers), ...Array.from(toldElements)]);
  const beside = new Set(graph.relationships.flatMap(({ source, target }) => (toldElements.has(source) ? [target] : toldElements.has(target) ? [source] : [])));
  const silent = Array.from(beside).flatMap((elementId): Silent[] => {
    if (spoke.has(elementId) || !typeOf.has(elementId)) return [];
    const own = Array.from(after.reads).filter(([key]) => elementOf(key) === elementId);
    if (own.length === 0) return [{ elementId, why: "mute" }];
    return [{ elementId, why: own.some(([key]) => behind(key, both, (other) => tellers.has(other)).length > 0) ? "unmoved" : "elsewhere" }];
  });
  return { speeches, silent };
}

/* ---- who hears what ---- */

/** Who reads a value, one step on; values on relationships are passed through. */
export function readersOf(heard: Heard): Map<Key, Set<Key>> {
  const readers = new Map<Key, Set<Key>>();
  heard.reads.forEach((_, reader) => {
    if (reader.startsWith(LINK)) return;
    for (const key of behind(reader, [heard.reads], (other) => !other.startsWith(LINK))) {
      const known = readers.get(key);
      if (known) known.add(reader);
      else readers.set(key, new Set([reader]));
    }
  });
  return readers;
}

/** An entered value one can say something else for. */
export const canBeTold = ({ calculated, type }: Pick<Value, "calculated" | "type">) => !calculated && ["number", "date", "boolean", "list"].includes(type);

export interface Ear {
  value: Value;
  /** The elements it reaches, itself left out, however many steps away. */
  reaches: number;
}

/** The entered values, by how many elements would hear of a change; and the ones that nothing in the model reads. */
export function earsOf(heard: Heard, readers = readersOf(heard)): { heard: Ear[]; deaf: Value[] } {
  const found: Ear[] = [];
  const deaf: Value[] = [];
  heard.values.forEach((value, key) => {
    if (!canBeTold(value) || value.text === "") return;
    const seen = new Set<Key>([key]);
    const queue = [key];
    for (const at of queue) readers.get(at)?.forEach((next) => seen.has(next) || (seen.add(next), queue.push(next)));
    if (seen.size === 1) deaf.push(value);
    else found.push({ value, reaches: new Set(Array.from(seen, elementOf)).size - 1 });
  });
  return { heard: found.sort((a, b) => b.reaches - a.reaches), deaf };
}

/* ---- what an element says of itself ---- */

export interface Asked {
  /** The attribute, and the elements it is asked of or by. */
  name: string;
  elementIds: string[];
}

export interface About {
  /** Its relationships by name: whom it leads to, and who leads to it. */
  out: Asked[];
  into: Asked[];
  /** Attributes of others it reads, and its own that others read. */
  listensTo: Asked[];
  heardBy: Asked[];
  /** Whether it works out or checks anything at all. */
  worksOut: boolean;
  issues: Verdict[];
  tags: Verdict[];
  /** Entered values it lacks although something reads them, with the elements that wait. */
  missing: Asked[];
  /** Calculated values that are empty. */
  cannotSay: string[];
  /** Entered values it has that nothing reads. */
  unheard: string[];
}

export function aboutOf(graph: Pick<RelatedGraph, "elements" | "relationships">, heard: Heard, readers: ReadonlyMap<Key, ReadonlySet<Key>>, elementId: string): About {
  const known = new Set(graph.elements.map(({ id }) => id));
  const groups = () => {
    const map = new Map<string, Set<string>>();
    return {
      add: (name: string, id: string) => map.set(name, (map.get(name) ?? new Set<string>()).add(id)),
      list: (): Asked[] => Array.from(map, ([name, ids]) => ({ name, elementIds: Array.from(ids) })),
    };
  };
  const [out, into, listensTo, heardBy, missing] = [groups(), groups(), groups(), groups(), groups()];
  for (const { source, target, name } of graph.relationships) {
    if (source === elementId && known.has(target)) out.add(name.trim(), target);
    else if (target === elementId && known.has(source)) into.add(name.trim(), source);
  }
  const own = (key: Key) => elementOf(key) === elementId;
  let worksOut = false;
  heard.reads.forEach((_, reader) => {
    if (!own(reader)) return;
    worksOut = true;
    for (const key of behind(reader, [heard.reads], (other) => !other.startsWith(LINK))) {
      const value = heard.values.get(key);
      if (value && !own(key)) listensTo.add(value.name, value.elementId);
    }
  });
  const cannotSay: string[] = [];
  const unheard: string[] = [];
  heard.values.forEach((value, key) => {
    if (!own(key)) return;
    const by = Array.from(readers.get(key) ?? []);
    if (value.calculated) {
      if (value.text === "") cannotSay.push(value.name);
    } else if (by.length > 0 && value.text === "") by.forEach((reader) => missing.add(value.name, elementOf(reader)));
    else if (by.length === 0 && value.text !== "" && canBeTold(value)) unheard.push(value.name);
    by.filter((reader) => !own(reader)).forEach((reader) => heardBy.add(value.name, elementOf(reader)));
  });
  const verdicts = Array.from(heard.verdicts.values()).filter((verdict) => verdict.elementId === elementId);
  return {
    out: out.list(),
    into: into.list(),
    listensTo: listensTo.list(),
    heardBy: heardBy.list(),
    worksOut,
    issues: verdicts.filter(({ kind }) => kind === "issue"),
    tags: verdicts.filter(({ kind }) => kind === "tag"),
    missing: missing.list(),
    cannotSay,
    unheard,
  };
}
