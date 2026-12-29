/**
 * Guess first (an experiment). A number that a model shows is believed or
 * waved through; nobody can say any more what they expected. So the model
 * asks for a guess before it shows a calculated number, and then argues from
 * the guess: "for you to be right, the attendances per day would have to be
 * 210 instead of 280, everything else as it is."
 *
 * - `questions` picks a few calculated numbers worth asking about, without
 *   giving their values away.
 * - `argue` works backwards from a guess: for each entered number behind the
 *   result, the nearest value that gives the guess on its own, and how far all
 *   of them together would have to be off.
 *
 * The calculator is only asked for results, never looked into, and nothing is
 * written.
 */
import type { ModelRule } from "./contracts";
import type { Expr } from "./expression";
import { isCalculatedAttribute, isOfTargetType, RelatedCalculator, resolveAttributeReference, type GraphAttribute, type RelatedGraph } from "./related-formula";
import { asRuleSeesIt, ruleConditionOf, ruleHolds } from "./rule-evaluation";

/** The rules that look at a set of elements: a diagram's own rules at its elements, a metamodel's at all. */
export interface GuessScope {
  rules: ModelRule[];
  elementIds: string[];
}

export interface Question {
  id: string;
  /** The attribute asked for, and whose it is. */
  name: string;
  elementId: string;
  element: string;
  elementType: string;
  unit?: string;
  /** How many entered numbers the model works it out from. */
  inputs: number;
  /** The rules that look at it. */
  rules: string[];
  /** Entered numbers behind it, the ones that move it most first: shown one by one to who asks for a clue. */
  clues: Clue[];
}

export interface Clue {
  name: string;
  of: string;
  elementId: string;
  value: number;
  unit?: string;
}

/** An entered number, and the value it would need for the guess to be right. */
export interface Way extends Clue {
  key: string;
  /** All the elements that carry it, when it is the same number on several. */
  elementIds: string[];
  needs: number;
  /** It is one share of a whole: the others take the rest. */
  share: boolean;
  /** Not one number but the same attribute on all elements of a type, each this many times what it is: `value` is 1. */
  each: boolean;
  /** What the result would then be: a counted thing seldom meets the guess exactly. */
  gives: number;
  /** What else would then be different: rules that start or stop to hold. */
  starts: Turned[];
  stops: Turned[];
}

/** A rule, and the elements it starts or stops to hold for. */
export interface Turned {
  rule: string;
  elements: string[];
}

export interface Argument {
  value: number;
  guess: number;
  /** The nearest first. */
  ways: Way[];
  /** Entered numbers that could do it alone as well, but would have to be further off. */
  further: number;
  /** Entered numbers behind it that cannot do it alone, not even ten times larger or smaller. */
  cannot: number;
  /** By which share all measured or estimated numbers would have to be off, each in the guess's favour. Null: not even by nine tenths. */
  together: number | null;
  /** How many numbers `together` moves. */
  movable: number;
}

/** How many questions are asked. */
const QUESTIONS = 7;
const CLUES = 3;
/** Ways shown with what they would do to the rules, and how many times off they may be when there are two nearer ones. */
const MOST_WAYS = 4;
const STILL_NEAR = 3;
/** No entered number is moved further than this many times its value. */
const FURTHEST = 10;
const STEPS = [1.03, 1.1, 1.25, 1.5, 2, 3, 5, FURTHEST];
/** All together they are moved by up to these shares. */
const SHARES = [0.03, 0.1, 0.25, 0.5, 0.7, 0.9];

const tidy = (value: number) => Number(value.toPrecision(12));

const numberOf = (raw: unknown): number | null => {
  if (typeof raw !== "number" && (typeof raw !== "string" || raw.trim() === "")) return null;
  const number = Number(raw);
  return Number.isFinite(number) ? number : null;
};

/** How often one number contains the other, 1 or more: twice as much and half as much are equally far away. */
export const timesOff = (a: number, b: number) => (a > 0 && b > 0 ? Math.max(a / b, b / a) : Infinity);

