import { z } from "zod";
import { isNumericKind } from "./attribute-kinds";
import { topOwners } from "./interface-relationships";
import { interfacesIn, isCalculatedAttribute, RelatedCalculator, type CurvePoint, type GraphAttribute, type GraphElement, type GraphRelationship, type RelatedGraph } from "./related-formula";
import { entryAttributeName, unfoldedNamed } from "./value-lists";
import { secondsOf, TIME_UNIT_KEYS, timeUnitOf, type TimeUnit } from "./time-units";
import { conversionFactor, parseUnit, sameDimension } from "./unit-algebra";

/*
 * Balance spaces (Bilanzraum): a boundary drawn around elements of a model.
 *
 * A balance space names the elements inside it. Every relationship with one
 * end inside and one end outside crosses its edge. For each quantity the
 * space balances (an attribute, by name, such as "mass flow"), Symlit adds up
 * what the relationships pointing in carry and what the ones pointing out
 * carry. What is left over was made, used up or kept inside. A quantity
 * marked as conserved must leave nothing over, and Validate says so when it
 * does.
 *
 * What a crossing relationship carries is read, in this order, from the
 * relationship itself, from the element at its outside end, and from the
 * element at its inside end: the first that has an attribute of that name.
 * A stream between two units is an element, so a boundary cut on either side
 * of the stream reads the stream. What crosses at an interface crosses at the
 * part that has it, unless the space holds the interface itself.
 *
 * A balance space may also be looked at over time: a span and the steps it
 * is shown in. Its elements' Stock attributes are then followed over the span
 * (shared/related-formula.ts), and a quantity is balanced at every moment:
 * what goes in is what comes out and what the elements inside come to hold.
 * `held` names the attribute that says how much they hold. Without a time
 * span, stocks are where nothing changes, and what goes in comes out.
 *
 * A project keeps its balance spaces in `projects.balanceSpaces`. Elements
 * are named by id, so a space survives a rename; an element that is gone is
 * left out.
 */

export const MAX_BALANCE_SPACES = 30;
export const MAX_SPACE_MEMBERS = 2000;
export const MAX_SPACE_QUANTITIES = 20;
/** A conserved quantity may be off by this share of what crosses the edge (rounding, a loop's last digits). */
export const BALANCE_TOLERANCE = 1e-6;

export const balanceQuantitySchema = z.object({
  /** The attribute that carries the quantity, by name. */
  attribute: z.string().trim().min(1, "A quantity needs an attribute").max(120),
  /** Whether what goes in must equal what comes out (mass, energy, atoms; not a component that reacts). */
  conserved: z.boolean().default(true),
  /** The attribute, by name, that says how much of the quantity an element inside holds. */
  held: z.string().trim().max(120).optional(),
});

export const MAX_TIME_STEPS = 2000;
export const spaceTimeSchema = z
  .object({
    /** How long the space is looked at. */
    span: z.number().positive("A time span is longer than 0").finite(),
    /** The steps it is shown in. What is calculated does not depend on them. */
    step: z.number().positive("A step is longer than 0").finite(),
    unit: z.enum(TIME_UNIT_KEYS),
  })
  .refine(({ span, step }) => step <= span, "The step is longer than the time span")
  .refine(({ span, step }) => span / step <= MAX_TIME_STEPS, `A time span can have at most ${MAX_TIME_STEPS} steps`);

/** An attribute of an element whose curve the space shows, besides its stocks. */
export const spaceCurveSchema = z.object({ element: z.string().min(1).max(200), attribute: z.string().trim().min(1).max(120) });
export const MAX_SPACE_CURVES = 24;

export const balanceSpaceSchema = z.object({
  id: z.string().regex(/^[a-z0-9]{4,24}$/, "A balance space id is 4 to 24 lower-case letters and digits"),
  name: z.string().trim().min(1, "A balance space needs a name").max(80),
  description: z.string().max(400).optional(),
  /** The elements inside, by id. */
  members: z.array(z.string().min(1).max(200)).max(MAX_SPACE_MEMBERS).default([]),
  quantities: z.array(balanceQuantitySchema).max(MAX_SPACE_QUANTITIES).default([]),
  /** The time it is looked at over; without it the space is at rest. */
  time: spaceTimeSchema.optional(),
  /** The curves it shows over that time, by element and attribute; without any, those of its stocks. */
  curves: z.array(spaceCurveSchema).max(MAX_SPACE_CURVES).optional(),
});

