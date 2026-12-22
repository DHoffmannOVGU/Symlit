/**
 * How sure is this number? (an experiment). Early in a design most entered
 * numbers are guesses, but a model calculates with them as if they were
 * measured. Here every entered number gets a width: the one somebody said, its
 * range where the model gives one, or else the one that can be read off how
 * it was written ("90" is rounder than "87.4"). The model is then calculated
 * many times with values drawn from those widths, which shows
 *
 * - how far a calculated number can move, and in how many of 100 cases a rule
 *   holds, and
 * - which guess to ask about first: the one that would narrow the result most
 *   if it were known.
 *
 * Nothing here knows about the calculator's insides, and nothing is written.
 * Draws come from seeds made of the guesses' own names, so the same question
 * always gets the same answer and changing one guess does not shake the rest.
 */
import { z } from "zod";
import { cleanMetadata } from "./attribute-metadata";
import { cleanRange } from "./attribute-range";
import type { ModelRule } from "./contracts";
import type { Expr } from "./expression";
import {
  isCalculatedAttribute,
  isOfTargetType,
  RelatedCalculator,
  resolveAttributeReference,
  type GraphAttribute,
  type GraphElement,
  type RelatedGraph,
} from "./related-formula";
import { asRuleSeesIt, ruleConditionOf, ruleHolds } from "./rule-evaluation";

/** How often the model is calculated for one answer. */
export const DRAWS = 400;
/** A result is shown as this many equally likely cases. */
export const CASES = 100;
/** How many guesses are looked at one by one as "what if this were known". */
const MOST_ASKED = 8;

/** What somebody said about a guess: a width to both sides (0: exact), or its least and most. */
export const saidWidthSchema = z.object({
  by: z.number().min(0).max(1).optional(),
  low: z.number().finite().optional(),
  high: z.number().finite().optional(),
  /** Of a number that is the same on many elements: each differs for itself, instead of all together. */
  apart: z.boolean().optional(),
});
export type SaidWidth = z.infer<typeof saidWidthSchema>;

export const howSureInputSchema = z.object({
  said: z.record(z.string(), saidWidthSchema).default({}),
  /** The width of numbers nobody said anything about: as they are written, or a share to both sides. */
  rest: z.union([z.literal("written"), z.number().min(0).max(1)]).default("written"),
});
export type HowSureInput = z.infer<typeof howSureInputSchema>;

/** The rules that look at a set of elements: a diagram's own rules look at its elements, a metamodel's at all. */
export interface SureScope {
  rules: ModelRule[];
  elementIds: string[];
}

export type WidthSource = "said" | "range" | "written" | "rest" | "exact";

/** An entered number (or several that are one question) with its width. */
export interface Guess {
  key: string;
  /** One number, one number that many elements carry alike, or percentages that add up to 100. */
  kind: "one" | "alike" | "split";
  name: string;
  /** What it is a number of: an element, "all 165 Wind turbine elements", "“followed by” from Triage". */
  of: string;
  /** The element to open for it. */
  elementId: string;
  unit?: string;
  value: number;
  /** Of a split: its parts. */
  parts?: Array<{ name: string; value: number }>;
  /** How many places in the model it stands for. */
  places: number;
  low: number;
  high: number;
  from: WidthSource;
  /** Where the width comes from, in words. */
  why: string;
  apart: boolean;
  /** The Source noted on the attribute, where there is one. */
  source?: string;
}

export type SureOperator = "<" | "<=" | ">" | ">=";

/** A calculated number, or a rule for one element, over all draws. */
export interface Outcome {
  id: string;
  kind: "rule" | "value";
  title: string;
  element: string;
  elementId: string;
  elementType: string;
  /** What a rule gives when it holds. */
  gives?: "issue" | "tag";
  /** The number shown: of a rule, the side of its comparison that moves. */
  subject?: string;
  unit?: string;
  /** Set on a rule that compares by size: it holds where `case operator limit`. */
  operator?: SureOperator;
  limit?: number;
  /** With every number exactly as entered. */
  asWritten: number | null;
  holdsAsWritten?: boolean;
  /** The result in 100 equally likely cases, lowest first; null where a rule is only yes or no. */
  cases: number[] | null;
  /** In how many of 100 cases the rule holds. */
  chance?: number;
  /** The guesses it was calculated from. */
  guesses: string[];
}

/** One guess, as a question to ask. */
export interface Ask {
  key: string;
  /** How much narrower the result gets once it is known, 0 to 1. Of a yes-or-no rule: how much of the doubt it carries. */
  narrows: number;
  /** The result in 100 cases with this guess known to be as entered. */
  cases: number[] | null;
  /** The value from which it turns the rule on its own, everything else as entered. */
  turns?: { at: number; holds: "above" | "below" };
}

