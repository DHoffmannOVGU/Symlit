/**
 * EXPERIMENT (creative experiment 6): "these look alike".
 *
 * The elements of one type are compared with each other by what they are
 * related to. What most of them have is the type's usual shape; an element
 * that lacks a part of it, or has something the others do not, is an odd one
 * out. From that follow three kinds of proposal: what the metamodel could
 * say ("every Station has a Line"), what a model may have forgotten ("these
 * two have none"), and the usual shape as a pattern to insert the next one
 * with (shared/patterns.ts).
 *
 * Pure: it reads a project's graph and changes nothing.
 */

export interface AlikeAttribute {
  id?: string;
  name: string;
  type?: string;
  value?: unknown;
  formula?: string;
  unit?: string;
}

export interface AlikeElement {
  id: string;
  name: string;
  /** The name of its type. */
  type: string;
  typeId?: string;
  kind?: string;
  attributes: AlikeAttribute[];
}

export interface AlikeRelationship {
  source: string;
  target: string;
  name: string;
  kind?: string;
  /** The metamodel relationship it was made from. */
  relationId?: string;
}

export interface AlikeGraph {
  elements: AlikeElement[];
  relationships: AlikeRelationship[];
}

/** How many of a type's elements have something: all, most, a part, or hardly any. */
export type Standing = "always" | "usual" | "some" | "rare";

/** One thing the elements of a type may have: a relationship to elements of some type. */
export interface AlikeColumn {
  key: string;
  /** "out": the element is the relationship's source; "in": its target. */
  direction: "out" | "in";
  relationship: string;
  /** The type at the other end. */
  otherType: string;
  otherTypeKey: string;
  /** How many elements have at least one. */
  have: number;
  standing: Standing;
  /** How many of them the elements that have it mostly have; null when they differ too much. */
  usualCount: number | null;
  least: number;
  most: number;
}

export interface AlikeRow {
  elementId: string;
  name: string;
  /** How many it has, per column. */
  counts: number[];
  /** Columns of the usual shape that it lacks. */
  missing: number[];
  /** Columns hardly any other element has. */
  extra: number[];
  /** Columns where it has another number than usual. */
  differs: number[];
  /** Which of the type's shapes it has (index into `shapes`). */
  shape: number;
}

export interface NamedElement {
  id: string;
  name: string;
}

export type AlikeFinding =
  /** Every element has it (and the same number of it): the metamodel could say so. */
  | { kind: "always"; column: number; count: number | null }
  /** Most have it; these do not. */
  | { kind: "missing"; column: number; elements: NamedElement[] }
  /** Hardly any has it; these do. */
  | { kind: "extra"; column: number; elements: NamedElement[] }
  /** Most have the same number of it; these have another. */
  | { kind: "count"; column: number; usual: number; elements: Array<NamedElement & { count: number }> }
  /** The elements fall into two groups by these columns: maybe two types. */
  | { kind: "split"; columns: number[]; with: NamedElement[]; without: NamedElement[] }
  /** An entered value that is the same on every element. */
  | { kind: "same-value"; attribute: string; value: string; unit?: string }
  /** Most elements have a value here; these have none. */
  | { kind: "unfilled"; attribute: string; elements: NamedElement[] }
  /** No element has a value here. */
  | { kind: "never-filled"; attribute: string };

export interface TypeLikeness {
  key: string;
  type: string;
  typeId?: string;
  /** The elements of a type together with those of the types that specialize it; `kinds` says how many types. */
  kinds?: number;
  elements: number;
  columns: AlikeColumn[];
  rows: AlikeRow[];
  /** Elements with exactly the same relationships, the largest group first. */
  shapes: Array<{ elements: number }>;
  /** 0 to 1: how far the elements agree on what they have. */
  regularity: number;
  /** How many elements lack something most of the others have (a relationship or a value). */
  odd: number;
  findings: AlikeFinding[];
  /** The element closest to the usual shape, the model for a pattern. */
  modelId: string;
}

/** Two types whose elements have much the same values and relationships. */
export interface AlikeTypes {
  a: { key: string; type: string; elements: number };
  b: { key: string; type: string; elements: number };
  /** 0 to 1. */
  likeness: number;
  shared: string[];
  onlyA: string[];
  onlyB: string[];
  /** A type both already specialize, when there is one. */
  commonParent?: string;
}