/** A number that counts things ("24 cubicles", "4 patients/nurse"): whole, small, and in no unit but words. */
function isCount(value: number, unit: string): boolean {
  if (/^(second|minute|hour|day|week|month|year)s?$/i.test(unit)) return false;
  return Number.isInteger(value) && Math.abs(value) < 100 && (unit === "" || unit.split("/").every((word) => /^[\p{L} ]{4,}$/u.test(word.trim())));
}

/** One entered number in the graph. */
interface Place {
  attribute: GraphAttribute;
  text: unknown;
  value: number;
  unit: string;
  elementId: string;
  elementName: string;
  elementType: string;
  link?: { name: string; source: string; target: string; sourceName: string; targetName: string };
}

/** One thing somebody entered: a number, or the same number on all elements of a type, or one share of a whole. */
interface Lever {
  key: string;
  name: string;
  of: string;
  value: number;
  unit: string;
  whole: boolean;
  places: Place[];
  /** Of a share: the other parts of the same whole. */
  rest?: Place[];
  /** Its places have values of their own, and are set to so many times each. */
  each?: boolean;
}

/** The attribute names a condition reads on the element it looks at. */
function namesRead(condition: Expr | null): string[] {
  const names: string[] = [];
  const walk = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== "object") return;
    const { kind, name } = node as { kind?: string; name?: string };
    if (kind === "reference" && name) names.push(name);
    Object.values(node).forEach(walk);
  };
  walk(condition);
  return names;
}

export class GuessFirst {
  private readonly graph: RelatedGraph;
  private readonly names: Map<string, string>;
  private readonly levers: Lever[];
  private readonly leverOf = new Map<GraphAttribute, string>();
  private readonly checks: Array<{ rule: ModelRule; condition: Expr | null; elementId: string }> = [];

  constructor(source: RelatedGraph, scopes: readonly GuessScope[]) {
    // Attributes of its own, so that values can be set without touching the caller's.
    const own = (attributes: GraphAttribute[]) => attributes.map((attribute) => ({ ...attribute }));
    this.graph = {
      ...source,
      elements: source.elements.map((element) => ({ ...element, attributes: own(element.attributes) })),
      relationships: source.relationships.map((relationship) => ({ ...relationship, ...(relationship.attributes ? { attributes: own(relationship.attributes) } : {}) })),
    };
    this.names = new Map(this.graph.elements.map((element) => [element.id, element.name.trim() || "an unnamed element"]));
    this.levers = this.readLevers();
    for (const lever of this.levers) for (const place of lever.places) this.leverOf.set(place.attribute, lever.key);
    this.readRules(scopes);
  }

  /* ---- what the model holds ---- */

  private places(): Place[] {
    const places: Place[] = [];
    const add = (attribute: GraphAttribute, rest: Pick<Place, "elementId" | "elementName" | "elementType" | "link">) => {
      if (attribute.type !== "number" && !(attribute.type === undefined && rest.link)) return;
      const value = numberOf(attribute.value);
      // Zero has no "twice as much", and what goes one way entirely ("followed by", 100 %) is no estimate.
      if (value !== null && value !== 0 && !(rest.link && value === 100 && attribute.unit?.trim() === "%")) places.push({ ...rest, attribute, text: attribute.value, value, unit: attribute.unit?.trim() ?? "" });
    };
    for (const element of this.graph.elements) {
      for (const attribute of element.attributes) add(attribute, { elementId: element.id, elementName: this.names.get(element.id)!, elementType: element.type });
    }
    for (const { source, target, name, attributes } of this.graph.relationships) {
      const [sourceName, targetName] = [this.names.get(source), this.names.get(target)];
      if (!sourceName || !targetName) continue;
      for (const attribute of attributes ?? []) {
        add(attribute, { elementId: source, elementName: sourceName, elementType: "", link: { name: name.trim(), source, target, sourceName, targetName } });
      }
    }
    return places;
  }