export interface HowSureOverview {
  guesses: Guess[];
  outcomes: Outcome[];
}

export interface HowSureAnswer {
  outcome: Outcome;
  asks: Ask[];
  /** How many of the guesses behind it hardly change it. */
  hardlyMatter: number;
}

const numberOf = (raw: unknown): number | null => {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== "string" || raw.trim() === "") return null;
  const number = Number(raw.trim());
  return Number.isFinite(number) ? number : null;
};

/** Without the last digits of binary arithmetic: 0.1 + 0.2 is 0.3. */
const tidy = (value: number) => Number(value.toPrecision(12));

/** A number that counts things ("24 cubicles", "4 patients/nurse", "3"): whole, small, and in no unit but words. */
export function isCount(value: number, unit: string | undefined): boolean {
  if (!Number.isInteger(value) || Math.abs(value) >= 100) return false;
  const text = unit?.trim() ?? "";
  return text === "" || text.split("/").every((word) => /^[\p{L} ]{4,}$/u.test(word.trim()));
}

/**
 * The width a number was written with. The last digit that is not a filling
 * zero says what it was rounded to (a 5 there: people round to fives), and the
 * true value lies within half of that, but never more than a tenth away:
 * "87.4" is 87.35 to 87.45, "90" is 85 to 95, "300" is 270 to 330.
 */
export function widthAsWritten(text: string): { half: number; step: number } {
  const value = Math.abs(Number(text));
  if (!Number.isFinite(value) || value === 0) return { half: 0, step: 0 };
  const plain = text.trim().toLowerCase();
  const digits = plain.replace(/^[+-]/, "").split("e")[0];
  const [whole, decimals] = digits.split(".");
  let step: number;
  if (decimals !== undefined && decimals !== "") {
    step = 10 ** -decimals.length;
  } else {
    const zeros = /0*$/.exec(whole)![0].length;
    const last = whole[whole.length - zeros - 1];
    step = 10 ** zeros;
    if (last === "5" && whole.length - zeros > 1) step *= 5;
  }
  const exponent = plain.includes("e") ? Number(plain.split("e")[1]) : 0;
  step *= 10 ** (Number.isFinite(exponent) ? exponent : 0);
  return { half: tidy(Math.min(step / 2, value / 10)), step: tidy(step) };
}

const OPERATORS: Record<string, SureOperator> = {
  "less-than": "<",
  "less-than-or-equal": "<=",
  "greater-than": ">",
  "greater-than-or-equal": ">=",
};
const TURNED: Record<SureOperator, SureOperator> = { "<": ">", "<=": ">=", ">": "<", ">=": "<=" };

/** Whether a case is one in which the rule holds. */
export function caseHolds(value: number, operator: SureOperator, limit: number): boolean {
  if (operator === "<") return value < limit;
  if (operator === "<=") return value <= limit;
  if (operator === ">") return value > limit;
  return value >= limit;
}

/** A seed from a text (FNV-1a). */
function seedOf(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  return hash >>> 0;
}

/** Random numbers from a seed (mulberry32). */
function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** `count` numbers between 0 and 1, one in each equal slice of it, in an order of their own: even without many draws. */
function spreadEvenly(seed: number, count: number): number[] {
  const random = randomFrom(seed);
  const slices = Array.from({ length: count }, (_, index) => (index + random()) / count);
  for (let index = count - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    [slices[index], slices[other]] = [slices[other], slices[index]];
  }
  return slices;
}

/** A value of a triangle over low..high with its peak at the entered value: near it is likelier than far. */
export function triangleAt(u: number, low: number, likely: number, high: number): number {
  if (high <= low) return likely;
  const peak = Math.min(high, Math.max(low, likely));
  const turn = (peak - low) / (high - low);
  return u < turn ? low + Math.sqrt(u * (high - low) * (peak - low)) : high - Math.sqrt((1 - u) * (high - low) * (high - peak));
}

/** The values as `CASES` equally likely ones, lowest first. */
export function casesOf(values: number[]): number[] {
  const sorted = [...values].sort((a, b) => a - b);
  return Array.from({ length: CASES }, (_, index) => {
    const at = ((index + 0.5) / CASES) * sorted.length - 0.5;
    const below = Math.max(0, Math.floor(at));
    const above = Math.min(sorted.length - 1, below + 1);
    return tidy(sorted[below] + (sorted[above] - sorted[below]) * Math.max(0, at - below));
  });
}

/** From the 10th to the 90th of 100 cases. */
export const middleOf = (cases: readonly number[]) => ({ low: cases[9], high: cases[90] });
const widthOf = (cases: readonly number[]) => middleOf(cases).high - middleOf(cases).low;