export interface AlikeOptions {
  /** A type is looked at from this many elements on (default 3). */
  least?: number;
  /** Which types specialize which, to leave such pairs out of `alikeTypes`. */
  parents?: ReadonlyMap<string, ReadonlySet<string>>;
  typeNames?: ReadonlyMap<string, string>;
  /**
   * The types a metamodel relationship is drawn between, by its id. With it,
   * the other end of a relationship counts as the type the metamodel names
   * ("staffs → Clinical area"), not as the more special type the element there
   * happens to have ("staffs → Majors", "staffs → Minors").
   */
  relationEnds?: ReadonlyMap<string, { sourceTypeId: string; targetTypeId: string }>;
}

const USUAL = 0.75;
const RARE = 0.25;

const typeKeyOf = (element: Pick<AlikeElement, "type" | "typeId" | "kind">) => element.typeId ?? `name:${element.type || element.kind || ""}`;
const typeLabelOf = (element: Pick<AlikeElement, "type" | "kind">) => element.type || element.kind || "Element";
const relationLabel = (relationship: AlikeRelationship) => relationship.name.trim() || relationship.kind || "related to";
const relationKey = (relationship: AlikeRelationship) => relationship.relationId ?? relationLabel(relationship).toLowerCase();

const isCalculated = (attribute: AlikeAttribute) =>
  attribute.type === "related" || attribute.type === "derived" || Boolean(attribute.formula && attribute.formula.trim());

const valueText = (value: unknown): string => {
  if (value === undefined || value === null) return "";
  if (typeof value === "object") return Array.isArray(value) && value.length === 0 ? "" : JSON.stringify(value);
  return String(value).trim();
};

const standingOf = (have: number, all: number): Standing => {
  const share = have / all;
  if (have === all) return "always";
  if (share >= USUAL) return "usual";
  if (share <= RARE) return "rare";
  return "some";
};

const named = (element: AlikeElement): NamedElement => ({ id: element.id, name: element.name || "(no name)" });
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, undefined, { numeric: true });

interface Links {
  /** Per column key: the elements at the other end. */
  others: Map<string, string[]>;
}

interface ColumnSeed {
  direction: "out" | "in";
  relationship: string;
  otherType: string;
  otherTypeKey: string;
}

/** What every element is related to, as columns a type's elements can be compared by. */
function linksOf(graph: AlikeGraph, options: AlikeOptions = {}) {
  const elements = new Map(graph.elements.map((element) => [element.id, element]));
  const links = new Map<string, Links>(graph.elements.map((element) => [element.id, { others: new Map() }]));
  const seeds = new Map<string, ColumnSeed>();
  const add = (own: string, other: string, direction: "out" | "in", relationship: AlikeRelationship) => {
    const otherElement = elements.get(other);
    const entry = links.get(own);
    if (!otherElement || !entry) return;
    // The type at the other end: as the metamodel relationship names it, else the element's own.
    const ends = relationship.relationId ? options.relationEnds?.get(relationship.relationId) : undefined;
    const declared = ends ? (direction === "out" ? ends.targetTypeId : ends.sourceTypeId) : undefined;
    const declaredName = declared ? options.typeNames?.get(declared) : undefined;
    const otherTypeKey = declared && declaredName ? declared : typeKeyOf(otherElement);
    const key = `${direction}\u0000${relationKey(relationship)}\u0000${otherTypeKey}`;
    if (!seeds.has(key)) {
      seeds.set(key, { direction, relationship: relationLabel(relationship), otherType: declaredName ?? typeLabelOf(otherElement), otherTypeKey });
    }
    const list = entry.others.get(key);
    if (list) list.push(other);
    else entry.others.set(key, [other]);
  };
  for (const relationship of graph.relationships) {
    add(relationship.source, relationship.target, "out", relationship);
    if (relationship.source !== relationship.target) add(relationship.target, relationship.source, "in", relationship);
  }
  return { elements, links, seeds };
}

