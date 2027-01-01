import { canHaveRange, cleanRange, rangeWithUnit } from "./attribute-range";
import { cleanMetadata } from "./attribute-metadata";
import { modelRuleSchema } from "./contracts";
import type { ProjectFileInput } from "./project-file";
import { DRAWING_KEYS, stableJson } from "./relationship-copies";
import type { ModelRule } from "./contracts";

/*
 * What a project holds that Ecore and XMI have no place for, as the
 * annotations of shared/ecore-export.ts write it and shared/ecore-import.ts
 * reads it: which diagram shows what and where, and how an element or a
 * relationship differs from what its type gives. Values are JSON.
 *
 * The file's own objects come first: an annotation only adds to them. An
 * element or relationship that another tool took out of the file does not come
 * back because a diagram showed it, and one that it added gets a place.
 */

type Rec = Record<string, unknown>;
type FileView = NonNullable<ProjectFileInput["views"]>[number];
export type DiagramNode = NonNullable<FileView["nodes"]>[number];
export type DiagramEdge = NonNullable<FileView["edges"]>[number];
export interface Diagram {
  name: string;
  description?: string | null;
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  modelRules: NonNullable<FileView["modelRules"]>;
}

const isRecord = (value: unknown): value is Rec => typeof value === "object" && value !== null && !Array.isArray(value);
const recordOf = (value: unknown): Rec => (isRecord(value) ? value : {});

// --- diagrams -------------------------------------------------------------------

/** A relationship as one diagram draws it. */
export interface DrawnRelationship {
  id: string;
  /** The relationship it is a copy of (shared/relationship-copies.ts), when it is not the first one drawn. */
  is?: string;
  from: string;
  to: string;
  kind: string;
  /** In a model: the metamodel's relationship, as `Class/reference`. */
  of?: string;
  /** The file has no object or reference for it: this is all there is. */
  alone?: true;
  /** What the relationship says beyond that. */
  data?: Rec;
  /** Its values that differ from what the metamodel's relationship gives. */
  own?: OwnAttributes;
  /** Where its line starts and ends, and how it is drawn. */
  handles?: [string | null, string | null];
  line?: Rec;
}

/** The element's id, its position, the element it is drawn inside of, and whether its interfaces are unfolded. */
export type DrawnElement = [id: string, x: number, y: number, inside?: string | null, unfolded?: true];

export interface DiagramRecord {
  name: string;
  description?: string;
  elements: DrawnElement[];
  relationships: DrawnRelationship[];
  rules: ModelRule[];
}

const round = (value: number) => Math.round(value * 100) / 100;

export const drawnElement = (node: { id: string; position?: { x: number; y: number; unfolded?: true } | null; parentId?: string | null }): DrawnElement => {
  const { x = 0, y = 0 } = node.position ?? {};
  const placed: DrawnElement = [node.id, Number.isFinite(x) ? round(x) : 0, Number.isFinite(y) ? round(y) : 0];
  if (node.parentId || node.position?.unfolded) placed.push(node.parentId ?? null);
  if (node.position?.unfolded) placed.push(true);
  return placed;
};

const lineKeys = DRAWING_KEYS.filter((key) => key !== "copyOf");

/** How a diagram draws a relationship: only what is set. */
export function lineOf(edge: { sourceHandle?: string | null; targetHandle?: string | null; data?: unknown }): Pick<DrawnRelationship, "handles" | "line"> {
  const data = recordOf(edge.data);
  const line = Object.fromEntries(lineKeys.filter((key) => data[key] !== undefined && data[key] !== null).map((key) => [key, data[key]]));
  return {
    ...(edge.sourceHandle || edge.targetHandle ? { handles: [edge.sourceHandle ?? null, edge.targetHandle ?? null] } : {}),
    ...(Object.keys(line).length > 0 ? { line } : {}),
  };
}

