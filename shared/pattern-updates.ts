import { z } from "zod";
import { PATTERN_NAME_PLACEHOLDER } from "./patterns";
import {
  changedParts,
  ELEMENT_PARTS,
  hash,
  joinPatches,
  partFingerprints,
  RELATIONSHIP_PARTS,
  sameParts,
  stable,
  withPatch,
  type PartFingerprints,
} from "./pattern-parts";

/*
 * Update from pattern: copies of a pattern stay independent (clone and own),
 * but can take over what changed in the pattern since they were inserted or
 * last updated. Rules U1 to U7 are in docs/decisions/patterns.md.
 *
 * Every copy remembers, in `data.pattern`, a fingerprint of its content as
 * the pattern had it (the base). Comparing base, the copy now (mine) and the
 * pattern now (theirs) tells which side changed:
 * - only the pattern: the change is offered and ticked;
 * - both: a conflict, offered but not ticked (the copy's edits win unless chosen);
 * - only the copy: nothing to offer.
 * The name, the description, the type and each attribute are compared on their
 * own (shared/pattern-parts.ts). Copies made before that was recorded
 * (`parts`) are compared as a whole until their next update.
 * Layout is never compared: where copies sit stays the modeller's.
 */

/** Where an element or relationship copied from a pattern came from (`data.pattern`). */
export interface PatternOrigin {
  patternId: number;
  projectId: number;
  /** The element (or relationship) in the pattern this one is a copy of. */
  elementId: string;
  /** Shared by everything one insert created. */
  insertionId: string;
  /** What `{name}` was filled with on insert. */
  name?: string;
  /** What the pattern's other blanks, such as `{level}`, were filled with. */
  values?: Record<string, string>;
  /** Fingerprint of the content the pattern had when this was inserted or last updated. */
  fingerprint?: string;
  /** The same for each part of the content: name, description, type and each attribute. */
  parts?: PartFingerprints;
  /** Ids of the pattern's elements and relationships at that time; ones added later are new. */
  members?: string[];
  /**
   * What stands in for a part of the pattern without being a copy of it: slots bound on insert (slot id to
   * element id), and in a first copy the elements and relationships that already followed another pattern.
   */
  bound?: Record<string, string>;
  /** A shared element: one per model, linked from every insert of the pattern. */
  shared?: boolean;
  /** The options chosen on insert, for a pattern that has some. */
  configuration?: string[];
}

export const patternOriginSchema = z
  .object({
    patternId: z.number(),
    projectId: z.number(),
    elementId: z.string(),
    insertionId: z.string(),
    name: z.string().optional(),
    values: z.record(z.string(), z.string()).optional(),
    fingerprint: z.string().optional(),
    parts: z.record(z.string(), z.string()).optional(),
    members: z.array(z.string()).optional(),
    bound: z.record(z.string(), z.string()).optional(),
    shared: z.boolean().optional(),
    configuration: z.array(z.string()).optional(),
  })
  .passthrough();

/**
 * Where an element or relationship was copied from; null when it is not a
 * copy. Most elements are not, so those return before the schema check: the
 * editor asks this of every element after each change.
 */
export function originOf(data: unknown): PatternOrigin | null {
  const pattern = (data as { pattern?: unknown } | null | undefined)?.pattern;
  if (typeof pattern !== "object" || pattern === null) return null;
  const parsed = patternOriginSchema.safeParse(pattern);
  return parsed.success ? (parsed.data as PatternOrigin) : null;
}

type Data = Record<string, unknown>;
const asData = (value: unknown): Data => (typeof value === "object" && value !== null ? (value as Data) : {});
const text = (value: unknown) => (typeof value === "string" ? value : "");

/** What an element's content is: its name, description, type and attribute values. */
const ELEMENT_CONTENT_KEYS = ["label", "description", "typeId", "attributes"] as const;
/** What a relationship's content is; its look (line, arrows, anchors) is layout. */
const RELATIONSHIP_CONTENT_KEYS = [
  "relationId",
  "label",
  "description",
  "multiplicity",
  "sourceRole",
  "targetRole",
  "variability",
  "attributes",
] as const;