/** The number most of `counts` share, or null when fewer than three quarters agree. */
function usualOf(counts: number[]): number | null {
  const times = new Map<number, number>();
  for (const count of counts) times.set(count, (times.get(count) ?? 0) + 1);
  let best = 0;
  let bestTimes = 0;
  times.forEach((seen, count) => {
    if (seen > bestTimes) {
      best = count;
      bestTimes = seen;
    }
  });
  return counts.length > 0 && bestTimes / counts.length >= USUAL ? best : null;
}

function likenessOfType(key: string, members: AlikeElement[], context: ReturnType<typeof linksOf>, family?: { type: string; kinds: number }): TypeLikeness {
  const all = members.length;
  const sorted = [...members].sort(byName);

  // The columns: everything any element of the type is related to.
  const holders = new Map<string, AlikeElement[]>();
  for (const element of sorted) {
    context.links.get(element.id)!.others.forEach((_, columnKey) => {
      const list = holders.get(columnKey);
      if (list) list.push(element);
      else holders.set(columnKey, [element]);
    });
  }
  const columns: AlikeColumn[] = Array.from(holders.entries())
    .map(([columnKey, having]) => {
      const counts = having.map((element) => context.links.get(element.id)!.others.get(columnKey)!.length);
      return {
        key: columnKey,
        ...context.seeds.get(columnKey)!,
        have: having.length,
        standing: standingOf(having.length, all),
        usualCount: usualOf(counts),
        least: Math.min(...counts),
        most: Math.max(...counts),
      };
    })
    .sort((a, b) => b.have - a.have || a.direction.localeCompare(b.direction) || a.relationship.localeCompare(b.relationship) || a.otherType.localeCompare(b.otherType));

  // The rows, and what is odd about each.
  const shapeOf = new Map<string, number>();
  const shapeSizes: number[] = [];
  const rows: AlikeRow[] = sorted.map((element) => {
    const own = context.links.get(element.id)!.others;
    const counts = columns.map((column) => own.get(column.key)?.length ?? 0);
    const missing: number[] = [];
    const extra: number[] = [];
    const differs: number[] = [];
    columns.forEach((column, index) => {
      const count = counts[index];
      if (count === 0) {
        if (column.standing === "usual") missing.push(index);
        return;
      }
      if (column.standing === "rare") extra.push(index);
      else if (column.standing !== "some" && column.usualCount !== null && count !== column.usualCount) differs.push(index);
    });
    const signature = counts.join(",");
    let shape = shapeOf.get(signature);
    if (shape === undefined) {
      shape = shapeSizes.length;
      shapeOf.set(signature, shape);
      shapeSizes.push(0);
    }
    shapeSizes[shape] += 1;
    return { elementId: element.id, name: element.name || "(no name)", counts, missing, extra, differs, shape };
  });
  // Number the shapes by size, the most common first.
  const order = shapeSizes.map((size, index) => ({ size, index })).sort((a, b) => b.size - a.size || a.index - b.index);
  const renumber = new Map(order.map((entry, position) => [entry.index, position]));
  for (const row of rows) row.shape = renumber.get(row.shape)!;

  const elementOf = (row: AlikeRow) => ({ id: row.elementId, name: row.name });
  const findings: AlikeFinding[] = [];
  columns.forEach((column, index) => {
    if (column.standing === "always") findings.push({ kind: "always", column: index, count: column.usualCount !== null && column.least === column.most ? column.usualCount : null });
    if (column.standing === "usual") findings.push({ kind: "missing", column: index, elements: rows.filter((row) => row.counts[index] === 0).map(elementOf) });
    if (column.standing === "rare") findings.push({ kind: "extra", column: index, elements: rows.filter((row) => row.counts[index] > 0).map(elementOf) });
    if ((column.standing === "always" || column.standing === "usual") && column.usualCount !== null) {
      const other = rows.filter((row) => row.counts[index] > 0 && row.counts[index] !== column.usualCount);
      if (other.length > 0) {
        findings.push({ kind: "count", column: index, usual: column.usualCount, elements: other.map((row) => ({ ...elementOf(row), count: row.counts[index] })) });
      }
    }
  });
  // Columns that only a part of the elements has: the same part for several columns is one split.
  const splits = new Map<string, number[]>();
  columns.forEach((column, index) => {
    if (column.standing !== "some" || column.otherTypeKey === key || `family:${column.otherTypeKey}` === key) return;
    if (column.have < 2 || all - column.have < 2) return;
    const having = rows.map((row) => (row.counts[index] > 0 ? "1" : "0")).join("");
    const list = splits.get(having);
    if (list) list.push(index);
    else splits.set(having, [index]);
  });
  splits.forEach((indexes) => {
    const first = indexes[0];
    findings.push({
      kind: "split",
      columns: indexes,
      with: rows.filter((row) => row.counts[first] > 0).map(elementOf),
      without: rows.filter((row) => row.counts[first] === 0).map(elementOf),
    });
  });

  // Entered values: the same everywhere, missing on a few, or on all.
  const attributes = new Map<string, { name: string; unit?: string; values: Map<string, string> }>();
  for (const element of sorted) {
    for (const attribute of element.attributes) {
      if (isCalculated(attribute) || attribute.type === "boolean" || !attribute.name?.trim()) continue;
      const attributeKey = attribute.name.trim().toLowerCase();
      let entry = attributes.get(attributeKey);
      if (!entry) {
        entry = { name: attribute.name.trim(), unit: attribute.unit || undefined, values: new Map() };
        attributes.set(attributeKey, entry);
      }
      entry.values.set(element.id, valueText(attribute.value));
    }
  }
  attributes.forEach((entry) => {
    if (entry.values.size < all) return; // not an attribute of every element: not the type's
    const filled = sorted.filter((element) => entry.values.get(element.id) !== "");
    if (filled.length === 0) {
      findings.push({ kind: "never-filled", attribute: entry.name });
    } else if (filled.length === all) {
      const first = entry.values.get(sorted[0].id)!;
      if (sorted.every((element) => entry.values.get(element.id) === first)) {
        findings.push({ kind: "same-value", attribute: entry.name, value: first, ...(entry.unit ? { unit: entry.unit } : {}) });
      }
    } else if (filled.length / all >= USUAL) {
      findings.push({ kind: "unfilled", attribute: entry.name, elements: sorted.filter((element) => entry.values.get(element.id) === "").map(named) });
    }
  });

  const agreement = columns.length === 0 ? 1 : columns.reduce((total, column) => total + Math.max(column.have, all - column.have) / all, 0) / columns.length;
  const oddRows = new Set<string>();
  for (const row of rows) if (row.missing.length > 0) oddRows.add(row.elementId);
  for (const finding of findings) if (finding.kind === "unfilled") finding.elements.forEach((element) => oddRows.add(element.id));

  // The model for a pattern: an element of the most common shape with nothing odd about it, if there is one.
  const distance = (row: AlikeRow) => row.missing.length + row.extra.length + row.differs.length * 0.5 + row.shape * 0.01;
  const model = rows.reduce((best, row) => (distance(row) < distance(best) ? row : best), rows[0]);

  return {
    key,
    type: family?.type ?? typeLabelOf(sorted[0]),
    ...(family ? { kinds: family.kinds } : sorted[0].typeId ? { typeId: sorted[0].typeId } : {}),
    elements: all,
    columns,
    rows,
    shapes: order.map((entry) => ({ elements: entry.size })),
    regularity: agreement,
    odd: oddRows.size,
    findings,
    modelId: model.elementId,
  };
}

