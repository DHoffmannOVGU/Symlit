/**
 * EXPERIMENT (creative experiment 5): where a calculated number comes from.
 *
 * A calculated value is taken apart along its formulas, down to the numbers
 * somebody entered: `[mass] + sum([total mass] of "consists of")` gives one
 * part for the element's own mass and one for every part it consists of, and
 * each of those is taken apart the same way. Every part carries what it adds
 * to the number asked about (`value`, in that number's unit), so the parts of
 * a part add up to it and the whole can be drawn as bands of that width.
 *
 * Nothing is calculated here that the calculator does not calculate: the
 * breakdown only reads the formulas' structure and asks the calculator for
 * every value. Where a formula is not a sum (a product of two calculated
 * values, a logarithm, an if), the part is left whole and names what it reads.
 */
import {
  evaluateFormula,
  formulaReferenceNames,
  numberOf,
  parseFormula,
  FormulaDate,
  type AggregateNode,
  type FormulaNode,
  type FormulaValue,
} from "./formula";
import {
  isCalculatedAttribute,
  resolveAttributeReference,
  resolveRelatedAttribute,
  storedFormulaValue,
  type GraphAttribute,
  type GraphElement,
  type RelatedCalculator,
  type RelatedElement,
} from "./related-formula";

export type BreakdownKind =
  /** A number somebody entered: where a breakdown ends. */
  | "entered"
  /** A calculated value; `parts` say what it is made of (none when it is not a sum). */
  | "calculated"
  /** One related element counted by `count(…)`. */
  | "counted"
  /** A number written into a formula. */
  | "constant"
  /** What the parts do not add up to: rounding, or a formula that is not a plain sum. */
  | "rest"
  /** Several parts shown as one (see condenseBreakdown). */
  | "group";

export interface BreakdownPart {
  /** Unique within one breakdown: the way from the top to this part. */
  id: string;
  kind: BreakdownKind;
  /** The element's name (or what the part is, for a constant, a rest or a group). */
  label: string;
  elementId?: string;
  /** For a relationship's own value: which relationship. */
  linkId?: string;
  /** The name of the element's type. */
  elementType?: string;
  attribute?: string;
  attributeId?: string;
  /** The attribute's own value and unit, before any factor. */
  own?: number;
  unit?: string;
  /** What this part adds to the number asked about, in that number's unit. May be negative. */
  value: number;
  /** `value` = `own` × `factor` (left out when 1): a share, a quantity, a unit conversion. */
  factor?: number;
  /** The relationship that led here ("consists of"). */
  via?: string;
  /** A calculated value's formula, as stored. */
  formula?: string;
  /** For a calculated value that is not a sum: the attributes its formula reads. */
  reads?: string[];
  /** Why the breakdown stops here though the value is calculated. */
  stopped?: "depth" | "loop" | "small";
  /** A remark on how the part was picked ("the largest of 4"). */
  note?: string;
  /** The element's own attributes passed through on the way to its parts (see collapseChains). */
  through?: string[];
  /** For a group: how many parts it stands for, and whether they are all alike. */
  count?: number;
  alike?: boolean;
  parts: BreakdownPart[];
}

export interface BreakdownOptions {
  /** How many formulas deep the breakdown goes. */
  maxDepth?: number;
  /** A part adding less than this share of the whole is not taken apart further. */
  smallest?: number;
  /** A breakdown stops growing at this many parts. */
  maxParts?: number;
}

interface Context {
  /** The element whose attributes references name. */
  element: GraphElement | RelatedElement;
  /** In an aggregate: the element is a related one, read with its relationship's values. */
  related: boolean;
  currentAttributeId?: string;
  /** The unit of the value being taken apart: in a product, the side in this unit is the quantity. */
  unit?: string;
}

/** 2 when a formula holds something that can be taken apart, 1 when it reads entered values only, 0 for plain numbers. */
function weightOf(node: FormulaNode, context: Context): number {
  switch (node.kind) {
    case "number":
    case "text":
      return 0;
    case "aggregate":
      return 2;
    case "reference": {
      try {
        return isCalculatedAttribute(attributeOf(node.name, context).attribute) ? 2 : 1;
      } catch {
        return 1;
      }
    }
    case "negate":
      return weightOf(node.operand, context);
    case "binary":
      return Math.max(weightOf(node.left, context), weightOf(node.right, context));
    case "call":
      return node.args.reduce((most, arg) => Math.max(most, weightOf(arg, context)), 0);
    default:
      return 1;
  }
}