function pick(data: unknown, keys: readonly string[]): Data {
  const source = asData(data);
  const picked: Data = {};
  for (const key of keys) {
    if (key === "attributes") {
      // Attribute ids are bookkeeping; compare names, values, formulas and units.
      const attributes = Array.isArray(source.attributes) ? source.attributes : [];
      if (attributes.length > 0) {
        picked.attributes = attributes.map((attribute) => {
          const { id: _id, ...rest } = asData(attribute);
          return rest;
        });
      }
    } else if (source[key] !== undefined) {
      picked[key] = source[key];
    }
  }
  return picked;
}

export function elementFingerprint(kind: string, data: unknown): string {
  return hash(stable({ kind, ...pick(data, ELEMENT_CONTENT_KEYS) }));
}

export function relationshipFingerprint(edgeType: string | null | undefined, data: unknown): string {
  return hash(stable({ edgeType: edgeType || text(asData(data).edgeType) || "association", ...pick(data, RELATIONSHIP_CONTENT_KEYS) }));
}

const relationshipContent = (edgeType: string | null | undefined, data: unknown): Data => ({
  ...asData(data),
  edgeType: edgeType || text(asData(data).edgeType) || "association",
});

/** What an element copied from a pattern remembers of its content (U1). */
export const elementBase = (kind: string, data: unknown) => ({
  fingerprint: elementFingerprint(kind, data),
  parts: partFingerprints(ELEMENT_PARTS, data),
});

/** What a relationship copied from a pattern remembers of its content (U1). */
export const relationshipBase = (edgeType: string | null | undefined, data: unknown) => ({
  fingerprint: relationshipFingerprint(edgeType, data),
  parts: partFingerprints(RELATIONSHIP_PARTS, relationshipContent(edgeType, data)),
});

/** The copy's data with the pattern's content taken over; everything else (layout, style, rules) stays. */
function withContent(own: unknown, from: unknown, keys: readonly string[], extra: readonly string[] = []): Data {
  const result: Data = { ...asData(own) };
  const source = asData(from);
  for (const key of [...keys, ...extra]) {
    if (source[key] === undefined) delete result[key];
    else result[key] = source[key];
  }
  return result;
}

/** Fills `{name}` in a name or description. */
export function fillName<T>(data: T, name: string | undefined): T {
  if (!name || typeof data !== "object" || data === null) return data;
  const filled = { ...(data as Data) };
  for (const key of ["label", "description"] as const) {
    const value = filled[key];
    if (typeof value === "string") filled[key] = value.split(PATTERN_NAME_PLACEHOLDER).join(name);
  }
  return filled as T;
}

/** A pattern element as the copy would have it: name filled, not a slot, no origin. */
function asCopied(data: unknown, name: string | undefined): Data {
  const { slot: _slot, shared: _shared, pattern: _pattern, ...rest } = asData(data);
  return fillName(rest, name);
}

export interface PlanNode {
  id: string;
  type: string;
  position: { x: number; y: number };
  parentId?: string | null;
  data?: unknown;
}

export interface PlanEdge {
  id: string;
  source: string;
  target: string;
  edgeType?: string | null;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  data?: unknown;
}

export const patternChangeSchema = z.object({
  /** Unique within one review. */
  id: z.string(),
  action: z.enum(["add", "update", "remove"]),
  target: z.enum(["element", "relationship"]),
  /** What the review shows, e.g. the element's name. */
  label: z.string(),
  /** Why it is (not) ticked, e.g. "You changed this copy too". */
  note: z.string().optional(),
  /** Whether the review ticks it to begin with. */
  recommended: z.boolean(),
  /** The copy in the diagram (update, remove). */
  copyId: z.string().optional(),
  /** Update of a copy compared part by part: what it takes over. */
  patch: z
    .object({
      set: z.record(z.string(), z.unknown()),
      attributes: z.array(
        z.object({ id: z.string().optional(), name: z.string(), value: z.record(z.string(), z.unknown()).nullable() }),
      ),
    })
    .optional(),
  /** Update of a copy compared as a whole: its new data. */
  data: z.unknown().optional(),
  edgeType: z.string().optional(),
  node: z
    .object({
      id: z.string(),
      type: z.string(),
      position: z.object({ x: z.number(), y: z.number() }),
      parentId: z.string().nullable().optional(),
      data: z.unknown(),
    })
    .optional(),
  edge: z
    .object({
      id: z.string(),
      source: z.string(),
      target: z.string(),
      edgeType: z.string().optional(),
      sourceHandle: z.string().nullable().optional(),
      targetHandle: z.string().nullable().optional(),
      data: z.unknown(),
    })
    .optional(),
});
export type PatternChange = z.infer<typeof patternChangeSchema>;