/** One entered number in the graph: the attribute whose value is set for each draw. */
interface Place {
  attribute: GraphAttribute;
  /** Where it was read from, as tracedGraph reports it. */
  id: string;
  text: string;
  value: number;
  unit: string;
  elementId: string;
  elementName: string;
  elementType: string;
  /** Of a relationship's attribute. */
  /** Of a number that is a part of a split: which part. The same relationship drawn in another diagram is the same one. */
  part?: string;
  link?: { name: string; source: string; target: string; sourceName: string; targetName: string };
}

interface Drawn {
  guess: Guess;
  places: Place[];
  /** Per place: its least and most. */
  widths: Array<{ low: number; high: number }>;
  /** Per place its value in each draw. */
  values: number[][];
  whole: boolean;
}

interface Plan {
  outcome: Omit<Outcome, "asWritten" | "cases" | "guesses">;
  /** For a value: the attribute. For a rule: its condition, and its two sides where it compares by size. */
  attributeId?: string;
  target?: string;
  condition?: Expr | null;
  sides?: { left: Expr; right: Expr; operator: SureOperator; leftName: string; rightName: string };
}

/** What a plan gives in one draw. */
interface Reading {
  value: number | null;
  left?: number | null;
  right?: number | null;
  holds?: boolean;
}

const placeId = (holder: string, attributeId: string) => `${holder}\u0000${attributeId}`;

/** The graph with attributes of its own, so that values can be set without touching the caller's. */
function ownGraph(graph: RelatedGraph): RelatedGraph {
  return {
    ...graph,
    elements: graph.elements.map((element) => ({ ...element, attributes: element.attributes.map((attribute) => ({ ...attribute })) })),
    relationships: graph.relationships.map((relationship) => ({
      ...relationship,
      ...(relationship.attributes ? { attributes: relationship.attributes.map((attribute) => ({ ...attribute })) } : {}),
    })),
  };
}

export class HowSure {
  private readonly graph: RelatedGraph;
  private readonly drawn: Drawn[] = [];
  private readonly guessOfPlace = new Map<string, Drawn>();
  private readonly plans: Plan[] = [];
  private readonly names: Map<string, string>;

  constructor(
    source: RelatedGraph,
    scopes: readonly SureScope[],
    private readonly input: HowSureInput = { said: {}, rest: "written" },
  ) {
    this.graph = ownGraph(source);
    this.names = new Map(this.graph.elements.map((element) => [element.id, element.name.trim() || "an unnamed element"]));
    const limits = this.readRules(scopes);
    this.readValues();
    this.readGuesses(limits);
  }

  /* ---- what the model holds ---- */

  /** Plans one outcome per rule and element. Gives the entered numbers that rules measure against: demands, not guesses. */
  private readRules(scopes: readonly SureScope[]): Set<string> {
    const elements = new Map(this.graph.elements.map((element) => [element.id, element]));
    const limits = new Set<string>();
    const seen = new Set<string>();
    for (const scope of scopes) {
      for (const rule of scope.rules) {
        if (!rule.enabled || rule.check || !rule.outcome) continue;
        let condition: Expr | null;
        try {
          condition = ruleConditionOf(rule);
        } catch {
          continue;
        }
        if (!condition) continue;
        for (const elementId of scope.elementIds) {
          const element = elements.get(elementId);
          const id = `rule:${rule.id}:${elementId}`;
          if (!element || seen.has(id)) continue;
          if (!isOfTargetType(element, rule.targetType ?? "all", this.graph.typeParents, this.graph.typeNames)) continue;
          seen.add(id);
          for (const limit of limitsOf(condition, element)) limits.add(placeId(element.id, limit.id));
          const operator = condition.kind === "compare" ? OPERATORS[condition.operator] : undefined;
          const right = condition.kind === "compare" ? condition.right : null;
          const sides =
            condition.kind === "compare" && operator && right
              ? { left: condition.left, right, operator, leftName: sideName(condition.left, element), rightName: sideName(right, element) }
              : undefined;
          const unit = sides ? (attributeOfSide(sides.left, element)?.unit?.trim() || attributeOfSide(sides.right, element)?.unit?.trim()) : undefined;
          this.plans.push({
            outcome: {
              id,
              kind: "rule",
              title: rule.name,
              element: this.names.get(elementId)!,
              elementId,
              elementType: element.type,
              gives: rule.outcome.kind,
              ...(unit ? { unit } : {}),
            },
            target: rule.targetType,
            condition,
            sides,
          });
        }
      }
    }
    return limits;
  }