/** Every type with enough elements, compared within itself. The largest first. */
export function lookAlike(graph: AlikeGraph, options: AlikeOptions = {}): TypeLikeness[] {
  const least = options.least ?? 3;
  const context = linksOf(graph, options);
  const byType = new Map<string, AlikeElement[]>();
  for (const element of graph.elements) {
    const key = typeKeyOf(element);
    const list = byType.get(key);
    if (list) list.push(element);
    else byType.set(key, [element]);
  }
  const found = Array.from(byType.entries())
    .filter(([, members]) => members.length >= least)
    .map(([key, members]) => likenessOfType(key, members, context));

  // A type with the types that specialize it: "Zone" for Majors, Minors and Resuscitation, one element each.
  if (options.parents) {
    const families = new Map<string, { members: AlikeElement[]; kinds: Set<string> }>();
    byType.forEach((members, key) => {
      const above = ancestorsOf(key, options.parents!);
      above.add(key);
      above.forEach((parent) => {
        let family = families.get(parent);
        if (!family) {
          family = { members: [], kinds: new Set() };
          families.set(parent, family);
        }
        family.members.push(...members);
        family.kinds.add(key);
      });
    });
    families.forEach((family, parent) => {
      const name = options.typeNames?.get(parent);
      if (!name || family.kinds.size < 2 || family.members.length < least) return;
      // Only where it shows something new: most of its elements are of kinds too small to compare alone.
      const alone = family.members.filter((member) => (byType.get(typeKeyOf(member))?.length ?? 0) < least).length;
      if (alone < least || alone * 2 < family.members.length) return;
      found.push(likenessOfType(`family:${parent}`, family.members, context, { type: name, kinds: family.kinds.size }));
    });
  }
  return found.sort((a, b) => b.elements - a.elements || a.type.localeCompare(b.type));
}