  private readLevers(): Lever[] {
    const levers: Lever[] = [];
    const left = new Set(this.places());
    const grouped = (keyOf: (place: Place) => string | null) => {
      const groups = new Map<string, Place[]>();
      for (const place of Array.from(left)) {
        const key = keyOf(place);
        if (key !== null) groups.set(key, [...(groups.get(key) ?? []), place]);
      }
      return Array.from(groups);
    };
    const lever = (key: string, places: Place[], of: string, rest?: Place[]) => {
      const [first] = places;
      places.forEach((place) => left.delete(place));
      const { value, unit } = first;
      levers.push({ key, name: first.attribute.name, of, value, unit, whole: !rest && isCount(value, unit), places, ...(rest ? { rest } : {}) });
    };
    const linkOf = ({ link }: Place) => `“${link!.name || "relationship"}” from ${link!.sourceName} to ${link!.targetName}`;

    // Shares that add up to 100 % have to keep doing so: when one grows, the others shrink.
    const shares = (keyOf: (place: Place) => string | null, partOf: (place: Place) => string, ofPart: (place: Place) => string) => {
      for (const [key, group] of grouped((place) => (place.unit === "%" ? keyOf(place) : null))) {
        // The same relationship drawn in several diagrams is one part.
        const parts = new Map<string, Place[]>();
        for (const place of group) parts.set(partOf(place), [...(parts.get(partOf(place)) ?? []), place]);
        const sum = Array.from(parts.values()).reduce((total, [first]) => total + first.value, 0);
        if (parts.size < 2 || Math.abs(sum - 100) > 0.05) continue;
        parts.forEach((places, part) => lever(`${key}\t${part}`, places, ofPart(places[0]), group.filter((place) => !places.includes(place))));
      }
    };
    shares(({ link, attribute }) => (link ? `out\t${link.source}\t${link.name}\t${attribute.name}` : null), ({ link }) => link!.target, linkOf);
    shares(({ link, attribute }) => (link ? `in\t${link.target}\t${link.name}\t${attribute.name}` : null), ({ link }) => link!.source, linkOf);
    shares(({ link, elementType, attribute }) => (link ? null : `type\t${elementType}\t${attribute.name}`), (place) => place.elementId, (place) => place.elementName);

    // The same number on every element of a type is one thing somebody assumed, not many.
    for (const [key, group] of grouped((place) => (place.link ? null : `alike\t${place.elementType}\t${place.attribute.name}`))) {
      if (group.length < 3 || group.some((place) => place.value !== group[0].value || place.unit !== group[0].unit)) continue;
      lever(key, group, `all ${group.length} ${group[0].elementType} elements`);
    }
    for (const [key, group] of grouped((place) =>
      place.link
        ? `link\t${place.link.source}\t${place.link.target}\t${place.link.name}\t${place.attribute.name}\t${place.value}`
        : `one\t${place.elementId}\t${place.attribute.id}`,
    )) {
      lever(key, group, group[0].link ? linkOf(group[0]) : group[0].elementName);
    }
    return levers;
  }