  private readValues() {
    for (const element of this.graph.elements) {
      for (const attribute of element.attributes) {
        if (!isCalculatedAttribute(attribute)) continue;
        this.plans.push({
          outcome: {
            id: `value:${element.id}:${attribute.id}`,
            kind: "value",
            title: attribute.name,
            element: this.names.get(element.id)!,
            elementId: element.id,
            elementType: element.type,
            subject: attribute.name,
            ...(attribute.unit?.trim() ? { unit: attribute.unit.trim() } : {}),
          },
          attributeId: attribute.id,
        });
      }
    }
  }

  /** Every entered number of an element or a relationship. */
  private placesOf(): Place[] {
    const places: Place[] = [];
    const add = (holder: string, attribute: GraphAttribute, rest: Omit<Place, "attribute" | "id" | "text" | "value" | "unit">) => {
      const value = attribute.type === "number" || (attribute.type === undefined && rest.link) ? numberOf(attribute.value) : null;
      if (value === null) return;
      places.push({ ...rest, attribute, id: placeId(holder, attribute.id), text: String(attribute.value).trim(), value, unit: attribute.unit?.trim() ?? "" });
    };
    for (const element of this.graph.elements) {
      for (const attribute of element.attributes) {
        add(element.id, attribute, { elementId: element.id, elementName: this.names.get(element.id)!, elementType: element.type });
      }
    }
    this.graph.relationships.forEach((relationship, index) => {
      const sourceName = this.names.get(relationship.source);
      const targetName = this.names.get(relationship.target);
      if (!sourceName || !targetName) return;
      for (const attribute of relationship.attributes ?? []) {
        add(`link ${index}`, attribute, {
          elementId: relationship.source,
          elementName: sourceName,
          elementType: "",
          link: { name: relationship.name.trim(), source: relationship.source, target: relationship.target, sourceName, targetName },
        });
      }
    });
    return places;
  }

  /** Puts the entered numbers together into guesses, and gives each its width and its draws. */
  private readGuesses(limits: ReadonlySet<string>) {
    const places = this.placesOf();
    const taken = new Set<Place>();
    const grouped = (keyOf: (place: Place) => string | null) => {
      const groups = new Map<string, Place[]>();
      for (const place of places) {
        const key = taken.has(place) ? null : keyOf(place);
        if (key !== null) groups.set(key, [...(groups.get(key) ?? []), place]);
      }
      return groups;
    };
    const take = (guess: Omit<Guess, "low" | "high" | "from" | "why" | "apart">, members: Place[]) => {
      members.forEach((place) => taken.add(place));
      this.addGuess(guess, members, limits);
    };

    // Percentages that add up to 100 are one question ("how do they split?") and keep adding up to 100:
    // on the relationships from an element, on those to it (who owns how much), or on the elements of a type.
    const percent = (keyOf: (place: Place) => string | null) => grouped((place) => (place.unit === "%" ? keyOf(place) : null));
    const takeSplits = (groups: Map<string, Place[]>, partOf: (place: Place) => { id: string; name: string }, of: (first: Place, parts: number) => string, fewest: number) => {
      for (const [key, group] of Array.from(groups)) {
        const parts = new Map<string, { name: string; value: number }>();
        for (const place of group) {
          const { id, name } = partOf(place);
          place.part = id;
          parts.set(id, { name, value: place.value });
        }
        const sum = Array.from(parts.values()).reduce((total, part) => total + part.value, 0);
        if (Math.abs(sum - 100) > 0.05 || parts.size < fewest) continue;
        const [first] = group;
        take(
          {
            key,
            kind: "split",
            name: first.attribute.name,
            of: of(first, parts.size),
            elementId: first.elementId,
            unit: "%",
            value: 100,
            parts: Array.from(parts.values()),
            places: parts.size,
            ...sourceOf(first),
          },
          group,
        );
      }
    };
    takeSplits(
      percent(({ link, attribute }) => (link ? `split\t${link.source}\t${link.name}\t${attribute.name}` : null)),
      ({ link }) => ({ id: link!.target, name: link!.targetName }),
      ({ link }) => `“${link!.name}” from ${link!.sourceName}`,
      1,
    );
    takeSplits(
      percent(({ link, attribute }) => (link ? `split to\t${link.target}\t${link.name}\t${attribute.name}` : null)),
      ({ link }) => ({ id: link!.source, name: link!.sourceName }),
      ({ link }) => `“${link!.name}” to ${link!.targetName}`,
      2,
    );
    takeSplits(
      percent(({ link, elementType, attribute }) => (link ? null : `split\t${elementType}\t${attribute.name}`)),
      ({ elementId, elementName }) => ({ id: elementId, name: elementName }),
      ({ elementType }, parts) => `the ${parts} ${elementType} elements`,
      2,
    );

    // The same number on every element of a type is one thing somebody assumed, not many.
    const ofType = grouped((place) => (place.link ? null : `alike\t${place.elementType}\t${place.attribute.name}`));
    for (const [key, group] of Array.from(ofType)) {
      if (group.length < 3 || group.some((place) => place.text !== group[0].text || place.unit !== group[0].unit)) continue;
      const [first] = group;
      take(
        {
          key,
          kind: "alike",
          name: first.attribute.name,
          of: `all ${group.length} ${first.elementType} elements`,
          elementId: first.elementId,
          ...(first.unit ? { unit: first.unit } : {}),
          value: first.value,
          places: group.length,
          ...sourceOf(first),
        },
        group,
      );
    }

    // The rest stands for itself; a relationship drawn in several diagrams once.
    const single = grouped((place) =>
      place.link
        ? `link\t${place.link.source}\t${place.link.target}\t${place.link.name}\t${place.attribute.name}\t${place.text}`
        : `one\t${place.elementId}\t${place.attribute.id}`,
    );
    for (const [key, group] of Array.from(single)) {
      const [first] = group;
      take(
        {
          key,
          kind: "one",
          name: first.attribute.name,
          of: first.link ? `“${first.link.name}” from ${first.link.sourceName} to ${first.link.targetName}` : first.elementName,
          elementId: first.elementId,
          ...(first.unit ? { unit: first.unit } : {}),
          value: first.value,
          places: 1,
          ...sourceOf(first),
        },
        group,
      );
    }
  }