function attributeOf(name: string, context: Context): { owner: GraphElement; attribute: GraphAttribute } {
  if (context.related) return resolveRelatedAttribute(name, context.element);
  return { owner: context.element, attribute: resolveAttributeReference(name, context.element.attributes, context.currentAttributeId) };
}

const isLink = (element: GraphElement) => element.kind === "relationship" && element.id.startsWith("link:");

const asNumber = (value: FormulaValue): number => (value instanceof FormulaDate ? Number.NaN : numberOf(value));

/** The calculated attributes with a number that can be taken apart, as the page lists them. */
export interface BreakdownCandidate {
  elementId: string;
  element: string;
  elementType: string;
  attributeId: string;
  attribute: string;
  unit?: string;
  value: number;
  /** How many entered numbers it rests on, and over how many formulas. */
  entered: number;
  depth: number;
}

export class ValueBreakdown {
  private count = 0;
  private whole = 0;
  private readonly parsed = new Map<string, FormulaNode | null>();
  private readonly maxDepth: number;
  private readonly smallest: number;
  private readonly maxParts: number;

  constructor(
    private readonly calculator: RelatedCalculator,
    options: BreakdownOptions = {},
  ) {
    this.maxDepth = options.maxDepth ?? 8;
    this.smallest = options.smallest ?? 0.002;
    this.maxParts = options.maxParts ?? 4000;
  }

  /** Takes one attribute's value apart. Null when it has no number. */
  of(elementId: string, attributeId: string): BreakdownPart | null {
    const element = this.calculator.element(elementId);
    const attribute = element?.attributes.find((candidate) => candidate.id === attributeId);
    if (!element || !attribute) return null;
    let value: number;
    try {
      value = this.numberOf(element, attribute);
    } catch {
      return null;
    }
    if (!Number.isFinite(value)) return null;
    this.count = 0;
    this.whole = Math.abs(value);
    return this.attributePart(element, attribute, 1, 0, [], "0");
  }

  /** Every calculated number of the graph that rests on at least two entered ones, the widest first. */
  candidates(elements: GraphElement[]): BreakdownCandidate[] {
    const found: BreakdownCandidate[] = [];
    for (const element of elements) {
      for (const attribute of element.attributes) {
        if (!isCalculatedAttribute(attribute)) continue;
        const part = this.of(element.id, attribute.id);
        if (!part || part.value === 0) continue;
        const entered = sourcesOf(part).filter((source) => source.kind === "entered" || source.kind === "counted").length;
        const depth = depthOf(part);
        if (entered < 2 || depth < 1) continue;
        found.push({
          elementId: element.id,
          element: element.name,
          elementType: element.type,
          attributeId: attribute.id,
          attribute: attribute.name,
          ...(attribute.unit ? { unit: attribute.unit } : {}),
          value: part.value,
          entered,
          depth,
        });
      }
    }
    return found.sort((a, b) => b.entered - a.entered || b.depth - a.depth || a.element.localeCompare(b.element));
  }

  private numberOf(owner: GraphElement, attribute: GraphAttribute): number {
    // A relationship's own values are not elements of the graph: read as stored.
    if (isLink(owner)) return asNumber(storedFormulaValue(String(this.calculator.currentValue(owner, attribute) ?? ""), attribute.type));
    return asNumber(this.calculator.value(owner.id, attribute.id));
  }

  private evaluate(node: FormulaNode, context: Context): number {
    if (!context.related) return asNumber(this.calculator.evaluateFor(context.element, node));
    const value = evaluateFormula(node, (name) => {
      const { owner, attribute } = attributeOf(name, context);
      return this.numberOf(owner, attribute);
    });
    return asNumber(value);
  }

  private parse(attribute: GraphAttribute): FormulaNode | null {
    const formula = attribute.formula?.trim() ?? "";
    const key = `${attribute.type}\u0000${formula}`;
    if (!this.parsed.has(key)) {
      try {
        this.parsed.set(key, parseFormula(formula, { aggregates: attribute.type === "related" }));
      } catch {
        this.parsed.set(key, null);
      }
    }
    return this.parsed.get(key) ?? null;
  }