export const patternInsertionReviewSchema = z.object({
  insertionId: z.string(),
  patternId: z.number(),
  /** What `{name}` was filled with, to tell several copies of one pattern apart. */
  name: z.string().optional(),
  changes: z.array(patternChangeSchema),
  /**
   * The origin every copy of this insertion gets once the review is applied,
   * whichever changes were ticked: the pattern as it is now becomes the base,
   * so declined changes are not offered again.
   */
  sync: z.object({
    members: z.array(z.string()),
    fingerprints: z.record(z.string(), z.string()),
    parts: z.record(z.string(), z.record(z.string(), z.string())).default({}),
  }),
});
export type PatternInsertionReview = z.infer<typeof patternInsertionReviewSchema>;

/** A copy's data with its ticked changes taken over. */
export function withUpdates(data: unknown, changes: Array<Pick<PatternChange, "patch" | "data">>): Data {
  return changes.reduce<Data>((current, change) => (change.patch ? withPatch(current, change.patch) : asData(change.data)), asData(data));
}

/**
 * The changes to offer for a copy that remembers its parts: one, ticked, for
 * everything only the pattern changed, and one per part changed on both sides.
 */
function partUpdates(parts: ReturnType<typeof changedParts>): Array<Pick<PatternChange, "patch" | "recommended" | "note">> {
  const clean = parts.filter((part) => part.clean);
  return [
    ...(clean.length > 0
      ? [
          {
            patch: joinPatches(clean.map((part) => part.patch)),
            recommended: true,
            note: `Changed in the pattern: ${clean.map((part) => part.text).join(", ")}`,
          },
        ]
      : []),
    ...parts
      .filter((part) => !part.clean)
      .map((part) => ({
        patch: part.patch,
        recommended: false,
        note: `Changed in the pattern and in this copy: ${part.text}; ticking it replaces your change`,
      })),
  ];
}

const labelOf = (data: unknown, fallback: string) => text(asData(data).label).trim() || fallback;

/**
 * What would change in a diagram's copies of one pattern. `copies` are the
 * diagram's elements and relationships copied from the pattern; `diagramNodes`
 * are all elements of the diagram (to place new ones next to bound slots).
 */