export type BalanceQuantity = z.infer<typeof balanceQuantitySchema>;
export type SpaceCurve = z.infer<typeof spaceCurveSchema>;
export type BalanceSpace = z.infer<typeof balanceSpaceSchema>;

export const projectBalanceSpacesSchema = z
  .array(balanceSpaceSchema)
  .max(MAX_BALANCE_SPACES, `A project can have at most ${MAX_BALANCE_SPACES} balance spaces`)
  .refine((spaces) => new Set(spaces.map((space) => space.id)).size === spaces.length, "Two balance spaces have the same id");

/** The balance spaces in `value` that are usable; anything else is dropped (for files and old data). */
export function readBalanceSpaces(value: unknown): BalanceSpace[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const spaces: BalanceSpace[] = [];
  for (const entry of value) {
    const parsed = balanceSpaceSchema.safeParse(entry);
    if (!parsed.success || seen.has(parsed.data.id) || spaces.length >= MAX_BALANCE_SPACES) continue;
    seen.add(parsed.data.id);
    spaces.push(parsed.data);
  }
  return spaces;
}

/** A new balance space id: random, so spaces of different projects do not clash. */
export function newBalanceSpaceId(): string {
  let id = "";
  while (id.length < 10) id += Math.random().toString(36).slice(2);
  return id.slice(0, 10);
}

/** One relationship across the edge, and what it carries of a quantity. */
export interface BalanceCrossing {
  direction: "in" | "out";
  relationship: string;
  insideId: string;
  inside: string;
  outsideId: string;
  outside: string;
  /** Where the value was read: the relationship, or the element at one end. */
  readFrom: "relationship" | "outside" | "inside" | null;
  /** The value, or null when nothing at the crossing has the attribute or its value is empty. */
  value: number | null;
  unit: string;
}

export interface QuantityBalance {
  attribute: string;
  conserved: boolean;
  unit: string;
  /** What goes in; in a space with a time span, at its end. */
  in: number;
  out: number;
  /** How fast what the space holds grows, in the unit that crosses the edge; 0 at rest. */
  kept: number;
  /** out + kept − in: above 0 the space makes the quantity, below 0 it uses it up. */
  difference: number;
  /** Whether the difference is within the tolerance of what crosses. */
  balanced: boolean;
  crossings: BalanceCrossing[];
  /** Relationships across the edge that are not counted, because nothing at them has the attribute. */
  notCounted: BalanceCrossing[];
  /** The balance at every moment of the space's time span. */
  over?: BalanceOverTime;
  /** What keeps the balance from being trusted, in plain sentences. */
  problems: string[];
}

export interface BalanceOverTime {
  points: Array<{ time: number; in: number; out: number; kept: number; held: number | null }>;
  /** Added up over the span, in `unit`. */
  in: number;
  out: number;
  /** What the space holds at the start and at the end, in `unit`; null when no attribute says. */
  held: { start: number; end: number } | null;
  unit: string;
  /** The first moment at which the quantity does not balance, though it is conserved. */
  off: { time: number; in: number; out: number; kept: number } | null;
}

/** A curve a space shows over its time span. */
export interface SpaceCurveValues {
  elementId: string;
  element: string;
  attributeId: string;
  attribute: string;
  unit: string;
  stock: boolean;
  points: CurvePoint[];
}