  private addGuess(about: Omit<Guess, "low" | "high" | "from" | "why" | "apart">, places: Place[], limits: ReadonlySet<string>) {
    const said = this.input.said[about.key];
    const whole = about.kind !== "split" && isCount(about.value, about.unit);
    const isLimit = places.every((place) => limits.has(place.id));
    const width = (place: Place) => this.widthOf(place, said, { whole, isLimit, split: about.kind === "split" });
    const widths = places.map(width);
    const [first] = widths;
    const apart = about.kind === "alike" && said?.apart === true;
    // Together: every place moves by the same draw. A split's parts and an
    // "apart" number's places each have their own.
    const seedFor = (place: Place, index: number) =>
      about.kind === "split" ? `${about.key}\t${place.part}` : apart ? `${about.key}\t${index}` : about.key;
    const sampled = new Map<string, number[]>();
    const values = places.map((place, index) => {
      const { low, high } = widths[index];
      if (high <= low) return [];
      const seed = seedFor(place, index);
      let slices = sampled.get(seed);
      if (!slices) sampled.set(seed, (slices = spreadEvenly(seedOf(seed), DRAWS)));
      return slices.map((u) => {
        const value = triangleAt(u, low, place.value, high);
        return whole ? Math.round(value) : tidy(value);
      });
    });
    if (about.kind === "split" && values.some((list) => list.length > 0)) keepAddingUp(places, values);
    const drawn: Drawn = {
      guess: { ...about, low: first.low, high: first.high, from: first.from, why: first.why, apart },
      places,
      widths,
      values,
      whole,
    };
    this.drawn.push(drawn);
    for (const place of places) this.guessOfPlace.set(place.id, drawn);
  }

  private widthOf(
    place: Place,
    said: SaidWidth | undefined,
    { whole, isLimit, split }: { whole: boolean; isLimit: boolean; split: boolean },
  ): { low: number; high: number; from: WidthSource; why: string } {
    const { value } = place;
    // A percentage stays one, and what is written as positive stays so.
    const within = (low: number, high: number, from: WidthSource, why: string) => ({
      low: tidy(value >= 0 ? Math.max(0, low) : low),
      high: tidy(place.unit === "%" && value >= 0 && value <= 100 ? Math.min(100, high) : high),
      from,
      why,
    });
    const share = (by: number) => Math.abs(value) * by;
    if (said?.low !== undefined && said.high !== undefined && said.low <= said.high) return within(said.low, said.high, "said", "you said so");
    if (said?.by !== undefined) return within(value - share(said.by), value + share(said.by), "said", said.by === 0 ? "you said it is exact" : "you said so");
    if (split && value === 100) return { low: 100, high: 100, from: "exact", why: "everything goes this way" };
    const range = cleanRange(place.attribute.range);
    if (range?.min !== undefined && range.max !== undefined && Number(range.min) < Number(range.max)) {
      return within(Number(range.min), Number(range.max), "range", "its range in the model");
    }
    if (value === 0) return { low: 0, high: 0, from: "exact", why: "it is zero" };
    if (isLimit) return { low: value, high: value, from: "exact", why: "a rule measures against it, so it is a demand and not a guess" };
    if (whole) return { low: value, high: value, from: "exact", why: "it counts things" };
    if (this.input.rest !== "written") return within(value - share(this.input.rest), value + share(this.input.rest), "rest", "nobody said how sure it is");
    const { half, step } = widthAsWritten(place.text);
    const nearest = `it is written to the nearest ${step.toLocaleString("en-US", { maximumFractionDigits: 10 })}`;
    return within(value - half, value + half, "written", half < step / 2 ? "it is a round number, taken as off by a tenth at most" : nearest);
  }