export function planPatternUpdate(
  pattern: { id: number; nodes: PlanNode[]; edges: PlanEdge[] },
  diagram: { nodes: PlanNode[]; edges: PlanEdge[]; insertionIds?: string[] },
  newId: (kind: "node" | "edge") => string,
): PatternInsertionReview[] {
  const patternNodes = new Map(pattern.nodes.map((node) => [node.id, node]));
  const patternEdges = new Map(pattern.edges.map((edge) => [edge.id, edge]));
  const diagramNodes = new Map(diagram.nodes.map((node) => [node.id, node]));

  type Insertion = { nodes: PlanNode[]; edges: PlanEdge[]; origin: PatternOrigin };
  const insertions = new Map<string, Insertion>();
  const add = (item: PlanNode | PlanEdge, list: "nodes" | "edges") => {
    const origin = originOf(item.data);
    if (!origin || origin.patternId !== pattern.id) return;
    // Only the inserts asked about; other copies sent along (shared elements) only help place.
    if (diagram.insertionIds && !diagram.insertionIds.includes(origin.insertionId)) return;
    const entry = insertions.get(origin.insertionId) ?? { nodes: [], edges: [], origin };
    if (list === "nodes") entry.nodes.push(item as PlanNode);
    else entry.edges.push(item as PlanEdge);
    // Later copies may know more (members, bound) than older ones.
    if (!entry.origin.members && origin.members) entry.origin = origin;
    insertions.set(origin.insertionId, entry);
  };
  diagram.nodes.forEach((node) => add(node, "nodes"));
  diagram.edges.forEach((edge) => add(edge, "edges"));

  // Shared elements are linked from every insert, whichever insert copied them.
  const sharedCopies = new Map<string, string>();
  for (const node of diagram.nodes) {
    const origin = originOf(node.data);
    if (origin?.shared && origin.patternId === pattern.id) sharedCopies.set(origin.elementId, node.id);
  }

  const reviews: PatternInsertionReview[] = [];
  for (const [insertionId, insertion] of insertions) {
    const { shared: _shared, ...insertionBase } = insertion.origin;
    const name = insertion.origin.name;
    const bound = insertion.origin.bound ?? {};
    const members = insertion.origin.members ? new Set(insertion.origin.members) : null;
    const changes: PatternChange[] = [];
    const fingerprints: Record<string, string> = {};
    const parts: Record<string, PartFingerprints> = {};
    let counter = 0;
    const changeId = () => `${insertionId}:${counter++}`;

    // Pattern element id -> element in the diagram (copy or bound element).
    const placed = new Map<string, string>();
    for (const [slotId, nodeId] of Object.entries(bound)) {
      if (diagramNodes.has(nodeId)) placed.set(slotId, nodeId);
    }
    const copyOf = new Map<string, PlanNode>();
    for (const copy of insertion.nodes) {
      const origin = originOf(copy.data)!;
      copyOf.set(origin.elementId, copy);
      placed.set(origin.elementId, copy.id);
    }

    // Elements: updated or removed.
    for (const copy of insertion.nodes) {
      const origin = originOf(copy.data)!;
      const source = patternNodes.get(origin.elementId);
      const label = labelOf(copy.data, "Element");
      if (!source) {
        const edited = editedCopy(origin, elementBase(copy.type, copy.data));
        changes.push({
          id: changeId(),
          action: "remove",
          target: "element",
          label,
          copyId: copy.id,
          recommended: !edited,
          note: edited ? "Removed from the pattern, but you changed this copy" : "Removed from the pattern",
        });
        continue;
      }
      const wanted = asCopied(source.data, name);
      const { fingerprint: theirs, parts: theirParts } = elementBase(source.type, wanted);
      fingerprints[copy.id] = theirs;
      parts[copy.id] = theirParts;
      if (origin.parts) {
        for (const update of partUpdates(changedParts(ELEMENT_PARTS, origin.parts, copy.data, wanted))) {
          changes.push({
            id: changeId(),
            action: "update",
            target: "element",
            label: labelOf(withUpdates(copy.data, [update]), label),
            copyId: copy.id,
            ...update,
          });
        }
        continue;
      }
      const mine = elementFingerprint(copy.type, copy.data);
      if (theirs === mine) continue;
      if (origin.fingerprint === theirs) continue; // Only the copy changed.
      const conflict = origin.fingerprint !== mine;
      changes.push({
        id: changeId(),
        action: "update",
        target: "element",
        label: labelOf(wanted, label),
        copyId: copy.id,
        data: withContent(copy.data, wanted, ELEMENT_CONTENT_KEYS, ["type"]),
        recommended: !conflict,
        note: conflict
          ? origin.fingerprint
            ? "Changed in the pattern and in this copy; ticking it replaces your changes"
            : "Differs from the pattern; ticking it replaces this copy's content"
          : `Changed in the pattern${label !== labelOf(wanted, label) ? ` (was "${label}")` : ""}`,
      });
    }

    // Elements: new in the pattern, or removed from this copy by the modeller.
    const reference = pattern.nodes.find((node) => !node.parentId && placed.has(node.id) && diagramNodes.has(placed.get(node.id)!));
    const pending: PlanNode[] = [];
    for (const source of pattern.nodes) {
      if (!placed.has(source.id) && sharedCopies.has(source.id)) placed.set(source.id, sharedCopies.get(source.id)!);
      if (placed.has(source.id)) continue;
      if (bound[source.id] !== undefined) continue; // Its bound element was deleted.
      pending.push(source);
    }
    // Parents first, so a nested element finds its parent's new id.
    pending.sort((a, b) => depth(a, patternNodes) - depth(b, patternNodes));
    for (const source of pending) {
      const known = members?.has(source.id) ?? false;
      const id = newId("node");
      const parent = source.parentId ? placed.get(source.parentId) : undefined;
      let position = source.position;
      if (!parent && reference) {
        const anchor = diagramNodes.get(placed.get(reference.id)!)!;
        position = {
          x: Math.round(anchor.position.x + source.position.x - reference.position.x),
          y: Math.round(anchor.position.y + source.position.y - reference.position.y),
        };
      }
      const data = asCopied(source.data, name);
      const base = elementBase(source.type, data);
      changes.push({
        id: changeId(),
        action: "add",
        target: "element",
        label: labelOf(data, "Element"),
        recommended: !known,
        note: known ? "You removed it from this copy" : "New in the pattern",
        node: {
          id,
          type: source.type,
          position,
          parentId: parent ?? null,
          data: {
            ...data,
            pattern: {
              ...insertionBase,
              elementId: source.id,
              ...base,
              ...(asData(source.data).shared === true ? { shared: true } : {}),
            } satisfies PatternOrigin,
          },
        },
      });
      fingerprints[id] = base.fingerprint;
      parts[id] = base.parts;
      placed.set(source.id, id);
    }

    // Relationships.
    const edgeCopyOf = new Map<string, PlanEdge>();
    for (const copy of insertion.edges) {
      const origin = originOf(copy.data)!;
      edgeCopyOf.set(origin.elementId, copy);
      const source = patternEdges.get(origin.elementId);
      const label = relationshipLabel(copy, diagramNodes);
      if (!source) {
        const edited = editedCopy(origin, relationshipBase(copy.edgeType, copy.data));
        changes.push({
          id: changeId(),
          action: "remove",
          target: "relationship",
          label,
          copyId: copy.id,
          recommended: !edited,
          note: edited ? "Removed from the pattern, but you changed this copy" : "Removed from the pattern",
        });
        continue;
      }
      const { fingerprint: theirs, parts: theirParts } = relationshipBase(source.edgeType, source.data);
      fingerprints[copy.id] = theirs;
      parts[copy.id] = theirParts;
      if (origin.parts) {
        const [own, wanted] = [relationshipContent(copy.edgeType, copy.data), relationshipContent(source.edgeType, source.data)];
        for (const update of partUpdates(changedParts(RELATIONSHIP_PARTS, origin.parts, own, wanted))) {
          const edgeType = text(update.patch?.set.edgeType);
          changes.push({
            id: changeId(),
            action: "update",
            target: "relationship",
            label,
            copyId: copy.id,
            ...(edgeType ? { edgeType } : {}),
            ...update,
          });
        }
        continue;
      }
      const mine = relationshipFingerprint(copy.edgeType, copy.data);
      if (theirs === mine || origin.fingerprint === theirs) continue;
      const conflict = origin.fingerprint !== mine;
      changes.push({
        id: changeId(),
        action: "update",
        target: "relationship",
        label,
        copyId: copy.id,
        edgeType: source.edgeType ?? undefined,
        data: withContent(copy.data, source.data, RELATIONSHIP_CONTENT_KEYS, ["edgeType"]),
        recommended: !conflict,
        note: conflict
          ? origin.fingerprint
            ? "Changed in the pattern and in this copy; ticking it replaces your changes"
            : "Differs from the pattern; ticking it replaces this copy's content"
          : "Changed in the pattern",
      });
    }
    for (const source of pattern.edges) {
      if (edgeCopyOf.has(source.id) || bound[source.id] !== undefined) continue;
      const from = placed.get(source.source);
      const to = placed.get(source.target);
      if (!from || !to) continue; // An end is gone (a bound element was deleted).
      const known = members?.has(source.id) ?? false;
      const id = newId("edge");
      const base = relationshipBase(source.edgeType, source.data);
      changes.push({
        id: changeId(),
        action: "add",
        target: "relationship",
        label: relationshipLabel({ ...source, source: from, target: to }, diagramNodes, changes),
        recommended: !known,
        note: known ? "You removed it from this copy" : "New in the pattern",
        edge: {
          id,
          source: from,
          target: to,
          edgeType: source.edgeType ?? undefined,
          sourceHandle: source.sourceHandle ?? null,
          targetHandle: source.targetHandle ?? null,
          data: {
            ...asData(source.data),
            pattern: { ...insertionBase, elementId: source.id, ...base } satisfies PatternOrigin,
          },
        },
      });
      fingerprints[id] = base.fingerprint;
      parts[id] = base.parts;
    }

    reviews.push({
      insertionId,
      patternId: pattern.id,
      ...(name ? { name } : {}),
      changes,
      sync: {
        members: [...pattern.nodes.map((node) => node.id), ...pattern.edges.map((edge) => edge.id)],
        fingerprints,
        parts,
      },
    });
  }
  return reviews;
}

