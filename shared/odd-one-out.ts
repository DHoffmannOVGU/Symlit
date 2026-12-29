/*
 * Experiment: "which one is different?". Three elements of a type stand side
 * by side, somebody says what sets one apart from the other two, and sorts the
 * rest of them by it. Psychology calls it a repertory grid (George Kelly,
 * 1955); requirements engineers use it to get at what people know and do not
 * say. Here a distinction becomes an attribute of the type.
 *
 * This file picks the three, and compares what was said with what the model
 * holds already: is a distinction new to it, or does an attribute or a
 * relationship say the same? It knows nothing of the page or the database.
 */
import type { GraphElement, GraphRelationship } from "./related-formula";

/** Where an element stands: at the pole of the two alike, at the odd one's, or at neither. */
export type Side = "a" | "b" | "none";
const aOrB = (side: Side | undefined) => side === "a" || side === "b";

/** What somebody said sets elements apart: two poles, and which element is at which. */
export interface Distinction {
  id: string;
  /** What the difference is about ("location"); becomes the attribute's name. */
  name: string;
  /** What the two alike are. */
  a: string;
  /** What the odd one is. */
  b: string;
  sides: Record<string, Side>;
  /** It is an attribute of the type by now. */
  kept?: boolean;
}

/** Something the model says about elements: an attribute, or being related to something. */
export interface Fact {
  key: string;
  /** "grade", or "M4 serves it". */
  label: string;
  kind: "word" | "relationship" | "number" | "date";
  unit: string;
  /** Somebody chose it from a few options: it means to tell elements apart. Anything else may fit by coincidence. */
  chosen?: boolean;
  /** Per element; an element the model says nothing about is left out. */
  values: Map<string, string | number>;
}

const plain = (text: string) => text.trim().toLowerCase();
const named = (name: string) => name.trim() || "(no name)";
/** Words of which nearly every element has its own (names, codes, sources) set nobody apart. */
const OWN_WORD_SHARE = 0.6;
/** Longer texts are remarks and sources, not something elements are sorted by. */
const LONGEST_WORD = 40;

const entriesOf = (value: unknown): string[] | undefined => {
  try {
    const parsed: unknown = typeof value === "string" ? JSON.parse(value) : value;
    return Array.isArray(parsed) ? parsed.map(String) : undefined;
  } catch {
    return undefined;
  }
};

/** What the model says about these elements, as far as it differs among them. */
export function factsOf(elements: GraphElement[], relationships: GraphRelationship[], names: ReadonlyMap<string, string>): Fact[] {
  const facts = new Map<string, Fact>();
  const put = (key: string, start: Omit<Fact, "key" | "values">, elementId: string, value: string | number) => {
    const fact = facts.get(key) ?? { key, ...start, values: new Map() };
    fact.values.set(elementId, value);
    facts.set(key, fact);
  };
  for (const element of elements) {
    for (const attribute of element.attributes) {
      const label = attribute.name.trim();
      const text = attribute.value == null ? "" : String(attribute.value).trim();
      if (!label || !text) continue;
      const key = `attribute ${plain(label)}`;
      const unit = attribute.unit?.trim() ?? "";
      const several = attribute.type === "multiselect" ? entriesOf(attribute.value) : undefined;
      if (several) {
        for (const option of new Set([...(attribute as { options?: string[] }).options ?? [], ...several])) {
          put(`${key} ${option}`, { label: `${label}: ${option}`, kind: "word", unit: "", chosen: true }, element.id, several.includes(option) ? "yes" : "no");
        }
      } else if (attribute.type === "date" || /^\d{4}-\d{2}-\d{2}$/.test(text)) {
        const time = Date.parse(text);
        if (Number.isFinite(time)) put(key, { label, kind: "date", unit: "" }, element.id, time);
      } else if (attribute.type !== "string" && attribute.type !== "list" && attribute.type !== "boolean" && Number.isFinite(Number(text))) {
        put(key, { label, kind: "number", unit }, element.id, Number(text));
      } else if (text.length <= LONGEST_WORD) {
        put(key, { label, kind: "word", unit: "", chosen: attribute.type === "list" || attribute.type === "boolean" }, element.id, attribute.type === "boolean" ? (text === "true" ? "yes" : "no") : text);
      }
    }
  }
  const ids = new Set(elements.map(({ id }) => id));
  for (const { source, target, name } of relationships) {
    for (const [own, other, isSource] of [[source, target, true], [target, source, false]] as const) {
      if (!ids.has(own) || own === other) continue;
      const to = named(names.get(other) ?? "");
      const verb = name.trim() || "is related to";
      const label = isSource ? `${verb} ${to}` : `${to} ${verb} it`;
      put(`relationship ${isSource ? "out" : "in"} ${plain(verb)} ${other}`, { label, kind: "relationship", unit: "" }, own, "yes");
    }
  }
  return Array.from(facts.values()).filter((fact) => {
    if (fact.kind === "relationship") {
      // One element's own neighbour, or everybody's, sets nobody apart.
      if (fact.values.size < 2 || fact.values.size === ids.size) return false;
      ids.forEach((id) => fact.values.has(id) || fact.values.set(id, "no"));
      return true;
    }
    const different = new Set(fact.values.values()).size;
    if (different < 2 && fact.values.size === ids.size) return false;
    return fact.kind !== "word" || different <= Math.max(2, fact.values.size * OWN_WORD_SHARE);
  });
}