  /* ---- calculating ---- */

  /** Sets every guess to its value in a draw (null: as entered), except the one that is taken as known. */
  private set(draw: number | null, known?: Drawn) {
    for (const drawn of this.drawn) {
      drawn.places.forEach((place, index) => {
        const values = drawn.values[index];
        if (values.length === 0) return;
        place.attribute.value = draw === null || drawn === known ? place.text : String(values[draw]);
      });
    }
  }

  private read(plan: Plan, calculator: RelatedCalculator, graph = this.graph): Reading {
    const { elementId } = plan.outcome;
    const number = (work: () => unknown) => {
      try {
        const value = work();
        return typeof value === "number" && Number.isFinite(value) ? value : null;
      } catch {
        return null;
      }
    };
    if (plan.attributeId) return { value: number(() => calculator.value(elementId, plan.attributeId!)) };
    const stored = calculator.element(elementId);
    if (!stored) return { value: null, holds: false };
    const element = asRuleSeesIt(stored, plan.target, plan.condition ?? null, graph);
    let holds = false;
    try {
      holds = ruleHolds(plan.condition ?? null, element, calculator);
    } catch {
      // A rule that cannot be worked out does not hold, as in the editor.
    }
    if (!plan.sides) return { value: null, holds };
    return {
      value: null,
      holds,
      left: number(() => calculator.evaluateFor(element, plan.sides!.left)),
      right: number(() => calculator.evaluateFor(element, plan.sides!.right)),
    };
  }

  /** What each plan rests on: calculated once over numbers that report being read, by a calculator of its own. */
  private readsOf(plans: Plan[]): string[][] {
    this.set(null);
    const traced = ownGraph(this.graph);
    const reads = new Set<string>();
    const watch = (holder: string, attributes: GraphAttribute[] | undefined) =>
      attributes?.forEach((attribute) => {
        const guess = this.guessOfPlace.get(placeId(holder, attribute.id));
        if (!guess) return;
        const { value } = attribute;
        Object.defineProperty(attribute, "value", { enumerable: true, get: () => (reads.add(guess.guess.key), value) });
      });
    traced.elements.forEach((element) => watch(element.id, element.attributes));
    traced.relationships.forEach((relationship, index) => watch(`link ${index}`, relationship.attributes));
    return plans.map((plan) => {
      const calculator = new RelatedCalculator(traced);
      reads.clear();
      this.read(plan, calculator, traced);
      return Array.from(reads);
    });
  }

  /** The readings of some plans in every draw, and as entered. */
  private run(plans: Plan[], known?: Drawn): { asWritten: Reading[]; draws: Reading[][] } {
    this.set(null);
    const entered = new RelatedCalculator(this.graph);
    const asWritten = plans.map((plan) => this.read(plan, entered));
    const draws: Reading[][] = plans.map(() => []);
    for (let draw = 0; draw < DRAWS; draw++) {
      this.set(draw, known);
      const calculator = new RelatedCalculator(this.graph);
      plans.forEach((plan, index) => draws[index].push(this.read(plan, calculator)));
    }
    this.set(null);
    return { asWritten, draws };
  }

  /** The outcome a plan's readings make. */
  private outcomeOf(plan: Plan, asWritten: Reading, draws: Reading[], guesses: string[]): { outcome: Outcome; numbers: Array<number | null> } {
    const chance = Math.round((100 * draws.filter((reading) => reading.holds).length) / draws.length);
    const rule = plan.outcome.kind === "rule" ? { holdsAsWritten: asWritten.holds === true } : {};
    const shown = shownNumber(plan, asWritten, draws);
    const numbers = shown.numbers;
    const known = numbers.filter((value): value is number => value !== null);
    // A result that is missing in many draws has no honest picture.
    const cases = known.length > draws.length * 0.9 ? casesOf(known) : null;
    const compares = shown.operator !== undefined && shown.limit !== undefined;
    return {
      numbers,
      outcome: {
        ...plan.outcome,
        ...rule,
        ...(shown.subject ? { subject: shown.subject } : {}),
        ...(compares && cases ? { operator: shown.operator, limit: shown.limit } : {}),
        ...(plan.outcome.kind === "rule"
          ? { chance: compares && cases ? cases.filter((value) => caseHolds(value, shown.operator!, shown.limit!)).length : chance }
          : {}),
        asWritten: shown.asWritten,
        cases: plan.outcome.kind === "value" || compares ? cases : null,
        guesses,
      },
    };
  }