export const diagramDetails = (diagram: DiagramRecord): Record<string, string | undefined> => ({
  name: diagram.name,
  description: diagram.description,
  elements: JSON.stringify(diagram.elements),
  relationships: diagram.relationships.length > 0 ? JSON.stringify(diagram.relationships) : undefined,
  rules: diagram.rules.length > 0 ? JSON.stringify(diagram.rules) : undefined,
});

export function parseJson(text: string | undefined): unknown {
  try {
    return text ? JSON.parse(text) : undefined;
  } catch {
    return undefined;
  }
}
const listOf = (text: string | undefined): unknown[] => {
  const parsed = parseJson(text);
  return Array.isArray(parsed) ? parsed : [];
};
const isText = (value: unknown): value is string => typeof value === "string" && value !== "";
const handleOf = (value: unknown) => (typeof value === "string" ? value : null);

/** A diagram's annotation; what cannot be read of it is left out. */
export function readDiagram(details: Record<string, string>): DiagramRecord {
  return {
    name: details.name || "Diagram",
    description: details.description,
    elements: listOf(details.elements).filter(
      (entry): entry is DrawnElement => Array.isArray(entry) && isText(entry[0]) && Number.isFinite(entry[1]) && Number.isFinite(entry[2]) && (entry[3] === undefined || entry[3] === null || isText(entry[3])),
    ),
    relationships: listOf(details.relationships).flatMap((entry): DrawnRelationship[] => {
      if (!isRecord(entry) || ![entry.id, entry.from, entry.to, entry.kind].every(isText)) return [];
      return [
        {
          id: entry.id as string,
          from: entry.from as string,
          to: entry.to as string,
          kind: entry.kind as string,
          ...(isText(entry.is) ? { is: entry.is } : {}),
          ...(isText(entry.of) ? { of: entry.of } : {}),
          ...(entry.alone === true ? { alone: true } : {}),
          ...(isRecord(entry.data) ? { data: entry.data } : {}),
          ...(isRecord(entry.own) ? { own: readOwnAttributes(entry.own) } : {}),
          ...(Array.isArray(entry.handles) ? { handles: [handleOf(entry.handles[0]), handleOf(entry.handles[1])] } : {}),
          ...(isRecord(entry.line) ? { line: Object.fromEntries(lineKeys.flatMap((key) => ((entry.line as Rec)[key] === undefined ? [] : [[key, (entry.line as Rec)[key]]]))) } : {}),
        },
      ];
    }),
    rules: listOf(details.rules).flatMap((entry) => {
      const rule = modelRuleSchema.safeParse(entry);
      return rule.success ? [rule.data] : [];
    }),
  };
}

/** Which relationships a project file's diagrams hold already, so that each is there once and its copies name it. */
export class PlacedRelationships {
  readonly originals = new Set<DiagramEdge>();
  private readonly ids = new Set<string>();
  /** How many copies an id has had, so that the next one is not looked for from the start. */
  private readonly copies = new Map<string, number>();

  /** `edge` as the next diagram draws it: itself the first time, a copy of it after that. */
  next(edge: DiagramEdge, drawn?: DrawnRelationship): DiagramEdge {
    const first = !this.originals.has(edge);
    this.originals.add(edge);
    const wanted = first || !drawn ? edge.id! : drawn.id;
    let id = wanted;
    let copy = this.copies.get(wanted) ?? 0;
    for (; this.ids.has(id); copy += 1) id = `${wanted}_copy${copy === 0 ? "" : copy + 1}`;
    this.copies.set(wanted, copy);
    this.ids.add(id);
    return {
      ...edge,
      id,
      sourceHandle: drawn?.handles?.[0] ?? null,
      targetHandle: drawn?.handles?.[1] ?? null,
      data: { ...recordOf(edge.data), ...drawn?.line, ...(first ? {} : { copyOf: edge.id }) },
    };
  }
}

const COLUMNS = 4;

/**
 * A project's diagrams as their annotations have them. `read` are the
 * diagrams made up without them: what is in those and in no annotation (added
 * by another tool) goes into the diagram of the same name, else the first.
 */