  private attributePart(
    owner: GraphElement,
    attribute: GraphAttribute,
    scale: number,
    depth: number,
    trail: string[],
    id: string,
    via?: string,
  ): BreakdownPart {
    this.count += 1;
    const own = this.numberOf(owner, attribute);
    const value = own * scale;
    const link = isLink(owner);
    const part: BreakdownPart = {
      id,
      kind: isCalculatedAttribute(attribute) ? "calculated" : "entered",
      label: owner.name,
      ...(link ? { linkId: owner.id } : { elementId: owner.id, elementType: owner.type }),
      attribute: attribute.name,
      attributeId: attribute.id,
      own,
      ...(attribute.unit ? { unit: attribute.unit } : {}),
      value,
      ...(Math.abs(scale - 1) > 1e-12 ? { factor: scale } : {}),
      ...(via ? { via } : {}),
      parts: [],
    };
    if (part.kind !== "calculated") return part;
    part.formula = attribute.formula ?? "";
    const key = `${owner.id}\u0000${attribute.id}`;
    if (link) return part;
    if (trail.includes(key)) return { ...part, stopped: "loop" };
    if (depth >= this.maxDepth || this.count >= this.maxParts) return { ...part, stopped: "depth" };
    if (depth > 0 && Math.abs(value) < this.smallest * this.whole) return { ...part, stopped: "small" };
    const node = this.parse(attribute);
    if (!node) return part;
    const context: Context = { element: owner, related: false, currentAttributeId: attribute.id, ...(attribute.unit ? { unit: attribute.unit } : {}) };
    let parts: BreakdownPart[];
    try {
      parts = this.expression(node, context, scale, depth + 1, [...trail, key], id);
    } catch {
      parts = [];
    }
    // A formula that is not a sum stays whole, and says what it reads.
    if (parts.length === 0 || (parts.length === 1 && parts[0].kind === "rest")) {
      return { ...part, reads: this.readsOf(node, context) };
    }
    const sum = parts.reduce((total, child) => total + child.value, 0);
    const rest = value - sum;
    // Below a millionth of the value it is noise of the arithmetic, not a part.
    if (Math.abs(rest) > 1e-6 * Math.max(Math.abs(value), Math.abs(sum)) && Math.abs(rest) > 1e-9) {
      parts.push({ id: `${id}.r`, kind: "rest", label: restLabel(node), value: rest, parts: [] });
    }
    part.parts = sortParts(parts);
    return part;
  }

  private readsOf(node: FormulaNode, context: Context): string[] {
    const names = new Set<string>();
    for (const name of formulaReferenceNames(node)) {
      try {
        names.add(attributeOf(name, context).attribute.name);
      } catch {
        names.add(name);
      }
    }
    return Array.from(names);
  }

  /** A formula that could not be taken apart, as one part worth its whole value. */
  private wholePart(node: FormulaNode, context: Context, scale: number, id: string): BreakdownPart[] {
    const value = this.evaluate(node, context) * scale;
    if (!Number.isFinite(value) || value === 0) return [];
    this.count += 1;
    if (weightOf(node, context) === 0) return [{ id: `${id}.c`, kind: "constant", label: "a fixed number", value, parts: [] }];
    return [{ id: `${id}.w`, kind: "rest", label: "worked out", value, reads: this.readsOf(node, context), parts: [] }];
  }

