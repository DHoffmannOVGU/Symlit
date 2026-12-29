/**
 * Line them up (an experiment). Where an element stands in a diagram means
 * nothing: it stands where there was room. Here the place gets a meaning: a
 * date or a number of the model becomes the axis, and every element goes to
 * where its value puts it. This file reads the model for that:
 *
 * - `axesOf`: which attributes can be an axis;
 * - `placesOn`: where each element stands on one, and, for those that have no
 *   value of their own, between which related elements they belong;
 * - `runsOf`: which way each relationship runs along the axis ("then leads to
 *   something later, 9 of 10 times") and where one runs against it;
 * - `calculate`: the model with some entered values changed, for what follows
 *   when an element is dragged somewhere else.
 *
 * Nothing is written.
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

/** How an element looks, and where it stands in the diagram it is taken from. */
export interface Look {
  icon?: string;
  color?: string;
  viewId: number;
  x: number;
  y: number;
}

/** The rules that look at a set of elements: a diagram's own rules at its elements, a metamodel's at all. */
export interface RuleScope {
  rules: ModelRule[];
  elementIds: string[];
}

export interface LineUpModel {
  graph: GraphOnTheWire;
  looks: Record<string, Look>;
  views: Array<{ id: number; name: string }>;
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

/* ---- the model, with some values changed ---- */

/** The entered values that differ from the saved model, by `keyOf`. */
export type Changes = Record<string, string>;
export const keyOf = (elementId: string, attributeId: string) => `${elementId}\t${attributeId}`;

/** An element's attributes as shown: every value a text, the calculated ones worked out. */
export interface ShownAttribute {
  id: string;
  name: string;
  unit: string;
  type: string;
  value: string;
  calculated: boolean;
  options?: string[];
}
export type Shown = Map<string, ShownAttribute[]>;

const plain = (value: unknown) => (typeof value === "string" ? value.trim() : typeof value === "number" || typeof value === "boolean" ? String(value) : "");

function withChanges(graph: RelatedGraph, changes: Changes): RelatedGraph {
  if (Object.keys(changes).length === 0) return graph;
  const changed = new Set(Object.keys(changes).map((key) => key.split("\t")[0]));
  const own = (elementId: string, attribute: GraphAttribute) => {
    const value = changes[keyOf(elementId, attribute.id)];
    return value === undefined ? attribute : { ...attribute, value };
  };
  return {
    ...graph,
    elements: graph.elements.map((element) => (changed.has(element.id) ? { ...element, attributes: element.attributes.map((attribute) => own(element.id, attribute)) } : element)),
  };
}

export interface Calculated {
  shown: Shown;
  /** The rules' issues, as "rule\telement". */
  issues: Set<string>;
}

/** Every value of the model with these changes, and which rules then report an issue. `only`: just these attribute names, and no rules. */
export function calculate(source: RelatedGraph, scopes: readonly RuleScope[], changes: Changes, only?: ReadonlySet<string>): Calculated {
  const graph = withChanges(source, changes);
  const calculator = new RelatedCalculator(graph);
  const shown: Shown = new Map();
  for (const element of graph.elements) {
    const attributes: ShownAttribute[] = [];
    for (const attribute of element.attributes) {
      // One value for each entry of a list has no one place.
      if (attribute.per || (only && !only.has(attribute.name.trim().toLowerCase()))) continue;
      const calculated = isCalculatedAttribute(attribute);
      const { options } = attribute as { options?: unknown };
      attributes.push({
        id: attribute.id,
        name: attribute.name.trim(),
        unit: attribute.unit?.trim() ?? "",
        type: attribute.type ?? "",
        value: calculated ? calculatedText(calculator, element.id, attribute.id) : plain(attribute.value),
        calculated,
        ...(Array.isArray(options) ? { options: options.map(String) } : {}),
      });
    }
    shown.set(element.id, attributes);
  }
  return { shown, issues: only ? new Set() : issuesOf(graph, scopes, calculator) };
}

function calculatedText(calculator: RelatedCalculator, elementId: string, attributeId: string): string {
  try {
    const value = calculator.value(elementId, attributeId);
    return value === null || value === undefined ? "" : formatCalculatedValue(value).trim();
  } catch {
    return "";
  }
}

function issuesOf(graph: RelatedGraph, scopes: readonly RuleScope[], calculator: RelatedCalculator): Set<string> {
  const elements = new Map(graph.elements.map((element) => [element.id, element]));
  const issues = new Set<string>();
  for (const { rules, elementIds } of scopes) {
    for (const rule of rules) {
      if (!rule.enabled || rule.check || rule.outcome?.kind !== "issue") continue;
      let condition: Expr | null;
      try {
        condition = ruleConditionOf(rule);
      } catch {
        continue;
      }
      for (const elementId of elementIds) {
        const element = elements.get(elementId);
        if (!element || !isOfTargetType(element, rule.targetType ?? "all", graph.typeParents, graph.typeNames)) continue;
        try {
          if (ruleHolds(condition, asRuleSeesIt(element, rule.targetType, condition, graph), calculator)) issues.add(`${rule.name}\t${elementId}`);
        } catch {
          // A rule that cannot be read says nothing here; Validate says why.
        }
      }
    }
  }
  return issues;
}

/* ---- axes ---- */

const DAY = 86_400_000;
/** A value as a point on an axis: a number, or a date in days since 1970. */
export function readPoint(text: string): { at: number; date: boolean } | null {
  if (/^-?\d{4}-\d{2}-\d{2}(T.*)?$/.test(text)) {
    const at = Date.parse(text);
    return Number.isNaN(at) ? null : { at: at / DAY, date: true };
  }
  const at = text === "" ? NaN : Number(text);
  return Number.isFinite(at) ? { at, date: false } : null;
}
export const dateText = (days: number) => new Date(Math.round(days) * DAY).toISOString().slice(0, 10);

export interface Axis {
  id: string;
  /** "" for the calendar: every date an element has. */
  name: string;
  unit: string;
  date: boolean;
  /** How many elements have a value, of which types, and how many different ones there are. */
  elements: number;
  different: number;
  types: string[];
}

export const CALENDAR = "calendar";
const NOT_A_PLACE = new Set(["boolean", "list", "multiselect", "string"]);
const axisIdOf = (attribute: Pick<ShownAttribute, "name" | "unit">) => `${attribute.name.toLowerCase()}|${attribute.unit}`;

/** A date that is the same wherever it is given ("as of") is not about the elements. */
function datesThatSayNothing(shown: Shown): Set<string> {
  const values = new Map<string, string[]>();
  for (const attributes of Array.from(shown.values())) {
    for (const attribute of attributes) {
      if (readPoint(attribute.value)?.date) values.set(axisIdOf(attribute), [...(values.get(axisIdOf(attribute)) ?? []), attribute.value]);
    }
  }
  return new Set(Array.from(values).flatMap(([id, found]) => (found.length >= 3 && new Set(found).size === 1 ? [id] : [])));
}

/**
 * An element's dates for the calendar. One read from other elements ("previous
 * race") is about those, so it only counts where the element has none of its own.
 */
function calendarDates(attributes: readonly ShownAttribute[], silent: ReadonlySet<string>): ShownAttribute[] {
  const dates = attributes.filter((attribute) => !NOT_A_PLACE.has(attribute.type) && !silent.has(axisIdOf(attribute)) && readPoint(attribute.value)?.date);
  const own = dates.filter(({ type }) => type !== "related");
  return own.some(({ calculated }) => !calculated) ? own : dates;
}

/** The attributes that at least three elements have different values of; the most telling first. */
export function axesOf(elements: readonly GraphElement[], shown: Shown): Axis[] {
  const found = new Map<string, { name: string; unit: string; dates: number; points: number[]; types: Set<string> }>();
  const silent = datesThatSayNothing(shown);
  const dated = { names: new Set<string>(), elements: 0, points: new Set<number>(), types: new Set<string>() };
  for (const element of elements) {
    const attributes = shown.get(element.id) ?? [];
    const ofCalendar = calendarDates(attributes, silent);
    if (ofCalendar.length > 0) dated.elements++;
    for (const attribute of ofCalendar) {
      dated.names.add(axisIdOf(attribute));
      dated.points.add(readPoint(attribute.value)!.at);
      dated.types.add(element.type);
    }
    for (const attribute of attributes) {
      if (NOT_A_PLACE.has(attribute.type)) continue;
      const point = readPoint(attribute.value);
      if (!point) continue;
      const id = axisIdOf(attribute);
      const axis = found.get(id) ?? { name: attribute.name, unit: attribute.unit, dates: 0, points: [], types: new Set<string>() };
      axis.points.push(point.at);
      axis.types.add(element.type);
      if (point.date) axis.dates++;
      found.set(id, axis);
    }
  }
  const axes = Array.from(found).flatMap(([id, { name, unit, dates, points, types }]): Axis[] => {
    const different = new Set(points).size;
    if (points.length < 3 || different < 2 || (dates > 0 && dates < points.length)) return [];
    return [{ id, name, unit, date: dates > 0, elements: points.length, different, types: Array.from(types) }];
  });
  const telling = ({ different, types, date }: Axis) => Math.min(different, 12) * (1 + 0.3 * Math.min(types.length - 1, 3)) * (date ? 1.5 : 1);
  axes.sort((a, b) => telling(b) - telling(a) || b.elements - a.elements);
  if (dated.names.size > 1 && dated.elements >= 3 && dated.points.size > 1) {
    axes.unshift({ id: CALENDAR, name: "", unit: "", date: true, elements: dated.elements, different: dated.points.size, types: Array.from(dated.types) });
  }
  return axes;
}

/* ---- places ---- */

export interface Place {
  /** From the first to the last value; the same where there is one. */
  from: number;
  to: number;
  /** The attributes that put it there. Empty: it stands between the related elements in `between`. */
  by: ShownAttribute[];
  between: string[];
}

export interface Relation {
  source: string;
  target: string;
  name: string;
}

/** Each relationship once, however many diagrams show it. */
export function relationsOf(graph: Pick<RelatedGraph, "relationships" | "elements">): Relation[] {
  const known = new Set(graph.elements.map(({ id }) => id));
  const seen = new Set<string>();
  return graph.relationships.flatMap(({ source, target, name }) => {
    const key = `${source}\t${target}\t${name.trim()}`;
    if (source === target || !known.has(source) || !known.has(target) || seen.has(key)) return [];
    seen.add(key);
    return [{ source, target, name: name.trim() }];
  });
}

/** Where the elements stand on an axis; with `borrow`, those without a value of their own too, between the ones they are related to. */
export function placesOn(axis: Axis, shown: Shown, relations: readonly Relation[], borrow: boolean): Map<string, Place> {
  const places = new Map<string, Place>();
  const silent = axis.id === CALENDAR ? datesThatSayNothing(shown) : new Set<string>();
  shown.forEach((attributes, elementId) => {
    const by: ShownAttribute[] = [];
    const points: number[] = [];
    const candidates = axis.id === CALENDAR ? calendarDates(attributes, silent) : attributes.filter((attribute) => axisIdOf(attribute) === axis.id && !NOT_A_PLACE.has(attribute.type));
    for (const attribute of candidates) {
      const point = readPoint(attribute.value);
      if (!point || point.date !== axis.date) continue;
      by.push(attribute);
      points.push(point.at);
    }
    if (points.length > 0) places.set(elementId, { from: Math.min(...points), to: Math.max(...points), by, between: [] });
  });
  if (!borrow) return places;
  const beside = new Map<string, Set<string>>();
  for (const { source, target } of relations) {
    for (const [one, other] of [[source, target], [target, source]]) {
      if (!places.has(one) && places.has(other)) beside.set(one, (beside.get(one) ?? new Set<string>()).add(other));
    }
  }
  const lent = Array.from(beside).map(([elementId, others]): [string, Place] => {
    const between = Array.from(others);
    const near = between.map((id) => places.get(id)!);
    return [elementId, { from: Math.min(...near.map(({ from }) => from)), to: Math.max(...near.map(({ to }) => to)), by: [], between }];
  });
  lent.forEach(([elementId, place]) => places.set(elementId, place));
  return places;
}

/** The elements that have an axis's attribute, but no value in it. */
export function emptyOn(axis: Axis, shown: Shown): string[] {
  if (axis.id === CALENDAR) return [];
  return Array.from(shown).flatMap(([elementId, attributes]) => (attributes.some((attribute) => axisIdOf(attribute) === axis.id && attribute.value === "") ? [elementId] : []));
}

/* ---- which way the relationships run ---- */

export interface Run {
  /** The relationship's name, and the attributes compared at its two ends. */
  id: string;
  name: string;
  compares: [string, string];
  up: number;
  down: number;
  level: number;
  /** The way it runs mostly, if there is one. */
  usual: "up" | "down" | "level" | null;
  /** The relationships that run the other way. */
  against: Relation[];
}

/** From this many on, a direction is worth telling, and it is one from this share on. */
const ENOUGH = 4;
const MOSTLY = 0.7;

/** The attribute that puts an element where it starts. */
const startOf = (place: Place) => (place.by.find(({ value }) => readPoint(value)?.at === place.from) ?? place.by[0]).name;

/** Read only between elements that stand there with a value of their own, and only like with like: on the calendar, a "start" with a "built". */
export function runsOf(relations: readonly Relation[], places: ReadonlyMap<string, Place>): Run[] {
  const named = new Map<string, Pick<Run, "id" | "name" | "compares"> & { ways: Record<"up" | "down" | "level", Relation[]> }>();
  for (const relation of relations) {
    const [source, target] = [places.get(relation.source), places.get(relation.target)];
    if (!source || !target || source.by.length === 0 || target.by.length === 0) continue;
    const compares: Run["compares"] = [startOf(source), startOf(target)];
    const id = [relation.name, ...compares].join("\t");
    const run = named.get(id) ?? { id, name: relation.name, compares, ways: { up: [], down: [], level: [] } };
    run.ways[target.from > source.from ? "up" : target.from < source.from ? "down" : "level"].push(relation);
    named.set(id, run);
  }
  return Array.from(named.values())
    .map(({ ways: { up, down, level }, ...run }): Run => {
      const moving = up.length + down.length;
      const usual = moving === 0 ? "level" : moving < ENOUGH ? null : up.length >= MOSTLY * moving ? "up" : down.length >= MOSTLY * moving ? "down" : null;
      const against = usual === "up" ? down : usual === "down" ? up : [];
      return { ...run, up: up.length, down: down.length, level: level.length, usual, against };
    })
    .sort((a, b) => b.against.length - a.against.length || b.up + b.down + b.level - (a.up + a.down + a.level));
}

/* ---- dragging ---- */

/** A step that is round for a span: 1, 2 or 5 times a power of ten. */
export function roundStep(span: number, steps: number): number {
  const raw = Math.abs(span) / Math.max(1, steps);
  if (!(raw > 0)) return 1;
  const power = 10 ** Math.floor(Math.log10(raw));
  const times = raw / power;
  return (times <= 1 ? 1 : times <= 2 ? 2 : times <= 5 ? 5 : 10) * power;
}

/** The changes that move an element by so much: every entered value that puts it there. Null: all of them are calculated. */
export function movedBy(elementId: string, place: Place, delta: number, step: number): Changes | null {
  const entered = place.by.filter(({ calculated }) => !calculated);
  if (entered.length === 0) return null;
  const changes: Changes = {};
  for (const attribute of entered) {
    const point = readPoint(attribute.value)!;
    const at = point.at + delta;
    changes[keyOf(elementId, attribute.id)] = point.date ? dateText(at) : String(Number((Math.round(at / step) * step).toPrecision(12)));
  }
  return changes;
}

/* ---- what a change did ---- */

export interface Effect {
  elementId: string;
  name: string;
  unit: string;
  before: string;
  after: string;
}

export interface Effects {
  moved: Effect[];
  starts: Array<{ rule: string; elementId: string }>;
  stops: Array<{ rule: string; elementId: string }>;
}

/** The calculated values that differ, the largest change first, and the issues that came and went. */
export function effectsOf(before: Calculated, after: Calculated): Effects {
  const moved: Array<Effect & { share: number }> = [];
  after.shown.forEach((attributes, elementId) => {
    const old = new Map(before.shown.get(elementId)?.map((attribute) => [attribute.id, attribute.value]));
    for (const { id, name, unit, value, calculated } of attributes) {
      const was = old.get(id) ?? "";
      if (!calculated || was === value) continue;
      const [a, b] = [readPoint(was), readPoint(value)];
      const share = !a || !b ? Infinity : a.date ? Math.abs(b.at - a.at) / 365 : Math.abs(b.at - a.at) / Math.max(Math.abs(a.at), 1e-9);
      if (share > 1e-9) moved.push({ elementId, name, unit, before: was, after: value, share });
    }
  });
  moved.sort((a, b) => b.share - a.share);
  const turned = (from: Set<string>, to: Set<string>) =>
    Array.from(to).flatMap((issue) => {
      const [rule, elementId] = issue.split("\t");
      return from.has(issue) ? [] : [{ rule, elementId }];
    });
  return { moved: moved.map(({ share: _, ...effect }) => effect), starts: turned(before.issues, after.issues), stops: turned(after.issues, before.issues) };
}