/** How far apart the model sees two elements: 0 (nothing it says differs) to 1. */
export function modelDistance(facts: Fact[]): (one: string, other: string) => number {
  const spans = facts.map((fact) => {
    if (fact.kind !== "number" && fact.kind !== "date") return 1;
    const values = Array.from(fact.values.values()) as number[];
    return values.reduce((most, value) => Math.max(most, value), -Infinity) - values.reduce((least, value) => Math.min(least, value), Infinity) || 1;
  });
  return (one, other) => {
    if (facts.length === 0) return 0;
    let sum = 0;
    facts.forEach((fact, index) => {
      const [a, b] = [fact.values.get(one), fact.values.get(other)];
      if (a === b) return;
      sum += typeof a === "number" && typeof b === "number" ? Math.abs(a - b) / spans[index] : 1;
    });
    return sum / facts.length;
  };
}

/** Whether what was said tells two elements apart. */
export const toldApart = (distinctions: Distinction[], one: string, other: string) =>
  distinctions.some(({ sides }) => aOrB(sides[one]) && aOrB(sides[other]) && sides[one] !== sides[other]);

/** Repeatable, and different from one round to the next. */
function shuffled(text: string): number {
  let hash = 2166136261;
  for (let at = 0; at < text.length; at += 1) hash = Math.imul(hash ^ text.charCodeAt(at), 16777619);
  hash = Math.imul(hash ^ (hash >>> 15), 2246822507);
  return ((hash ^ (hash >>> 13)) >>> 0) / 4294967296;
}

/** Threes are tried among this many elements, so that 165 turbines do not make 735,000 of them. */
const MOST_IN_POOL = 36;
export const threeKey = (ids: string[]) => [...ids].sort().join(" ");

/**
 * The next three to compare. What was said so far should not tell them apart
 * yet, and elements that have not been asked about come first. With `hard`,
 * the model should not tell them apart either; without, it should: the first
 * differences that come to mind are easier to say.
 */