  private readRules(scopes: readonly GuessScope[]) {
    const elements = new Map(this.graph.elements.map((element) => [element.id, element]));
    const seen = new Set<string>();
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
          const element = elements.get(elementId);
          const key = `${rule.id}\t${elementId}`;
          if (!element || seen.has(key) || !isOfTargetType(element, rule.targetType ?? "all", this.graph.typeParents, this.graph.typeNames)) continue;
          seen.add(key);
          this.checks.push({ rule, condition, elementId });
        }
      }
    }
  }

  /* ---- calculating ---- */

  private set(lever: Lever, value: number) {
    for (const place of lever.places) place.attribute.value = String(lever.each ? tidy(place.value * value) : value);
    if (!lever.rest) return;
    const shrink = (100 - value) / (100 - lever.value);
    for (const place of lever.rest) place.attribute.value = String(tidy(place.value * shrink));
  }

  private reset(lever: Lever) {
    for (const place of [...lever.places, ...(lever.rest ?? [])]) place.attribute.value = place.text;
  }

  private read(elementId: string, attributeId: string, calculator = new RelatedCalculator(this.graph)): number | null {
    try {
      const value = calculator.value(elementId, attributeId);
      return typeof value === "number" && Number.isFinite(value) ? tidy(value) : null;
    } catch {
      return null;
    }
  }

  /** The entered numbers a result is calculated from: worked out once while every number reports being read. */
  private behind(elementId: string, attributeId: string): Lever[] {
    const read = new Set<string>();
    const watched = Array.from(this.leverOf);
    for (const [attribute, key] of watched) {
      const { value } = attribute;
      Object.defineProperty(attribute, "value", { configurable: true, enumerable: true, get: () => (read.add(key), value) });
    }
    const calculator = new RelatedCalculator(this.graph);
    // Setting up looks at everything; only what the result asks for counts.
    read.clear();
    this.read(elementId, attributeId, calculator);
    const behind = this.levers.filter((lever) => read.has(lever.key));
    for (const [attribute] of watched) {
      const { value } = attribute;
      Object.defineProperty(attribute, "value", { configurable: true, enumerable: true, writable: true, value });
    }
    return behind;
  }

  /** A result with one entered number at another value. */
  private readWith(lever: Lever, value: number, elementId: string, attributeId: string): number | null {
    this.set(lever, value);
    const result = this.read(elementId, attributeId);
    this.reset(lever);
    return result;
  }

  private highest({ unit, value, each }: Lever): number {
    return !each && unit === "%" && value > 0 && value <= 100 ? 100 : Infinity;
  }

  /** What moves a result most, first: the change it makes when it is a tenth larger. */
  private byWeight(levers: Lever[], elementId: string, attributeId: string, now: number): Lever[] {
    const weights = new Map(levers.map((lever) => [lever, Math.abs((this.readWith(lever, Math.min(this.highest(lever), lever.value * 1.1), elementId, attributeId) ?? now) - now)]));
    return levers.filter((lever) => weights.get(lever)! > 0).sort((a, b) => weights.get(b)! - weights.get(a)!);
  }

  /** The calculated numbers worth a guess: read by rules, resting on many numbers, and each a different one. */
  questions(): Question[] {
    const candidates = this.graph.elements.flatMap((element) =>
      element.attributes.flatMap((attribute) => {
        if (!isCalculatedAttribute(attribute)) return [];
        const value = this.read(element.id, attribute.id);
        // Guesses are compared by "how many times", which needs something above zero.
        if (value === null || value <= 0) return [];
        const levers = this.behind(element.id, attribute.id);
        // A number that is only handed on is known to who entered it.
        if (levers.some((lever) => lever.value === value)) return [];
        const rules = this.checks.flatMap(({ rule, condition, elementId }) => {
          if (elementId !== element.id) return [];
          const reads = namesRead(condition).some((name) => {
            try {
              return resolveAttributeReference(name, element.attributes)?.id === attribute.id;
            } catch {
              return false;
            }
          });
          return reads ? [rule.name] : [];
        });
        return [{ element, attribute, value, levers, rules, worth: levers.length > 0 ? Math.log2(1 + levers.length) + (rules.length > 0 ? 2 : 0) : 0 }];
      }),
    );
    candidates.sort((a, b) => b.worth - a.worth);
    const picked: typeof candidates = [];
    // First one number of each kind and at most two of an element, then whatever is left of other elements.
    for (const most of [2, Infinity]) {
      for (const candidate of candidates) {
        if (picked.length >= QUESTIONS) break;
        const same = (other: (typeof candidates)[number]) => other.element.type === candidate.element.type && other.attribute.name === candidate.attribute.name;
        if (picked.some((other) => same(other) || other.value === candidate.value)) continue;
        if (picked.filter((other) => other.element.id === candidate.element.id).length < most) picked.push(candidate);
      }
    }
    return picked.map(({ element, attribute, value, levers, rules }) => ({
      id: `${element.id}:${attribute.id}`,
      name: attribute.name,
      elementId: element.id,
      element: this.names.get(element.id)!,
      elementType: element.type,
      ...(attribute.unit?.trim() ? { unit: attribute.unit.trim() } : {}),
      inputs: levers.length,
      rules,
      clues: this.byWeight(levers, element.id, attribute.id, value).slice(0, CLUES).map(clueOf),
    }));
  }

  /** What would have to be true for a guess to be right. Null: there is no such calculated number. */
  argue(elementId: string, attributeId: string, guess: number): Argument | null {
    const attribute = this.graph.elements.find((element) => element.id === elementId)?.attributes.find((candidate) => candidate.id === attributeId);
    const value = attribute && isCalculatedAttribute(attribute) ? this.read(elementId, attributeId) : null;
    if (value === null) return null;
    const levers = this.behind(elementId, attributeId);
    if (value === guess) return { value, guess, ways: [], further: 0, cannot: 0, together: 0, movable: levers.length };

    const found = [...levers, ...ofOneKind(levers)].flatMap((lever) => {
      const needs = this.solve(lever, (at) => this.readWith(lever, at, elementId, attributeId), value, guess);
      if (needs === null) return [];
      const gives = this.readWith(lever, needs, elementId, attributeId)!;
      // One cubicle more or less can jump far past the guess: that is no way to it.
      return Math.abs(gives - guess) <= Math.max(Math.abs(guess - value) * (lever.whole ? 0.35 : 0.02), guess * 0.02) ? [{ lever, needs, gives }] : [];
    });
    found.sort((a, b) => timesOff(a.needs, a.lever.value) - timesOff(b.needs, b.lever.value));
    const before = found.length > 0 ? this.holding() : new Map<string, Held>();
    // Where a whole has two shares, one says what the other says.
    const told = new Set<string>();
    const near = found.filter(({ lever, needs }, index) => {
      if (index > 1 && timesOff(needs, lever.value) > STILL_NEAR) return false;
      if (!lever.rest || new Set(lever.rest.map(partOf)).size > 1) return true;
      const whole = lever.key.slice(0, lever.key.lastIndexOf("\t"));
      return !told.has(whole) && told.add(whole);
    });
    const shown = near.slice(0, MOST_WAYS);
    const alone = (list: typeof found) => list.filter(({ lever }) => !lever.each).length;
    const ways = shown.map(({ lever, needs, gives }): Way => {
      this.set(lever, needs);
      const after = this.holding();
      this.reset(lever);
      return {
        key: lever.key,
        ...clueOf(lever),
        elementIds: Array.from(new Set(lever.places.flatMap(({ elementId: id, link }) => (link ? [link.source, link.target] : [id])))),
        needs,
        share: lever.rest !== undefined,
        each: lever.each === true,
        gives,
        starts: turnedOf(after, before),
        stops: turnedOf(before, after),
      };
    });

    return { value, guess, ways, further: alone(found) - alone(shown), cannot: levers.length - alone(found), ...this.together(levers, elementId, attributeId, value, guess) };
  }

  /** The nearest value of a number that gives the guess, looked for step by step to both sides. */
  private solve(lever: Lever, resultAt: (at: number) => number | null, value: number, guess: number): number | null {
    const highest = this.highest(lever);
    const reaches = (result: number) => (guess > value ? result >= guess : result <= guess);
    const nearest: Record<"up" | "down", { inside: number; done: boolean }> = { up: { inside: lever.value, done: false }, down: { inside: lever.value, done: false } };
    for (const step of STEPS) {
      for (const way of ["up", "down"] as const) {
        const side = nearest[way];
        if (side.done) continue;
        const at = way === "up" ? Math.min(highest, lever.value * step) : lever.value / step;
        if (at >= highest) side.done = true;
        const result = resultAt(at);
        if (result === null) {
          side.done = true;
          continue;
        }
        if (reaches(result)) {
          let [inside, outside] = [side.inside, at];
          for (let turn = 0; turn < 30; turn++) {
            const middle = (inside + outside) / 2;
            const there = resultAt(middle);
            if (there !== null && reaches(there)) outside = middle;
            else inside = middle;
          }
          if (lever.whole) return outside > lever.value ? Math.ceil(outside - 1e-6) : Math.floor(outside + 1e-6);
          return tidy(outside);
        }
        side.inside = at;
      }
    }
    return null;
  }

  /** How far all numbers would have to be off at once, each to the side that helps. Counted things and shares stay. */
  private together(levers: Lever[], elementId: string, attributeId: string, value: number, guess: number): Pick<Argument, "together" | "movable"> {
    const helping = levers.flatMap((lever) => {
      if (lever.whole || lever.rest) return [];
      const more = this.readWith(lever, lever.value * 1.1, elementId, attributeId);
      return more === null || more === value ? [] : [{ lever, up: more > value === guess > value }];
    });
    const resultAt = (off: number) => {
      for (const { lever, up } of helping) this.set(lever, up ? Math.min(this.highest(lever), lever.value * (1 + off)) : lever.value * (1 - off));
      const result = this.read(elementId, attributeId);
      for (const { lever } of helping) this.reset(lever);
      return result;
    };
    const reaches = (off: number) => {
      const result = resultAt(off);
      return result !== null && (guess > value ? result >= guess : result <= guess);
    };
    let inside = 0;
    for (const share of helping.length > 0 ? SHARES : []) {
      let outside = share;
      if (!reaches(outside)) {
        inside = outside;
        continue;
      }
      for (let turn = 0; turn < 20; turn++) {
        const middle = (inside + outside) / 2;
        if (reaches(middle)) outside = middle;
        else inside = middle;
      }
      return { together: outside, movable: helping.length };
    }
    return { together: null, movable: helping.length };
  }

  /** The rules that hold, each for its element, in words. */
  private holding(): Map<string, Held> {
    const calculator = new RelatedCalculator(this.graph);
    const holding = new Map<string, Held>();
    for (const { rule, condition, elementId } of this.checks) {
      const stored = calculator.element(elementId);
      if (!stored) continue;
      try {
        if (ruleHolds(condition, asRuleSeesIt(stored, rule.targetType, condition, this.graph), calculator)) {
          holding.set(`${rule.id}\t${elementId}`, { rule: rule.name, element: this.names.get(elementId)! });
        }
      } catch {
        // A rule that cannot be worked out does not hold, as in the editor.
      }
    }
    return holding;
  }
}