/** Whether the modeller changed a copy since it was inserted or last updated. */
const editedCopy = (origin: PatternOrigin, now: { fingerprint: string; parts: PartFingerprints }) =>
  origin.parts ? !sameParts(origin.parts, now.parts) : origin.fingerprint !== now.fingerprint;

function depth(node: PlanNode, all: Map<string, PlanNode>): number {
  let level = 0;
  let current = node;
  while (current.parentId && all.has(current.parentId) && level < 50) {
    current = all.get(current.parentId)!;
    level++;
  }
  return level;
}

function relationshipLabel(edge: PlanEdge, nodes: Map<string, PlanNode>, added: PatternChange[] = []): string {
  const nameOf = (id: string) =>
    labelOf(nodes.get(id)?.data ?? added.find((change) => change.node?.id === id)?.node?.data, "?");
  const kind = text(asData(edge.data).label) || edge.edgeType || "relationship";
  return `${nameOf(edge.source)} → ${nameOf(edge.target)} (${kind})`;
}

/**
 * What saving a selection as a pattern answers: the origin each selected
 * element and relationship has as the pattern's first copy, by its id.
 */
export const firstCopyOriginsSchema = z.object({
  nodes: z.record(z.string(), patternOriginSchema),
  edges: z.record(z.string(), patternOriginSchema),
});
export type FirstCopyOrigins = { nodes: Record<string, PatternOrigin>; edges: Record<string, PatternOrigin> };