export function nextThree(ids: string[], distinctions: Distinction[], seen: string[][], distance: (one: string, other: string) => number, hard: boolean): string[] | null {
  const shown = new Map<string, number>();
  seen.forEach((three) => three.forEach((id) => shown.set(id, (shown.get(id) ?? 0) + 1)));
  const before = new Set(seen.map(threeKey));
  const pool = ids
    .map((id) => ({ id, order: (shown.get(id) ?? 0) + shuffled(`${seen.length} ${id}`) }))
    .sort((one, other) => one.order - other.order)
    .slice(0, MOST_IN_POOL)
    .map(({ id }) => id);
  const same = pool.map((one) => pool.map((other) => (toldApart(distinctions, one, other) ? 0 : 1)));
  const apart = pool.map((one) => pool.map((other) => distance(one, other)));
  let best: string[] | null = null;
  let bestScore = -Infinity;
  for (let a = 0; a < pool.length; a += 1) {
    for (let b = a + 1; b < pool.length; b += 1) {
      for (let c = b + 1; c < pool.length; c += 1) {
        const three = [pool[a], pool[b], pool[c]];
        const model = apart[a][b] + apart[a][c] + apart[b][c];
        const score =
          4 * (same[a][b] + same[a][c] + same[b][c]) +
          (hard ? -20 : 1) * model -
          0.8 * three.reduce((sum, id) => sum + (shown.get(id) ?? 0), 0) +
          0.3 * shuffled(three.join(" "));
        if (score > bestScore && !before.has(threeKey(three))) [best, bestScore] = [three, score];
      }
    }
  }
  return best;
}

/** Something the model says that goes with a distinction. */
export interface Match {
  fact: Fact;
  /** What the elements at each pole have, in words. */
  a: string;
  b: string;
  sideOf: (id: string) => Side | undefined;
  /** Placed elements the fact puts at the other pole. */
  exceptions: string[];
  /** Placed elements the model says nothing about here. */
  silent: string[];
  placed: number;
}

const day = (time: number) => new Date(time).toISOString().slice(0, 10);
const amount = (value: number) => value.toLocaleString("en-GB", { maximumSignificantDigits: 6 });

/** Simpler things to say come first when two facts fit equally well. */
const PLAINNESS: Record<Fact["kind"], number> = { word: 1, relationship: 2, date: 3, number: 4 };
const plainness = (fact: Fact) => (fact.chosen ? 0 : PLAINNESS[fact.kind]);

interface Candidate {
  a: string;
  b: string;
  sideOf: Match["sideOf"];
}

function candidatesOf(fact: Fact, placed: string[]): Candidate[] {
  const known = placed.flatMap((id) => fact.values.get(id) ?? []);
  const byTest = (says: string, saysNot: string, test: (value: string | number) => boolean): Candidate[] => {
    const at = (id: string, yes: Side, no: Side) => {
      const value = fact.values.get(id);
      return value === undefined ? undefined : test(value) ? yes : no;
    };
    return [
      { a: says, b: saysNot, sideOf: (id) => at(id, "a", "b") },
      { a: saysNot, b: says, sideOf: (id) => at(id, "b", "a") },
    ];
  };
  if (fact.kind === "relationship") return byTest(fact.label, `not: ${fact.label}`, (value) => value === "yes");
  if (fact.kind === "word") {
    return Array.from(new Set(known)).flatMap((word) => byTest(`${fact.label} ${word}`, `${fact.label} not ${word}`, (value) => value === word));
  }
  const steps = Array.from(new Set(known as number[])).sort((one, other) => one - other);
  return steps.slice(1).flatMap((step, index) => {
    const from = fact.kind === "date" ? day(step) : `${amount(step)}${fact.unit ? ` ${fact.unit}` : ""}`;
    const to = fact.kind === "date" ? day(steps[index]) : `${amount(steps[index])}${fact.unit ? ` ${fact.unit}` : ""}`;
    return byTest(`${fact.label} ${from} or ${fact.kind === "date" ? "later" : "more"}`, `${fact.label} ${to} or ${fact.kind === "date" ? "earlier" : "less"}`, (value) => (value as number) >= step);
  });
}

/** At least this many at each pole before a fact is said to go with a distinction. */
const FEWEST_PER_SIDE = 2;

/**
 * The fact that comes closest to a distinction, if one comes close: at most
 * one in seven of the placed elements disagrees, and fewer than half of the
 * smaller side (otherwise "all of them are inland" would fit nearly anything).
 */