/** Which part of a whole a share is of: the element at the end that differs, or the element that holds it. */
const partOf = ({ link, elementId }: Place) => (link ? `${link.source}\t${link.target}` : elementId);

interface Held {
  rule: string;
  element: string;
}

/** What holds in the one and not in the other, rule by rule. */
function turnedOf(here: ReadonlyMap<string, Held>, there: ReadonlyMap<string, Held>): Turned[] {
  const turned = new Map<string, string[]>();
  here.forEach(({ rule, element }, key) => {
    if (!there.has(key)) turned.set(rule, [...(turned.get(rule) ?? []), element]);
  });
  return Array.from(turned, ([rule, elements]) => ({ rule, elements }));
}

/** The same attribute on three or more elements of a type, with different values: each so many times what it is. */
function ofOneKind(levers: Lever[]): Lever[] {
  const kinds = new Map<string, Lever[]>();
  for (const lever of levers) {
    const [first] = lever.places;
    if (first.link || lever.rest || lever.whole || lever.places.length > 1) continue;
    const key = `each\t${first.elementType}\t${lever.name}`;
    kinds.set(key, [...(kinds.get(key) ?? []), lever]);
  }
  return Array.from(kinds).flatMap(([key, kind]) => {
    if (kind.length < 3) return [];
    const [{ name, unit, places: [{ elementType }] }] = kind;
    return [{ key, name, of: `${kind.length} ${elementType} elements`, value: 1, unit, whole: false, places: kind.flatMap(({ places }) => places), each: true }];
  });
}

const clueOf = (lever: Lever): Clue => ({
  name: lever.name,
  of: lever.of,
  elementId: lever.places[0].elementId,
  value: lever.value,
  ...(lever.unit ? { unit: lever.unit } : {}),
});

/** A typed number: "1,200" and "1200" are the same, and "0,8" is less than one. Null: not a number above zero. */
export function readGuess(text: string): number | null {
  const plain = text.replace(/\s/g, "");
  const value = Number(/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(plain) ? plain.replace(/,/g, "") : plain.replace(",", "."));
  return plain !== "" && Number.isFinite(value) && value > 0 ? value : null;
}