export function arrangeDiagrams(
  records: DiagramRecord[],
  read: Diagram[],
  options: {
    nodeOf: (id: string) => DiagramNode | undefined;
    edgeOf: (drawn: DrawnRelationship) => DiagramEdge | undefined;
    /** Whether an element is the project's own: another's is only shown here. */
    isOwn: (node: DiagramNode) => boolean;
    placed: PlacedRelationships;
    /** Counts what is placed: a small file can show large elements and relationships often. */
    spend: (steps: number) => void;
  },
): Diagram[] {
  if (records.length === 0) return read;
  const shownIds = new Set<string>();
  const idsIn = new Map<Diagram, Set<string>>();
  const diagrams = records.map((record): Diagram => {
    const ids = new Set<string>();
    const nodes: DiagramNode[] = [];
    const known = new Set(record.elements.filter(([id]) => options.nodeOf(id)).map(([id]) => id));
    for (const [id, x, y, inside, unfolded] of record.elements) {
      const node = options.nodeOf(id);
      if (!node || ids.has(id)) continue;
      ids.add(id);
      options.spend(5);
      // An import takes an element's data from the first diagram of its project that shows it.
      const data = options.isOwn(node) && !shownIds.has(id) ? node.data : { label: node.data?.label };
      shownIds.add(id);
      nodes.push({ ...node, data, position: { x, y, ...(unfolded === true ? { unfolded: true as const } : {}) }, parentId: inside && inside !== id && known.has(inside) ? inside : null });
    }
    const edges = record.relationships.flatMap((drawn) => {
      const edge = options.edgeOf(drawn);
      if (!edge || !ids.has(edge.source) || !ids.has(edge.target)) return [];
      const { attributes } = recordOf(edge.data);
      options.spend(5 * (1 + (Array.isArray(attributes) ? attributes.length : 0)));
      return [options.placed.next(edge, drawn)];
    });
    const diagram = { name: record.name, description: record.description, nodes, edges, modelRules: [...record.rules] };
    idsIn.set(diagram, ids);
    return diagram;
  });
  for (const view of read) {
    options.spend(1 + diagrams.length / 10);
    const home = diagrams.find((diagram) => diagram.name === view.name) ?? diagrams[0];
    home.modelRules.push(...view.modelRules);
    const ids = idsIn.get(home)!;
    options.spend(home.nodes.length / 10);
    const bottom = home.nodes.reduce((lowest, node) => Math.max(lowest, node.position.y + 240), 0);
    let added = 0;
    const add = (node: DiagramNode | undefined) => {
      if (!node || ids.has(node.id)) return;
      ids.add(node.id);
      home.nodes.push({ ...node, position: { x: (added % COLUMNS) * 320, y: bottom + Math.floor(added / COLUMNS) * 240 }, parentId: null });
      added += 1;
    };
    for (const node of view.nodes) if (options.isOwn(node) && !shownIds.has(node.id)) add(node);
    for (const edge of view.edges) {
      if (options.placed.originals.has(edge)) continue;
      add(options.nodeOf(edge.source));
      add(options.nodeOf(edge.target));
      home.edges.push(options.placed.next(edge));
    }
  }
  return diagrams;
}

// --- an element's own attributes ---------------------------------------------------

export interface OwnAttributes {
  /** By the id of the type's attribute: what differs from it. `null` is nothing where the type has something. */
  changed?: Record<string, Rec>;
  /** Attributes that the type does not have. */
  added?: Rec[];
}

export function readOwnAttributes(raw: Rec): OwnAttributes {
  const changed = Object.entries(recordOf(raw.changed)).filter((entry): entry is [string, Rec] => isRecord(entry[1]));
  const added = Array.isArray(raw.added) ? raw.added.filter(isRecord) : [];
  return { ...(changed.length > 0 ? { changed: Object.fromEntries(changed) } : {}), ...(added.length > 0 ? { added } : {}) };
}