/**
 * Makes the elements and relationships a pattern was saved from its first
 * copy, as if they had been inserted (F1, #536). An item has one origin:
 * those `follows` holds for keep theirs, and stand in for their part of the
 * new pattern like elements bound to slots do.
 */
export function asFirstCopy<N extends { id: string; data?: unknown }, E extends { id: string; data?: unknown }>(
  graph: { nodes: N[]; edges: E[] },
  origins: FirstCopyOrigins,
  follows: (data: unknown) => boolean,
): { nodes: N[]; edges: E[] } {
  const bound: Record<string, string> = {};
  const standIn = (item: { id: string; data?: unknown }, origin: PatternOrigin | undefined) => {
    if (origin && follows(item.data)) bound[origin.elementId] = item.id;
  };
  graph.nodes.forEach((node) => standIn(node, origins.nodes[node.id]));
  graph.edges.forEach((edge) => standIn(edge, origins.edges[edge.id]));

  const link = <T extends { id: string; data?: unknown }>(item: T, origin: PatternOrigin | undefined): T => {
    if (!origin || follows(item.data)) return item;
    return { ...item, data: { ...asData(item.data), pattern: { ...origin, ...(Object.keys(bound).length > 0 ? { bound } : {}) } } };
  };
  return {
    nodes: graph.nodes.map((node) => link(node, origins.nodes[node.id])),
    edges: graph.edges.map((edge) => link(edge, origins.edges[edge.id])),
  };
}

/** The copy's origin after a review was applied: the pattern as it is now is the new base. */
export function syncedOrigin(data: unknown, review: Pick<PatternInsertionReview, "sync">, id: string): Data | null {
  const origin = originOf(data);
  if (!origin) return null;
  const fingerprint = review.sync.fingerprints[id] ?? origin.fingerprint;
  const parts = review.sync.parts[id] ?? origin.parts;
  return {
    ...asData(data),
    pattern: { ...origin, members: review.sync.members, ...(fingerprint ? { fingerprint } : {}), ...(parts ? { parts } : {}) },
  };
}