  /** The parts of `scale × node`, which add up to it wherever the formula is a sum. */
  private expression(node: FormulaNode, context: Context, scale: number, depth: number, trail: string[], id: string, via?: string): BreakdownPart[] {
    switch (node.kind) {
      case "reference": {
        const { owner, attribute } = attributeOf(node.name, context);
        return [this.attributePart(owner, attribute, scale, depth, trail, `${id}/${owner.id}:${attribute.id}`, via)];
      }
      case "negate":
        return this.expression(node.operand, context, -scale, depth, trail, `${id}n`, via);
      case "binary": {
        if (node.operator === "+" || node.operator === "-") {
          return [
            ...this.expression(node.left, context, scale, depth, trail, `${id}l`, via),
            ...this.expression(node.right, context, node.operator === "+" ? scale : -scale, depth, trail, `${id}r`, via),
          ];
        }
        let left = weightOf(node.left, context);
        let right = weightOf(node.right, context);
        // The side in the value's own unit is the quantity (volume per unit × quantity is a volume).
        if (node.operator === "*" && context.unit) {
          const inUnit = (side: FormulaNode) => {
            if (side.kind !== "reference") return false;
            try {
              return attributeOf(side.name, context).attribute.unit === context.unit;
            } catch {
              return false;
            }
          };
          if (inUnit(node.left) !== inUnit(node.right)) {
            left = inUnit(node.left) ? 3 : 0;
            right = inUnit(node.right) ? 3 : 0;
          }
        }
        // One side carries the quantity, the other is what it is weighted with.
        if (node.operator === "*" && left !== right) {
          const [carrier, weight] = left > right ? [node.left, node.right] : [node.right, node.left];
          return this.expression(carrier, context, scale * this.evaluate(weight, context), depth, trail, `${id}m`, via);
        }
        if (node.operator === "/" && left > right) {
          return this.expression(node.left, context, scale / this.evaluate(node.right, context), depth, trail, `${id}d`, via);
        }
        return this.wholePart(node, context, scale, id);
      }
      case "call": {
        const name = node.name.toLowerCase();
        // Rounding keeps what is rounded; the difference shows as a rest.
        if (["round", "ceil", "floor"].includes(name) && node.args.length >= 1) {
          return this.expression(node.args[0], context, scale, depth, trail, `${id}f`, via);
        }
        if (name === "ifempty" && node.args.length === 2) {
          let first = true;
          try {
            first = Number.isFinite(this.evaluate(node.args[0], context));
          } catch {
            first = false;
          }
          return this.expression(node.args[first ? 0 : 1], context, scale, depth, trail, `${id}e`, via);
        }
        return this.wholePart(node, context, scale, id);
      }
      case "aggregate":
        if (context.related) return this.wholePart(node, context, scale, id);
        return this.aggregate(node, context.element, scale, depth, trail, id, context.unit);
      default:
        return this.wholePart(node, context, scale, id);
    }
  }

  private aggregate(node: AggregateNode, element: GraphElement, scale: number, depth: number, trail: string[], id: string, unit?: string): BreakdownPart[] {
    if (node.fn === "share" || node.fn === "list") return this.wholePart(node, { element, related: false }, scale, id);
    const related = this.calculator.related(element.id, node.selector);
    const matching = node.where ? related.filter((candidate) => this.calculator.meets(candidate, node.where!, true, element)) : related;
    const via = node.selector.relationship ?? undefined;
    if (node.fn === "count") {
      return matching.map((candidate, index) => {
        this.count += 1;
        return {
          id: `${id}#${index}`,
          kind: "counted" as const,
          label: candidate.name,
          elementId: candidate.id,
          elementType: candidate.type,
          own: 1,
          value: scale,
          ...(via ? { via } : {}),
          parts: [],
        };
      });
    }
    // Those with a value to take, as the calculator takes them.
    const taken: Array<{ candidate: RelatedElement; value: number; index: number }> = [];
    matching.forEach((candidate, index) => {
      try {
        const value = this.evaluate(node.value!, { element: candidate, related: true });
        if (Number.isFinite(value)) taken.push({ candidate, value, index });
      } catch {
        // No value to take: it adds nothing.
      }
    });
    if (taken.length === 0) return [];
    const partsOf = (entry: (typeof taken)[number], factor: number, note?: string) => {
      const parts = this.expression(node.value!, { element: entry.candidate, related: true, unit }, factor, depth, trail, `${id}#${entry.index}`, via);
      // A related element's value that is itself a sum of several things stays one part per element.
      const whole = parts.length === 1 ? parts[0] : this.elementPart(entry.candidate, parts, entry.value * factor, `${id}#${entry.index}`, via);
      return note ? { ...whole, note } : whole;
    };
    if (node.fn === "sum") return taken.map((entry) => partsOf(entry, scale));
    if (node.fn === "avg") return taken.map((entry) => partsOf(entry, scale / taken.length, `averaged over ${taken.length}`));
    // min, max and only take one related element's value.
    const pick =
      node.fn === "min"
        ? taken.reduce((best, entry) => (entry.value < best.value ? entry : best))
        : node.fn === "max"
          ? taken.reduce((best, entry) => (entry.value > best.value ? entry : best))
          : taken[0];
    const note = taken.length > 1 ? (node.fn === "min" ? `the smallest of ${taken.length}` : node.fn === "max" ? `the largest of ${taken.length}` : undefined) : undefined;
    return [partsOf(pick, scale, note)];
  }