  private rough(keys: readonly string[]): string[] {
    const wide = new Set(this.drawn.filter((drawn) => drawn.values.some((values) => values.length > 0)).map((drawn) => drawn.guess.key));
    return keys.filter((key) => wide.has(key));
  }

  /** Every rule and calculated number that rests on a guess with a width. */
  overview(): HowSureOverview {
    const reads = this.readsOf(this.plans);
    const moving = this.plans.map((plan, index) => ({ plan, guesses: this.rough(reads[index]) })).filter(({ guesses }) => guesses.length > 0);
    const { asWritten, draws } = this.run(moving.map(({ plan }) => plan));
    const outcomes = moving
      .map(({ plan, guesses }, index) => this.outcomeOf(plan, asWritten[index], draws[index], guesses).outcome)
      .filter((outcome) => outcome.kind === "rule" || (outcome.cases !== null && outcome.cases[CASES - 1] > outcome.cases[0]));
    return { guesses: this.drawn.map((drawn) => drawn.guess), outcomes };
  }

  /** One outcome, with the guesses behind it in the order they are worth asking about. */
  answer(outcomeId: string): HowSureAnswer | null {
    const plan = this.plans.find((candidate) => candidate.outcome.id === outcomeId);
    if (!plan) return null;
    const guesses = this.rough(this.readsOf([plan])[0]);
    const { asWritten, draws } = this.run([plan]);
    const { outcome, numbers } = this.outcomeOf(plan, asWritten[0], draws[0], guesses);
    const signal = outcome.cases ? numbers : draws[0].map((reading) => (reading.holds ? 1 : 0));
    const ranked = guesses
      .map((key) => this.drawn.find((drawn) => drawn.guess.key === key)!)
      .map((drawn) => ({ drawn, carries: carried(drawn, signal) }))
      .sort((a, b) => b.carries - a.carries);
    const asks: Ask[] = [];
    for (const { drawn, carries } of ranked.slice(0, MOST_ASKED)) {
      const ask: Ask = { key: drawn.guess.key, narrows: carries, cases: null };
      if (outcome.cases) {
        const known = this.outcomeOf(plan, asWritten[0], this.run([plan], drawn).draws[0], guesses);
        // Shown the same way as before: a rule whose one side stops moving must not change what its number is.
        const cases = known.outcome.subject === outcome.subject ? known.outcome.cases : null;
        const before = widthOf(outcome.cases);
        ask.cases = cases;
        if (cases) ask.narrows = before > 0 ? Math.max(0, 1 - widthOf(cases) / before) : 0;
      }
      const turns = plan.outcome.kind === "rule" ? this.turning(plan, drawn) : undefined;
      if (turns) ask.turns = turns;
      asks.push(ask);
    }
    const worth = asks.filter((ask) => ask.narrows >= 0.01 || ask.turns).sort((a, b) => b.narrows - a.narrows);
    return { outcome, asks: worth, hardlyMatter: guesses.length - worth.length };
  }

  /** Where a guess turns a rule on its own: looked for between its least and its most, everything else as entered. */
  private turning(plan: Plan, drawn: Drawn): Ask["turns"] {
    if (drawn.guess.kind === "split" || drawn.guess.apart) return undefined;
    const { low, high } = drawn.guess;
    const holdsAt = (value: number) => {
      this.set(null);
      drawn.places.forEach((place) => (place.attribute.value = String(value)));
      const holds = this.read(plan, new RelatedCalculator(this.graph)).holds === true;
      drawn.places.forEach((place) => (place.attribute.value = place.text));
      return holds;
    };
    const [atLow, atHigh] = [holdsAt(low), holdsAt(high)];
    if (atLow === atHigh) return undefined;
    let [from, to] = [low, high];
    for (let step = 0; step < 14; step++) {
      const middle = (from + to) / 2;
      if (holdsAt(middle) === atLow) from = middle;
      else to = middle;
    }
    const at = drawn.whole ? (atHigh ? Math.ceil(to) : Math.floor(from)) : roundedFor(high - low, (from + to) / 2);
    return { at, holds: atHigh ? "above" : "below" };
  }
}

/** A value as finely as a question about a span of this width needs it: about a twentieth of it. */
const roundedFor = (width: number, value: number) => {
  const step = 10 ** Math.floor(Math.log10(width / 20));
  return tidy(Math.round(value / step) * step);
};