function ancestorsOf(typeKey: string, parents: ReadonlyMap<string, ReadonlySet<string>>): Set<string> {
  const seen = new Set<string>();
  const queue = [typeKey];
  while (queue.length > 0) {
    const current = queue.pop()!;
    parents.get(current)?.forEach((parent) => {
      if (!seen.has(parent)) {
        seen.add(parent);
        queue.push(parent);
      }
    });
  }
  return seen;
}

/**
 * Pairs of types whose elements have much the same values and relationships:
 * candidates for a shared parent type. A relationship to the own type counts
 * as the same thing for both ("followed by another of its kind").
 */
export function alikeTypes(graph: AlikeGraph, options: AlikeOptions = {}): AlikeTypes[] {
  const context = linksOf(graph, options);
  const byType = new Map<string, AlikeElement[]>();
  for (const element of graph.elements) {
    const key = typeKeyOf(element);
    const list = byType.get(key);
    if (list) list.push(element);
    else byType.set(key, [element]);
  }
  const traits = Array.from(byType.entries()).map(([key, members]) => {
    const seen = new Map<string, { label: string; elements: Set<string> }>();
    const note = (trait: string, label: string, elementId: string) => {
      const entry = seen.get(trait);
      if (entry) entry.elements.add(elementId);
      else seen.set(trait, { label, elements: new Set([elementId]) });
    };
    for (const element of members) {
      for (const attribute of element.attributes) {
        if (attribute.name?.trim()) note(`a:${attribute.name.trim().toLowerCase()}`, attribute.name.trim(), element.id);
      }
      context.links.get(element.id)!.others.forEach((_, columnKey) => {
        const seed = context.seeds.get(columnKey)!;
        const other = seed.otherTypeKey === key ? "its own kind" : seed.otherType;
        const label = seed.direction === "out" ? `${seed.relationship} → ${other}` : `${other} → ${seed.relationship}`;
        note(`l:${seed.direction}:${seed.relationship.toLowerCase()}:${seed.otherTypeKey === key ? "self" : seed.otherTypeKey}`, label, element.id);
      });
    }
    // What at least half of the type's elements have.
    const kept = new Map<string, string>();
    seen.forEach((entry, trait) => {
      if (entry.elements.size * 2 >= members.length) kept.set(trait, entry.label);
    });
    return { key, type: typeLabelOf(members[0]), elements: members.length, traits: kept };
  });

  const pairs: AlikeTypes[] = [];
  for (let i = 0; i < traits.length; i += 1) {
    for (let j = i + 1; j < traits.length; j += 1) {
      const a = traits[i];
      const b = traits[j];
      const shared: string[] = [];
      const onlyA: string[] = [];
      a.traits.forEach((label, trait) => (b.traits.has(trait) ? shared : onlyA).push(label));
      const onlyB: string[] = [];
      b.traits.forEach((label, trait) => {
        if (!a.traits.has(trait)) onlyB.push(label);
      });
      const likeness = shared.length / Math.max(1, shared.length + onlyA.length + onlyB.length);
      if (shared.length < 3 || likeness < 0.6) continue;
      let commonParent: string | undefined;
      if (options.parents) {
        const above = ancestorsOf(a.key, options.parents);
        const aboveB = ancestorsOf(b.key, options.parents);
        if (above.has(b.key) || aboveB.has(a.key)) continue; // one already specializes the other
        const common = Array.from(above).find((parent) => aboveB.has(parent));
        if (common) commonParent = options.typeNames?.get(common) ?? "a parent type";
      }
      pairs.push({
        a: { key: a.key, type: a.type, elements: a.elements },
        b: { key: b.key, type: b.type, elements: b.elements },
        likeness,
        shared,
        onlyA,
        onlyB,
        ...(commonParent ? { commonParent } : {}),
      });
    }
  }
  return pairs.sort((x, y) => y.likeness - x.likeness || y.shared.length - x.shared.length);
}