  private elementPart(element: GraphElement, parts: BreakdownPart[], value: number, id: string, via?: string): BreakdownPart {
    this.count += 1;
    return {
      id: `${id}e`,
      kind: "calculated",
      label: element.name,
      elementId: element.id,
      elementType: element.type,
      value,
      ...(via ? { via } : {}),
      parts: sortParts(parts.map((part) => ({ ...part, via: undefined }))),
    };
  }
}

function restLabel(node: FormulaNode): string {
  const rounds = (current: FormulaNode): boolean =>
    current.kind === "call"
      ? ["round", "ceil", "floor"].includes(current.name.toLowerCase()) || current.args.some(rounds)
      : current.kind === "binary"
        ? rounds(current.left) || rounds(current.right)
        : current.kind === "negate"
          ? rounds(current.operand)
          : false;
  return rounds(node) ? "rounding" : "not a plain sum";
}

/** The largest first, a rest last; what adds nothing is left out. */
function sortParts(parts: BreakdownPart[]): BreakdownPart[] {
  return parts.filter((part) => part.value !== 0).sort((a, b) => Number(a.kind === "rest") - Number(b.kind === "rest") || Math.abs(b.value) - Math.abs(a.value));
}

/** The parts a breakdown ends in. */
export function leavesOf(part: BreakdownPart): BreakdownPart[] {
  if (part.parts.length === 0) return [part];
  return part.parts.flatMap(leavesOf);
}

export function depthOf(part: BreakdownPart): number {
  return part.parts.length === 0 ? 0 : 1 + Math.max(...part.parts.map(depthOf));
}

/** One entered number a value rests on, over every way that leads to it. */
export interface BreakdownSource {
  key: string;
  label: string;
  elementId?: string;
  elementType?: string;
  attribute?: string;
  own?: number;
  unit?: string;
  kind: BreakdownKind;
  /** What it adds in all, and over how many ways. */
  value: number;
  ways: number;
  /** The ids of the parts it stands for. */
  partIds: string[];
  /** For sources that are alike and shown as one: how many. */
  count?: number;
}

/**
 * What a value rests on in the end: its breakdown's ends, the same number of
 * the same element added up over every way that leads to it, the largest first.
 */
export function sourcesOf(part: BreakdownPart): BreakdownSource[] {
  const sources = new Map<string, BreakdownSource>();
  for (const leaf of leavesOf(part)) {
    if (leaf.id === part.id) continue;
    const key =
      leaf.kind === "group"
        ? `group:${leaf.id}`
        : (leaf.elementId ?? leaf.linkId)
          ? `${leaf.elementId ?? leaf.linkId}\u0000${leaf.attributeId ?? leaf.kind}`
          : `${leaf.kind}:${leaf.label}`;
    const known = sources.get(key);
    if (known) {
      known.value += leaf.value;
      known.ways += 1;
      known.partIds.push(leaf.id);
    } else {
      sources.set(key, {
        key,
        label: leaf.label,
        ...(leaf.elementId ? { elementId: leaf.elementId } : {}),
        ...(leaf.elementType ? { elementType: leaf.elementType } : {}),
        ...(leaf.attribute ? { attribute: leaf.attribute } : {}),
        ...(leaf.own !== undefined ? { own: leaf.own } : {}),
        ...(leaf.unit ? { unit: leaf.unit } : {}),
        kind: leaf.kind,
        value: leaf.value,
        ways: 1,
        partIds: [leaf.id],
      });
    }
  }
  return Array.from(sources.values()).sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
}

/**
 * A breakdown that fits a picture: where a part has more than `most` parts,
 * ends that are alike (same type, same attribute, same value) become one
 * group ("165 × Wind turbine, 8 MW each"), and if there are still too many,
 * the smallest become one group ("23 smaller ones").
 */