/** Which number of a rule's comparison is shown: the side that moves, against the one that stands; where both move, their difference. */
function shownNumber(
  plan: Plan,
  asWritten: Reading,
  draws: Reading[],
): { numbers: Array<number | null>; asWritten: number | null; subject?: string; operator?: SureOperator; limit?: number } {
  if (!plan.sides) return { numbers: draws.map((reading) => reading.value), asWritten: asWritten.value, subject: plan.outcome.subject };
  const { operator, leftName, rightName } = plan.sides;
  const stands = (side: "left" | "right") => typeof asWritten[side] === "number" && draws.every((reading) => reading[side] === asWritten[side]);
  if (stands("right")) {
    return { numbers: draws.map((reading) => reading.left ?? null), asWritten: asWritten.left ?? null, subject: leftName, operator, limit: asWritten.right! };
  }
  if (stands("left")) {
    return { numbers: draws.map((reading) => reading.right ?? null), asWritten: asWritten.right ?? null, subject: rightName, operator: TURNED[operator], limit: asWritten.left! };
  }
  const difference = (reading: Reading) =>
    typeof reading.left === "number" && typeof reading.right === "number" ? tidy(reading.left - reading.right) : null;
  return { numbers: draws.map(difference), asWritten: difference(asWritten), subject: `${leftName} minus ${rightName}`, operator, limit: 0 };
}

/** Brings the parts of a split back to 100 in every draw. The same part drawn twice counts once. */
function keepAddingUp(places: Place[], values: number[][]) {
  const partOf = (place: Place) => place.part!;
  for (let draw = 0; draw < DRAWS; draw++) {
    const parts = new Map(places.map((place, index) => [partOf(place), values[index][draw] ?? place.value]));
    const sum = Array.from(parts.values()).reduce((total, value) => total + value, 0);
    if (sum <= 0) continue;
    // The last part takes what is left, so that a rule "must be 100" sees exactly that.
    const keys = Array.from(parts.keys());
    let left = 100;
    keys.forEach((key, index) => {
      const share = index === keys.length - 1 ? tidy(left) : Number(((parts.get(key)! * 100) / sum).toFixed(6));
      left -= share;
      parts.set(key, share);
    });
    places.forEach((place, index) => {
      if (values[index].length > 0) values[index][draw] = parts.get(partOf(place))!;
    });
  }
}

/** How much of a result's movement goes along with a guess: their squared correlation, over all its places. */
function carried(drawn: Drawn, signal: Array<number | null>): number {
  const seen = new Set<number[]>();
  let total = 0;
  const lists = drawn.guess.apart || drawn.guess.kind === "split" ? drawn.values : drawn.values.slice(0, 1);
  for (const values of lists) {
    if (values.length === 0 || seen.has(values)) continue;
    seen.add(values);
    const together = correlation(values, signal) ** 2;
    total = drawn.guess.kind === "split" ? Math.max(total, together) : total + together;
  }
  return Math.min(1, total);
}

function correlation(a: number[], b: Array<number | null>): number {
  const pairs = a.flatMap((value, index) => (b[index] === null || b[index] === undefined ? [] : [[value, b[index]!] as const]));
  if (pairs.length < 2) return 0;
  const mean = (side: 0 | 1) => pairs.reduce((total, pair) => total + pair[side], 0) / pairs.length;
  const [meanA, meanB] = [mean(0), mean(1)];
  let [ab, aa, bb] = [0, 0, 0];
  for (const [x, y] of pairs) {
    ab += (x - meanA) * (y - meanB);
    aa += (x - meanA) ** 2;
    bb += (y - meanB) ** 2;
  }
  return aa > 0 && bb > 0 ? ab / Math.sqrt(aa * bb) : 0;
}

const sourceOf = (place: Place): { source?: string } => {
  const source = cleanMetadata((place.attribute as { metadata?: unknown }).metadata).find((entry) => entry.key.toLowerCase() === "source")?.value;
  return source ? { source } : {};
};

/** The attribute one side of a comparison is, when it is one attribute of the element. */
function attributeOfSide(side: Expr, element: GraphElement): GraphAttribute | null {
  if (side.kind !== "reference") return null;
  try {
    return resolveAttributeReference(side.name, element.attributes);
  } catch {
    return null;
  }
}

const sideName = (side: Expr, element: GraphElement) => attributeOfSide(side, element)?.name ?? (side.kind === "number" ? "the limit" : "a calculation");

/** The entered numbers a condition measures against: an attribute compared by size on the right, or opposite a calculated one. */
function limitsOf(condition: Expr, element: GraphElement): GraphAttribute[] {
  if (condition.kind === "and" || condition.kind === "or") return [condition.left, condition.right].flatMap((part) => limitsOf(part, element));
  if (condition.kind !== "compare" || !OPERATORS[condition.operator] || !condition.right) return [];
  const [left, right] = [attributeOfSide(condition.left, element), attributeOfSide(condition.right, element)];
  if (right?.type === "number") return [right];
  return left?.type === "number" && right && isCalculatedAttribute(right) ? [left] : [];
}