/** The usual shape of a type around one of its elements, as the parts of a pattern. */
export interface UsualStructure {
  rootId: string;
  /** Elements that belong to the root alone: a pattern copies them. */
  copies: string[];
  /** Elements that other elements of the type relate to as well: a pattern binds them (slots). */
  slots: string[];
  /** The relationships between the root and those elements (indexes into the graph's relationships). */
  relationships: number[];
}

/**
 * What a pattern of a type's usual shape holds, taken from its model element:
 * the element, and what it is related to through the relationships most
 * elements of the type have. An element at the other end that is a part of
 * this one (a composition), or related to nothing else, belongs to it and is
 * copied; any other (the Line of a Station) is there already and becomes a
 * slot.
 */
export function usualStructure(graph: AlikeGraph, likeness: TypeLikeness, options: AlikeOptions = {}): UsualStructure {
  const context = linksOf(graph, options);
  const rootId = likeness.modelId;
  const sameType = new Set(likeness.rows.map((row) => row.elementId));
  // How many relationships every element has, and what the root is the whole of.
  const degree = new Map<string, number>();
  const parts = new Set<string>();
  for (const relationship of graph.relationships) {
    degree.set(relationship.source, (degree.get(relationship.source) ?? 0) + 1);
    degree.set(relationship.target, (degree.get(relationship.target) ?? 0) + 1);
    if (relationship.source === rootId && relationship.kind === "composition") parts.add(relationship.target);
  }
  const own = context.links.get(rootId)?.others ?? new Map<string, string[]>();
  const usualKeys = new Set<string>();
  const copies = new Set<string>();
  const slots = new Set<string>();
  for (const column of likeness.columns) {
    if (column.standing !== "always" && column.standing !== "usual") continue;
    const others = own.get(column.key);
    if (!others) continue;
    usualKeys.add(column.key);
    const take = column.usualCount ?? 1;
    for (const other of Array.from(new Set(others)).slice(0, Math.max(1, take))) {
      if (other === rootId || sameType.has(other)) continue; // another of its kind is not part of its shape
      if (parts.has(other) || degree.get(other) === 1) copies.add(other);
      else slots.add(other);
    }
  }
  slots.forEach((id) => copies.delete(id));
  const relationships: number[] = [];
  graph.relationships.forEach((relationship, index) => {
    const outwards = relationship.source === rootId && (copies.has(relationship.target) || slots.has(relationship.target));
    const inwards = relationship.target === rootId && (copies.has(relationship.source) || slots.has(relationship.source));
    if (!outwards && !inwards) return;
    const otherId = outwards ? relationship.target : relationship.source;
    const prefix = `${outwards ? "out" : "in"}\u0000${relationKey(relationship)}\u0000`;
    const usual = Array.from(usualKeys).some((key) => key.startsWith(prefix) && own.get(key)?.includes(otherId));
    if (usual) relationships.push(index);
  });
  return { rootId, copies: Array.from(copies), slots: Array.from(slots), relationships };
}

/** A copied element's name with the root's name taken out, so that inserting fills it in ("{name} north platform"). */
export function patternNameOf(name: string, rootName: string, placeholder = "{name}"): string {
  const root = rootName.trim();
  if (!root || !name.includes(root)) return name;
  return name.split(root).join(placeholder);
}

/** A column as words: "has platform → Platform" or "Line → serves". */
export function columnWords(column: Pick<AlikeColumn, "direction" | "relationship" | "otherType">): string {
  return column.direction === "out" ? `${column.relationship} → ${column.otherType}` : `${column.otherType} → ${column.relationship}`;
}