export interface SpaceBalance {
  id: string;
  name: string;
  description?: string;
  /** The members that exist in the model, by id. */
  members: string[];
  /** Members named by the space that the model no longer has. */
  missing: number;
  /** Relationships across the edge, each once. */
  crossings: number;
  quantities: QuantityBalance[];
  /** The span the space is looked at over, and the curves it shows. */
  time?: { span: number; step: number; unit: TimeUnit };
  curves?: SpaceCurveValues[];
  /** Why the stocks inside have no values. */
  stockProblem?: string;
  /** The attributes the elements at the edge share: what the space could balance. */
  candidates: string[];
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const isNumeric = (attribute: GraphAttribute) =>
  isNumericKind(attribute.type);

interface Cut {
  relationship: GraphRelationship;
  direction: "in" | "out";
  inside: GraphElement;
  outside: GraphElement;
  /** What can hold the quantity: the relationship, and at each end the element, or its interface that the relationship is drawn at and then the element (#217). */
  holders: Array<{ readFrom: "relationship" | "outside" | "inside"; holder: { id?: string; attributes?: GraphAttribute[] } }>;
}

/** The relationships with one end inside the space, each once (a copy shown in several diagrams counts once). */
function cutsOf(space: BalanceSpace, graph: RelatedGraph): { cuts: Cut[]; members: GraphElement[]; missing: number } {
  const byId = new Map(graph.elements.map((element) => [element.id, element]));
  const members = Array.from(new Set(space.members))
    .map((id) => byId.get(id))
    .filter((element): element is GraphElement => !!element);
  const inside = new Set(members.map((element) => element.id));
  // An interface is where the part that has it is, unless the space names it itself.
  const partOf = topOwners(graph.relationships, interfacesIn(graph));
  const standsFor = (id: string) => (inside.has(id) ? id : partOf(id));
  const seen = new Set<string>();
  const cuts: Cut[] = [];
  for (const relationship of graph.relationships) {
    if (relationship.kind === "generalization") continue;
    const ends = { source: standsFor(relationship.source), target: standsFor(relationship.target) };
    const sourceIn = inside.has(ends.source);
    const targetIn = inside.has(ends.target);
    if (sourceIn === targetIn) continue;
    const source = byId.get(ends.source);
    const target = byId.get(ends.target);
    if (!source || !target) continue;
    const key = relationship.key ?? relationship.id ?? `${relationship.source}>${relationship.name}>${relationship.target}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const at = (end: "source" | "target", readFrom: "outside" | "inside") =>
      Array.from(new Set([relationship[end], ends[end]])).flatMap((id) => {
        const holder = byId.get(id);
        return holder ? [{ readFrom, holder }] : [];
      });
    const holders = (from: "source" | "target", to: "source" | "target"): Cut["holders"] => [{ readFrom: "relationship", holder: relationship }, ...at(from, "outside"), ...at(to, "inside")];
    cuts.push(
      targetIn
        ? { relationship, direction: "in", inside: target, outside: source, holders: holders("source", "target") }
        : { relationship, direction: "out", inside: source, outside: target, holders: holders("target", "source") },
    );
  }
  return { cuts, members, missing: new Set(space.members).size - members.length };
}

/** What turns a held amount's growth a second into the unit of a flow; null when the two do not fit, 1 a second when a unit does not say. */
function heldRateFactor(heldUnit: string, flowUnit: string, attribute: GraphAttribute | undefined): number | null {
  if (!attribute) return 1;
  const flow = parseUnit(flowUnit);
  const growth = parseUnit(heldUnit ? `${heldUnit}/s` : "");
  if (flow && growth) return sameDimension(flow, growth) ? conversionFactor(growth, flow) : null;
  // Without units, the flow is taken to be in the time the stock's own rate is given in.
  const per = attribute.type === "stock" ? /\bper\s+(\w+)\s*$/i.exec(String(attribute.formula ?? ""))?.[1] : undefined;
  return secondsOf((per && timeUnitOf(per)) || "s");
}

/** What a flow added up over a span is given in, and the factor to it: the unit of what the space holds, or the flow's without its time. */
function totalUnit(unit: string, heldUnit: string, timeUnit: TimeUnit): { factor: number; unit: string } {
  const flow = parseUnit(unit);
  const total = parseUnit(heldUnit ? `${heldUnit}/s` : "");
  if (flow && total && sameDimension(flow, total)) return { factor: secondsOf(timeUnit) * conversionFactor(flow, total), unit: heldUnit };
  const per = /^(.*\S)\s*\/\s*(\w+)$/.exec(unit);
  const perUnit = per ? timeUnitOf(per[2]) : undefined;
  if (per && perUnit) return { factor: secondsOf(timeUnit) / secondsOf(perUnit), unit: per[1] };
  return { factor: 1, unit: unit ? `${unit}·${timeUnit}` : "" };
}

/** A quantity as it is balanced: one with a value for each entry of a list (#473), entry by entry. */
function entryQuantities(quantity: BalanceQuantity, cuts: Cut[], members: GraphElement[]): BalanceQuantity[] {
  const attributes = [...cuts.flatMap(({ holders }) => holders.map(({ holder }) => holder)), ...members].flatMap((holder) => holder.attributes ?? []);
  const from = unfoldedNamed(attributes, quantity.attribute);
  if (!from) return [quantity];
  const held = quantity.held;
  const heldFrom = held ? unfoldedNamed(attributes, held) : undefined;
  return from.list.entries.map((entry) => ({
    ...quantity,
    attribute: entryAttributeName(from.name, entry),
    ...(held && heldFrom?.list.id === from.list.id ? { held: entryAttributeName(heldFrom.name, entry) } : {}),
  }));
}

/** The curves a space shows: the ones it names, or those of its stocks. */
function curvesOf(space: BalanceSpace, members: GraphElement[], calculator: RelatedCalculator): SpaceCurveValues[] {
  const wanted = space.curves?.length
    ? space.curves.flatMap((curve) => {
        const element = calculator.element(curve.element);
        // One with a value for each entry of a list has a curve for each.
        const shown = element?.attributes.filter((candidate) => sameName(candidate.name ?? "", curve.attribute) || (candidate.of && sameName(candidate.of.name, curve.attribute)));
        return element && shown ? shown.map((attribute) => ({ element, attribute })) : [];
      })
    : members.flatMap((element) => element.attributes.filter((attribute) => attribute.type === "stock").map((attribute) => ({ element, attribute })));
  return wanted.slice(0, MAX_SPACE_CURVES).map(({ element, attribute }) => ({
    elementId: element.id,
    element: element.name,
    attributeId: attribute.id,
    attribute: attribute.name,
    unit: (attribute.unit ?? "").trim(),
    stock: attribute.type === "stock",
    points: calculator.curve(space.id, element.id, attribute.id),
  }));
}

/** Adds up what crosses the edge of a balance space, for each quantity it balances. */
export function balanceOf(space: BalanceSpace, graph: RelatedGraph, calculator = new RelatedCalculator(graph)): SpaceBalance {
  const { cuts, members, missing } = cutsOf(space, graph);

  /** The value as calculated, not as shown: rounding for display would add up to a false difference. */
  const numberAt = (element: GraphElement | null, attribute: GraphAttribute): number => {
    if (element && isCalculatedAttribute(attribute) && attribute.id) {
      try {
        const value = calculator.value(element.id, attribute.id);
        return typeof value === "number" ? value : Number.NaN;
      } catch {
        return Number.NaN;
      }
    }
    const text = attribute.value === null || attribute.value === undefined ? "" : String(attribute.value).trim();
    return text === "" ? Number.NaN : Number(text);
  };

  const read = (cut: Cut, name: string): Pick<BalanceCrossing, "readFrom" | "value" | "unit"> => {
    for (const { readFrom, holder } of cut.holders) {
      const attribute = holder.attributes?.find((candidate) => sameName(candidate.name ?? "", name));
      if (!attribute) continue;
      const link = readFrom === "relationship" && holder.id ? calculator.link(holder.id) : undefined;
      const number = numberAt(readFrom === "relationship" ? (link ?? null) : (holder as GraphElement), attribute);
      return { readFrom, value: Number.isFinite(number) ? number : null, unit: (attribute.unit ?? "").trim() };
    }
    return { readFrom: null, value: null, unit: "" };
  };

  const holdersOf = (name: string) =>
    members.flatMap((element) => {
      const attribute = element.attributes.find((candidate) => sameName(candidate.name ?? "", name) && isNumeric(candidate));
      return attribute ? [{ element, attribute }] : [];
    });

  const quantities = space.quantities.flatMap((quantity) => entryQuantities(quantity, cuts, members)).map((quantity): QuantityBalance => {
    const crossings = cuts.map((cut): BalanceCrossing => ({
      direction: cut.direction,
      relationship: cut.relationship.name,
      insideId: cut.inside.id,
      inside: cut.inside.name,
      outsideId: cut.outside.id,
      outside: cut.outside.name,
      ...read(cut, quantity.attribute),
    }));
    // A relationship where nothing has the attribute does not carry the quantity (a "delivers" beside the streams).
    const carrying = crossings.filter((crossing) => crossing.readFrom !== null);
    const total = (direction: "in" | "out") =>
      carrying.filter((crossing) => crossing.direction === direction).reduce((sum, crossing) => sum + (crossing.value ?? 0), 0);
    const into = total("in");
    const out = total("out");
    const problems: string[] = [];
    const holders = quantity.held ? holdersOf(quantity.held) : [];
    // Where nothing crosses but something is held, the space is closed: what it holds stays the same.
    if (carrying.length === 0 && holders.length === 0) {
      problems.push(
        cuts.length === 0
          ? "No relationship crosses the edge of this balance space."
          : `Nothing at the edge has an attribute "${quantity.attribute}".`,
      );
    }
    const empty = carrying.filter((crossing) => crossing.value === null);
    if (empty.length > 0) {
      const first = empty[0];
      const where = first.readFrom === "relationship" ? `"${first.relationship}"` : first.readFrom === "outside" ? first.outside : first.inside;
      problems.push(
        `"${quantity.attribute}" has no value at ${where}${empty.length > 1 ? ` and ${empty.length - 1} more` : ""}, so the balance is incomplete.`,
      );
    }
    const units = Array.from(new Set(carrying.map((crossing) => crossing.unit)));
    if (units.length > 1) {
      problems.push(`"${quantity.attribute}" crosses in different units (${units.map((unit) => unit || "none").join(", ")}), which cannot be added up.`);
    }
    const unit = units.length === 1 ? units[0] : "";
    if (quantity.held && holders.length === 0) problems.push(`No element inside has an attribute "${quantity.held}" that says how much it holds.`);
    const heldUnit = holders[0]?.attribute.unit?.trim() ?? "";
    // From how fast the held amount grows, a second, to the unit that crosses the edge.
    const perSecond = heldRateFactor(heldUnit, unit, holders[0]?.attribute);
    if (perSecond === null) problems.push(`"${quantity.held}" is in ${heldUnit} and "${quantity.attribute}" in ${unit}, so what the space holds cannot be compared with what crosses its edge.`);

    const now = () => {
      const sum = (direction: "in" | "out") => cuts.reduce((total, cut) => (cut.direction === direction ? total + (read(cut, quantity.attribute).value ?? 0) : total), 0);
      let [kept, held] = [0, 0];
      for (const { element, attribute } of holders) {
        try {
          held += numberAt(element, attribute);
          kept += calculator.changeOf(element.id, attribute.id) * (perSecond ?? 1);
        } catch {
          held = Number.NaN;
        }
      }
      return { in: sum("in"), out: sum("out"), kept, held: holders.length > 0 && Number.isFinite(held) ? held : null };
    };
    const points: BalanceOverTime["points"] = [];
    if (space.time && carrying.length + holders.length > 0) calculator.overTime(space.id, (time) => void points.push({ time, ...now() }));

    const last = points[points.length - 1];
    const totals = (): Pick<BalanceOverTime, "in" | "out" | "held" | "unit"> => {
      const { factor, unit: shown } = totalUnit(unit, heldUnit, space.time!.unit);
      const [totalIn, totalOut] = calculator.integrate(space.id, () => {
        const { in: inflow, out: outflow } = now();
        return [inflow * factor, outflow * factor];
      });
      const [start, end] = [points[0].held, last.held];
      return { in: totalIn, out: totalOut, held: start !== null && end !== null ? { start, end } : null, unit: shown };
    };
    const kept = last?.kept ?? 0;
    const largest = Math.max(Math.abs(into), Math.abs(out), Math.abs(kept), ...points.map((point) => Math.max(Math.abs(point.in), Math.abs(point.out), Math.abs(point.kept))));
    const close = (value: number) => Math.abs(value) <= BALANCE_TOLERANCE * Math.max(largest, 1e-9);
    const difference = out + kept - into;
    return {
      attribute: quantity.attribute,
      conserved: quantity.conserved,
      unit,
      in: into,
      out,
      kept,
      difference,
      balanced: close(difference),
      ...(space.time && last
        ? { over: { points, ...totals(), off: points.find((point) => !close(point.out + point.kept - point.in)) ?? null } }
        : {}),
      crossings: carrying,
      notCounted: crossings.filter((crossing) => crossing.readFrom === null),
      problems,
    };
  });

  // What the space could balance: number attributes that something at every carrying edge has.
  const counts = new Map<string, { name: string; count: number }>();
  for (const cut of cuts) {
    const names = new Set<string>();
    for (const { holder } of cut.holders) {
      for (const attribute of holder.attributes ?? []) {
        const name = (attribute.of?.name ?? attribute.name ?? "").trim();
        if (isNumeric(attribute) && name) names.add(name);
      }
    }
    for (const name of Array.from(names)) {
      const entry = counts.get(name.toLowerCase());
      if (entry) entry.count += 1;
      else counts.set(name.toLowerCase(), { name, count: 1 });
    }
  }
  const candidates = Array.from(counts.values())
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .map((entry) => entry.name);

  const stockProblem = calculator.spaceProblems().find((problem) => problem.spaceId === space.id)?.message;
  return {
    id: space.id,
    name: space.name,
    ...(space.time ? { time: space.time, curves: curvesOf(space, members, calculator) } : {}),
    ...(stockProblem ? { stockProblem } : {}),
    ...(space.description ? { description: space.description } : {}),
    members: members.map((element) => element.id),
    missing,
    crossings: cuts.length,
    quantities,
    candidates,
  };
}

/** A relationship across the edge, read the way it points. */
export const crossingName = ({ direction, relationship, inside, outside }: BalanceCrossing) =>
  (direction === "in" ? [outside, relationship, inside] : [inside, relationship, outside]).filter((part) => part.trim()).join(" ");

const NAMED_CROSSINGS = 3;

/**
 * Which relationships across the edge a balance does not count (#605), as a
 * sentence; null when it counts all. One may rightly carry nothing (a
 * "delivers" beside the streams), or it was forgotten: only the reader knows.
 */
export function notCountedText({ attribute, crossings, notCounted }: QuantityBalance): string | null {
  // Where none has it, the balance says that instead.
  if (notCounted.length === 0 || crossings.length === 0) return null;
  const named = notCounted.slice(0, NAMED_CROSSINGS).map((crossing) => `"${crossingName(crossing)}"`);
  const more = notCounted.length - named.length;
  const list = more > 0 ? `${named.join(", ")} and ${more} more` : named.length > 1 ? `${named.slice(0, -1).join(", ")} and ${named[named.length - 1]}` : named[0];
  return `${list} ${notCounted.length === 1 ? "has" : "have"} no "${attribute}" and ${notCounted.length === 1 ? "is" : "are"} not counted.`;
}

/** A number as a balance shows it: six significant digits, no trailing zeros. */
export function formatBalanceNumber(value: number): string {
  if (!Number.isFinite(value)) return "";
  if (value === 0) return "0";
  const rounded = Number(value.toPrecision(6));
  return Math.abs(rounded) >= 1e9 || Math.abs(rounded) < 1e-4 ? rounded.toExponential() : String(rounded);
}

/** What a value of a curve reads: next to nothing beside the curve's largest value, it is what calculating in steps left of 0 (#557). */
export function formatCurveNumber(value: number, points: ReadonlyArray<{ value: number | null }>): string {
  const largest = points.reduce((most, point) => Math.max(most, Math.abs(point.value ?? 0)), 0);
  return formatBalanceNumber(Math.abs(value) < 1e-9 * largest ? 0 : value);
}

export interface BalanceIssue {
  spaceId: string;
  space: string;
  severity: "error" | "warning";
  message: string;
}

/** What Validate reports for the balance spaces of a model. */
export function balanceIssues(balances: SpaceBalance[]): BalanceIssue[] {
  const issues: BalanceIssue[] = [];
  for (const balance of balances) {
    const issue = (severity: BalanceIssue["severity"], message: string) =>
      issues.push({ spaceId: balance.id, space: balance.name, severity, message });
    if (balance.members.length === 0) {
      issue("warning", `Balance space "${balance.name}" has no elements inside.`);
      continue;
    }
    if (balance.stockProblem) issue("error", `The stocks of balance space "${balance.name}" have no values. ${balance.stockProblem}`);
    for (const quantity of balance.quantities) {
      for (const problem of quantity.problems) issue("warning", `Balance space "${balance.name}": ${problem}`);
      const off = quantity.over ? quantity.over.off : quantity.balanced ? null : quantity;
      if (quantity.conserved && quantity.problems.length === 0 && off) {
        const unit = quantity.unit ? ` ${quantity.unit}` : "";
        const difference = off.out + off.kept - off.in;
        const amount = (value: number) => `${formatBalanceNumber(value)}${unit}`;
        const when = quantity.over && balance.time ? ` at ${formatBalanceNumber(quantity.over.off!.time)} ${balance.time.unit}` : "";
        // Nothing says what the space holds, and that is what a balance over time turns on.
        const left = notCountedText(quantity);
        const hint = quantity.over && !quantity.over.held ? " If the elements inside come to hold more or less of it, say which attribute holds it." : "";
        issue(
          "error",
          `Balance space "${balance.name}" does not balance "${quantity.attribute}"${when}: ${amount(off.in)} goes in${off.kept ? "," : " and"} ${amount(off.out)} comes out${off.kept ? ` and what is inside ${off.kept > 0 ? "grows" : "shrinks"} by ${amount(Math.abs(off.kept))}` : ""}, so ${amount(Math.abs(difference))} ${difference > 0 ? "appears" : "is lost"} inside.${left ? ` ${left}` : ""}${hint}`,
        );
      }
    }
  }
  return issues;
}

export const spaceBalanceSchema: z.ZodType<SpaceBalance> = z.any();