export function condenseBreakdown(part: BreakdownPart, most = 12, whole: ReadonlySet<string> = new Set()): BreakdownPart {
  let parts = part.parts.map((child) => condenseBreakdown(child, most, whole));
  // A part named in `whole` keeps every one of its parts.
  if (whole.has(part.id)) return { ...part, parts };
  if (parts.length > most) {
    const alike = new Map<string, BreakdownPart[]>();
    for (const child of parts) {
      if (child.parts.length > 0 || child.kind === "rest" || child.kind === "group") continue;
      const key = [child.kind, child.elementType ?? "", child.attribute ?? "", child.unit ?? "", child.value.toPrecision(10)].join("\u0000");
      alike.set(key, [...(alike.get(key) ?? []), child]);
    }
    for (const members of Array.from(alike.values())) {
      if (members.length < 4) continue;
      const first = members[0];
      const group: BreakdownPart = {
        id: `${first.id}+alike`,
        kind: "group",
        label: first.elementType || "alike",
        ...(first.elementType ? { elementType: first.elementType } : {}),
        ...(first.attribute ? { attribute: first.attribute } : {}),
        ...(first.own !== undefined ? { own: first.own } : {}),
        ...(first.unit ? { unit: first.unit } : {}),
        ...(first.via ? { via: first.via } : {}),
        value: members.reduce((total, member) => total + member.value, 0),
        count: members.length,
        alike: true,
        parts: [],
      };
      const gone = new Set(members);
      parts = [...parts.filter((child) => !gone.has(child)), group];
    }
    parts = sortParts(parts);
  }
  if (parts.length > most) {
    const rest = parts.filter((child) => child.kind === "rest");
    const others = parts.filter((child) => child.kind !== "rest");
    const kept = others.slice(0, most - 1);
    const small = others.slice(most - 1);
    if (small.length > 1) {
      const counted = small.reduce((total, member) => total + (member.count ?? 1), 0);
      parts = [
        ...kept,
        {
          id: `${small[0].id}+small`,
          kind: "group",
          label: "smaller ones",
          value: small.reduce((total, member) => total + member.value, 0),
          count: counted,
          parts: [],
        },
        ...rest,
      ];
    }
  }
  return { ...part, parts };
}

/** The part with this id, and the parts on the way to it. */
export function findPart(part: BreakdownPart, id: string, way: BreakdownPart[] = []): BreakdownPart[] | null {
  if (part.id === id) return [...way, part];
  for (const child of part.parts) {
    const found = findPart(child, id, [...way, part]);
    if (found) return found;
  }
  return null;
}

/**
 * A value that is another value of the same element and nothing else (stack
 * mass = total mass, annual energy = installed capacity × hours) is one step,
 * not a column of the picture: the part takes its only part's parts, and
 * remembers the attributes it went through.
 */
export function collapseChains(part: BreakdownPart): BreakdownPart {
  let current = part;
  const through: string[] = [...(part.through ?? [])];
  while (
    current.parts.length === 1 &&
    current.parts[0].kind === "calculated" &&
    current.parts[0].parts.length > 0 &&
    current.parts[0].elementId !== undefined &&
    current.parts[0].elementId === part.elementId
  ) {
    current = current.parts[0];
    if (current.attribute) through.push(current.attribute);
  }
  return { ...part, ...(through.length ? { through } : {}), parts: current.parts.map(collapseChains) };
}

/** Sources that are alike (same type, same attribute, same value, four or more) as one line. */
export function alikeSources(sources: BreakdownSource[]): BreakdownSource[] {
  const groups = new Map<string, BreakdownSource[]>();
  for (const source of sources) {
    if (!source.elementId) continue;
    const key = [source.kind, source.elementType ?? "", source.attribute ?? "", source.unit ?? "", source.value.toPrecision(10)].join("\u0000");
    groups.set(key, [...(groups.get(key) ?? []), source]);
  }
  const gone = new Set<BreakdownSource>();
  const result: BreakdownSource[] = [];
  for (const [key, members] of Array.from(groups.entries())) {
    if (members.length < 4) continue;
    members.forEach((member) => gone.add(member));
    const first = members[0];
    result.push({
      ...first,
      key: `alike:${key}`,
      label: `${members.length} × ${first.elementType || "alike"}`,
      elementId: undefined,
      kind: first.kind,
      value: members.reduce((total, member) => total + member.value, 0),
      ways: members.reduce((total, member) => total + member.ways, 0),
      partIds: members.flatMap((member) => member.partIds),
      count: members.length,
    });
  }
  return [...sources.filter((source) => !gone.has(source)), ...result].sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
}