/** What an attribute holds itself, not as a copy of its type's. */
const NOT_COMPARED = new Set(["id", "value", "values", "inheritedFrom"]);

/** A setting that says nothing: not set, empty, or off. */
const isNothing = (value: unknown) =>
  value === undefined || value === null || value === false || value === "" || (typeof value === "object" && Object.keys(value as object).length === 0);

/** What an element's attribute says differently than its type's; undefined when it is a plain copy. */
export function attributeChanges(own: Rec, type: Rec): Rec | undefined {
  const changes: Rec = {};
  for (const key of new Set([...Object.keys(own), ...Object.keys(type)])) {
    if (NOT_COMPARED.has(key)) continue;
    // Not said at all, as in files made by hand: the type's. Without a range or metadata, it has none.
    if (own[key] === undefined && key !== "range" && key !== "metadata") continue;
    let [mine, given] = [own[key], type[key]];
    if (key === "range") {
      // Bounds without a unit of their own are in their attribute's.
      if (!canHaveRange(own.type as string) || stableJson(rangeWithUnit(own)) === stableJson(rangeWithUnit(type))) continue;
      [mine, given] = [cleanRange(mine), cleanRange(given)];
    } else if (key === "metadata") [mine, given] = [cleanMetadata(mine), cleanMetadata(given)];
    else if (typeof mine === "string" && typeof given === "string") [mine, given] = [mine.trim(), given.trim()];
    if (isNothing(mine) ? isNothing(given) : stableJson(mine) === stableJson(given)) continue;
    changes[key] = isNothing(mine) && typeof mine !== "string" ? null : mine;
  }
  return Object.keys(changes).length > 0 ? changes : undefined;
}

/** Attributes as the type gives them, with an element's own changes and additions. */
export function withOwnAttributes(attributes: Rec[], own: OwnAttributes | undefined): Rec[] {
  if (!own) return attributes;
  const changed = new Map(Object.entries(own.changed ?? {}));
  return [
    ...attributes.map((attribute) => {
      const { value, ...changes } = changed.get(String(attribute.id)) ?? {};
      const next: Rec = { ...attribute, ...changes, ...(typeof value === "string" && !attribute.value ? { value } : {}) };
      for (const [key, change] of Object.entries(changes)) if (change === null) delete next[key];
      return next;
    }),
    ...(own.added ?? []),
  ];
}

// --- a value for each entry of a list (#473) ------------------------------------------

/** On an attribute written once for each entry of a list: the one attribute it is, in Symlit. */
export interface EntryOf {
  id: string;
  name: string;
  list: string;
  entry: string;
  formula?: string;
}

const entryOf = (attribute: Rec): EntryOf | undefined => {
  const of = attribute.entryOf;
  return isRecord(of) && [of.id, of.name, of.list, of.entry].every(isText) ? (of as unknown as EntryOf) : undefined;
};

/** Attributes with those written for each entry of a list as the one attribute they are. */
export function foldEntries(attributes: Rec[]): Rec[] {
  if (!attributes.some(entryOf)) return attributes;
  const folded = new Map<string, Rec>();
  return attributes.flatMap((attribute) => {
    const of = entryOf(attribute);
    if (!of) return [attribute];
    const known = folded.get(of.id);
    const value = typeof attribute.value === "string" ? attribute.value : "";
    if (known) {
      if (value) (known.values as Rec)[of.entry] = value;
      return [];
    }
    const { entryOf: _entry, ...rest } = attribute;
    const from = recordOf(attribute.inheritedFrom);
    const one: Rec = {
      ...rest,
      id: of.id,
      name: of.name,
      per: of.list,
      value: "",
      values: value ? { [of.entry]: value } : {},
      ...(of.formula ? { formula: of.formula } : {}),
      ...(isText(from.attrId) ? { inheritedFrom: { ...from, attrId: from.attrId.replace(/@[^@]*$/, "") } } : {}),
    };
    folded.set(of.id, one);
    return [one];
  });
}