export function closestFact(facts: Fact[], sides: Record<string, Side>): Match | null {
  const placed = Object.keys(sides).filter((id) => aOrB(sides[id]));
  const smaller = Math.min(placed.filter((id) => sides[id] === "a").length, placed.filter((id) => sides[id] === "b").length);
  if (smaller < FEWEST_PER_SIDE) return null;
  let best: Match | null = null;
  const missesOf = (match: Match) => match.exceptions.length + match.silent.length;
  for (const fact of [...facts].sort((one, other) => plainness(one) - plainness(other))) {
    for (const candidate of candidatesOf(fact, placed)) {
      const silent = placed.filter((id) => candidate.sideOf(id) === undefined);
      const exceptions = placed.filter((id) => candidate.sideOf(id) !== undefined && candidate.sideOf(id) !== sides[id]);
      const misses = silent.length + exceptions.length;
      if (misses > placed.length / 7 || misses >= smaller / 2) continue;
      if (!best || misses < missesOf(best)) best = { fact, ...candidate, silent, exceptions, placed: placed.length };
    }
  }
  return best;
}

/** "Everything near water is also new": one distinction that another one always comes with. */
export interface Implication {
  from: string;
  to: string;
  count: number;
  /** It holds the other way round too: two words for one thing. */
  both: boolean;
}

/** At least this many elements before "all of them" is worth saying. */
const FEWEST_FOR_ALL = 3;

export function implications(distinctions: Distinction[]): Implication[] {
  const found: Implication[] = [];
  const poles = (["a", "b"] as const).flatMap((side) => distinctions.map((distinction) => ({ distinction, side })));
  const allHave = (from: (typeof poles)[number], to: (typeof poles)[number]) => {
    const known = Object.keys(from.distinction.sides).filter((id) => aOrB(from.distinction.sides[id]) && aOrB(to.distinction.sides[id]));
    const those = known.filter((id) => from.distinction.sides[id] === from.side);
    const rest = known.filter((id) => from.distinction.sides[id] !== from.side);
    return those.length >= FEWEST_FOR_ALL && those.every((id) => to.distinction.sides[id] === to.side) && rest.some((id) => to.distinction.sides[id] !== to.side) ? those.length : 0;
  };
  for (const from of poles) {
    for (const to of poles) {
      if (from.distinction === to.distinction) continue;
      const count = allHave(from, to);
      if (count === 0) continue;
      const both = allHave(to, from) > 0;
      // Said once: "a means b" both ways also makes "not a means not b".
      if (both && (from.side === "b" || distinctions.indexOf(from.distinction) > distinctions.indexOf(to.distinction))) continue;
      // "All new are at the water" and "all inland are old" are one statement: the one about more elements is kept.
      const turned = found.findIndex((other) => !other.both && other.from === poleOf(to.distinction, to.side === "a" ? "b" : "a") && other.to === poleOf(from.distinction, from.side === "a" ? "b" : "a"));
      const statement = { from: poleOf(from.distinction, from.side), to: poleOf(to.distinction, to.side), count, both };
      if (turned < 0) found.push(statement);
      else if (found[turned].count < count) found[turned] = statement;
    }
  }
  return found.sort((one, other) => Number(other.both) - Number(one.both) || other.count - one.count);
}

export const poleOf = (distinction: Distinction, side: "a" | "b") => (side === "a" ? distinction.a : distinction.b);

/** Elements that got the same answer to everything, the largest group first within the order of the distinctions. */
export function kindsOf(ids: string[], distinctions: Distinction[]): Array<{ sides: Side[]; ids: string[] }> {
  const groups = new Map<string, { sides: Side[]; ids: string[] }>();
  for (const id of ids) {
    const sides = distinctions.map((distinction) => distinction.sides[id] ?? "none");
    const key = sides.join(" ");
    const group = groups.get(key) ?? { sides, ids: [] };
    group.ids.push(id);
    groups.set(key, group);
  }
  return Array.from(groups.entries())
    .sort(([one], [other]) => (one < other ? -1 : one > other ? 1 : 0))
    .map(([, group]) => group);
}
