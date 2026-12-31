import { z } from "zod";
import { plainTypeId } from "./metamodel-inheritance";

/*
 * The "Same as" relationship (edge type `equivalence`): two metamodel
 * concepts, usually from metamodels that grew up independently, mean the
 * same thing. It has no direction. Its `data.correspondences` say which of
 * their attributes correspond, and whether they are the same or only
 * similar (e.g. a different unit or a narrower meaning, said in the note);
 * `data.relationCorrespondences` say the same of their relationships
 * (metamodel relationships by edge id, also those inherited from a supertype).
 * Browser-safe: no database imports.
 */

export const EQUIVALENCE_EDGE_TYPE = "equivalence" as const;

export const correspondenceMatchEnum = ["same", "similar"] as const;
export type CorrespondenceMatch = (typeof correspondenceMatchEnum)[number];

export const attributeCorrespondenceSchema = z.object({
  /** Attribute id on the relationship's source concept. */
  sourceAttributeId: z.string().min(1),
  /** Attribute id on the relationship's target concept. */
  targetAttributeId: z.string().min(1),
  match: z.enum(correspondenceMatchEnum),
  note: z.string().max(500).optional(),
});
export type AttributeCorrespondence = z.infer<typeof attributeCorrespondenceSchema>;

export const correspondencesSchema = z.array(attributeCorrespondenceSchema).max(500);

export const relationCorrespondenceSchema = z.object({
  /** Id of a relationship of the Same as relationship's source concept. */
  sourceRelationId: z.string().min(1),
  /** Id of a relationship of its target concept. */
  targetRelationId: z.string().min(1),
  match: z.enum(correspondenceMatchEnum),
  note: z.string().max(500).optional(),
});
export type RelationCorrespondence = z.infer<typeof relationCorrespondenceSchema>;

export const relationCorrespondencesSchema = z.array(relationCorrespondenceSchema).max(500);

export const isEquivalenceEdgeType = (value: unknown) => value === EQUIVALENCE_EDGE_TYPE;

/** The correspondences stored on a relationship; anything malformed is skipped. */
export function readCorrespondences(data: unknown): AttributeCorrespondence[] {
  if (!data || typeof data !== "object") return [];
  const raw = (data as { correspondences?: unknown }).correspondences;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    const parsed = attributeCorrespondenceSchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

/** The relationship pairs stored on a relationship; anything malformed is skipped. */
export function readRelationCorrespondences(data: unknown): RelationCorrespondence[] {
  if (!data || typeof data !== "object") return [];
  const raw = (data as { relationCorrespondences?: unknown }).relationCorrespondences;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    const parsed = relationCorrespondenceSchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

type NamedAttribute = { id: string; name: string };

export type ConceptSide = {
  label: string;
  attributes: Array<{ id: string; name: string }>;
};

/**
 * A concept as Same as shows it: its label (or `fallbackLabel`) and the
 * attributes a correspondence can name (an id and a non-blank name).
 */
export function conceptSideOf(node: { data?: unknown } | undefined, fallbackLabel: string): ConceptSide {
  const data = (node?.data ?? {}) as { label?: unknown; attributes?: unknown };
  const attributes = Array.isArray(data.attributes)
    ? data.attributes.flatMap((attribute) => {
        const { id, name } = (attribute ?? {}) as { id?: unknown; name?: unknown };
        return typeof id === "string" && typeof name === "string" && name.trim() ? [{ id, name: name.trim() }] : [];
      })
    : [];
  return { label: typeof data.label === "string" && data.label.trim() ? data.label : fallbackLabel, attributes };
}

const normalizedName = (name: string) => name.trim().toLocaleLowerCase();

/**
 * Pairs attributes of the two concepts that have the same name (ignoring
 * case and surrounding spaces) and are not paired yet, as "same".
 */
export function matchAttributesByName(
  sourceAttributes: NamedAttribute[],
  targetAttributes: NamedAttribute[],
  existing: AttributeCorrespondence[] = [],
): AttributeCorrespondence[] {
  const usedSource = new Set(existing.map((item) => item.sourceAttributeId));
  const usedTarget = new Set(existing.map((item) => item.targetAttributeId));
  const added: AttributeCorrespondence[] = [];
  for (const source of sourceAttributes) {
    if (usedSource.has(source.id) || !source.name.trim()) continue;
    const target = targetAttributes.find(
      (candidate) => !usedTarget.has(candidate.id) && normalizedName(candidate.name) === normalizedName(source.name),
    );
    if (!target) continue;
    usedSource.add(source.id);
    usedTarget.add(target.id);
    added.push({ sourceAttributeId: source.id, targetAttributeId: target.id, match: "same" });
  }
  return [...existing, ...added];
}

/** A correspondence seen from one of the two concepts. */
export type OrientedCorrespondence = {
  ownAttributeId: string;
  otherAttributeId: string;
  match: CorrespondenceMatch;
  note?: string;
};

/**
 * The correspondences of a Same as relationship as seen from `nodeId`, which
 * may be either end: own attribute first, the counterpart's second.
 */
export function correspondencesFrom(
  edge: { source: string; target: string; data?: unknown },
  nodeId: string,
): OrientedCorrespondence[] {
  const fromSource = edge.source === nodeId;
  return readCorrespondences(edge.data).map((item) => ({
    ownAttributeId: fromSource ? item.sourceAttributeId : item.targetAttributeId,
    otherAttributeId: fromSource ? item.targetAttributeId : item.sourceAttributeId,
    match: item.match,
    ...(item.note ? { note: item.note } : {}),
  }));
}

/** A relationship pair seen from one of the two concepts. */
export type OrientedRelationCorrespondence = {
  ownRelationId: string;
  otherRelationId: string;
  match: CorrespondenceMatch;
  note?: string;
};

/** The relationship pairs of a Same as relationship as seen from `nodeId`: own relationship first. */
export function relationCorrespondencesFrom(
  edge: { source: string; target: string; data?: unknown },
  nodeId: string,
): OrientedRelationCorrespondence[] {
  const fromSource = edge.source === nodeId;
  return readRelationCorrespondences(edge.data).map((item) => ({
    ownRelationId: fromSource ? item.sourceRelationId : item.targetRelationId,
    otherRelationId: fromSource ? item.targetRelationId : item.sourceRelationId,
    match: item.match,
    ...(item.note ? { note: item.note } : {}),
  }));
}

/** The relationship pairs of a relationship whose two ends were swapped. */
export const swapRelationCorrespondences = (items: RelationCorrespondence[]): RelationCorrespondence[] =>
  items.map((item) => ({ ...item, sourceRelationId: item.targetRelationId, targetRelationId: item.sourceRelationId }));

/**
 * A metamodel relationship of a concept, as Same as pairs them: one the
 * concept (or a supertype of it, `inheritedFrom`) starts or ends.
 */
export const conceptRelationshipSchema = z.object({
  /** The metamodel relationship's edge id. */
  id: z.string(),
  name: z.string(),
  kind: z.string(),
  direction: z.enum(["outgoing", "incoming"]),
  /** The element at the other end. */
  otherId: z.string(),
  otherLabel: z.string(),
  /** Label of the supertype that defines it, when it is not the concept itself. */
  inheritedFrom: z.string().optional(),
  /** The diagram that holds it, when known. */
  viewId: z.number().optional(),
});
export type ConceptRelationship = z.infer<typeof conceptRelationshipSchema>;

type ConceptNode = { id: string; data?: unknown };
type ConceptEdge = { id: string; source: string; target: string; type?: string | null; edgeType?: string | null; data?: unknown; viewId?: number };

const dataOf = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const kindOfEdge = (edge: ConceptEdge) => {
  const kind = edge.edgeType ?? edge.type ?? dataOf(edge.data).edgeType;
  return typeof kind === "string" && kind ? kind : "association";
};

/**
 * The relationships a concept has among `edges`: those it starts or ends, and
 * those of its supertypes (Generalization, or a type it specializes by
 * `typeId`). Generalization and Same as themselves are not listed.
 */
export function conceptRelationshipsOf(nodeId: string, nodes: ConceptNode[], edges: ConceptEdge[]): ConceptRelationship[] {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const labelOf = (id: string) => {
    const label = dataOf(nodeById.get(id)?.data).label;
    return typeof label === "string" && label.trim() ? label.trim() : id;
  };
  const ancestors = new Set<string>();
  const stack = [nodeId];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (ancestors.has(current)) continue;
    ancestors.add(current);
    const typeId = dataOf(nodeById.get(current)?.data).typeId;
    if (typeof typeId === "string" && typeId) stack.push(plainTypeId(typeId));
    for (const edge of edges) {
      if (kindOfEdge(edge) === "generalization" && edge.source === current) stack.push(edge.target);
    }
  }
  const result: ConceptRelationship[] = [];
  const seen = new Set<string>();
  for (const edge of edges) {
    const kind = kindOfEdge(edge);
    if (kind === "generalization" || kind === EQUIVALENCE_EDGE_TYPE) continue;
    const name = dataOf(edge.data).label;
    const add = (direction: "outgoing" | "incoming", ownId: string, otherId: string) => {
      const key = `${edge.id}:${direction}`;
      if (seen.has(key)) return;
      seen.add(key);
      result.push({
        id: edge.id,
        name: typeof name === "string" ? name.trim() : "",
        kind,
        direction,
        otherId,
        otherLabel: labelOf(otherId),
        ...(ownId !== nodeId ? { inheritedFrom: labelOf(ownId) } : {}),
        ...(edge.viewId !== undefined ? { viewId: edge.viewId } : {}),
      });
    };
    // A relationship of a concept to itself is listed once, as outgoing.
    if (ancestors.has(edge.source)) add("outgoing", edge.source, edge.target);
    else if (ancestors.has(edge.target)) add("incoming", edge.target, edge.source);
  }
  return result;
}

/** How a relationship of a concept reads in a list: `uses → Tool`, `← consists of Assembly`. */
export function describeConceptRelationship(relationship: Pick<ConceptRelationship, "name" | "kind" | "direction" | "otherLabel" | "inheritedFrom">) {
  const name = relationship.name.trim() || relationship.kind;
  const text = relationship.direction === "outgoing" ? `${name} → ${relationship.otherLabel}` : `${name} ← ${relationship.otherLabel}`;
  return relationship.inheritedFrom ? `${text} (from ${relationship.inheritedFrom})` : text;
}

/** Whether two concept ids are the same concept: the same id, or linked by Same as (transitively). */
export type SameConcept = (a: string, b: string) => boolean;

/** Groups concepts by the Same as relationships among `pairs` (it is transitive and has no direction). */
export function sameConceptFrom(pairs: Array<readonly [string, string]>): SameConcept {
  const parent = new Map<string, string>();
  const find = (id: string): string => {
    let root = id;
    while (parent.has(root) && parent.get(root) !== root) root = parent.get(root)!;
    parent.set(id, root);
    return root;
  };
  for (const [a, b] of pairs) {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent.set(rootA, rootB);
  }
  return (a, b) => a === b || find(a) === find(b);
}

/** The Same as pairs among edges. */
export const equivalencePairsOf = (edges: ConceptEdge[]): Array<[string, string]> =>
  edges.filter((edge) => kindOfEdge(edge) === EQUIVALENCE_EDGE_TYPE).map((edge) => [edge.source, edge.target]);

/**
 * What does not line up in a pair of relationships said to correspond:
 * - `ends-differ`: the elements at their other ends are not the same concept
 *   (not one element, and no Same as between them),
 * - `opposite-direction`: one leaves its concept and the other arrives at it
 *   (an inverse, e.g. "produces" and "is produced by"),
 * - `kind-differs`: e.g. a Composition and an Association.
 */
export type RelationPairIssue = "ends-differ" | "opposite-direction" | "kind-differs";

export function relationPairIssues(
  source: Pick<ConceptRelationship, "direction" | "otherId" | "kind">,
  target: Pick<ConceptRelationship, "direction" | "otherId" | "kind">,
  sameConcept: SameConcept,
): RelationPairIssue[] {
  const issues: RelationPairIssue[] = [];
  if (!sameConcept(source.otherId, target.otherId)) issues.push("ends-differ");
  if (source.direction !== target.direction) issues.push("opposite-direction");
  if (source.kind !== target.kind) issues.push("kind-differs");
  return issues;
}

export const RELATION_PAIR_ISSUE_TEXT: Record<RelationPairIssue, string> = {
  "ends-differ": "the other ends are not the same concept",
  "opposite-direction": "opposite direction",
  "kind-differs": "different kind of relationship",
};

/**
 * Suggests which relationships of two Same as concepts correspond, beyond
 * the pairs that exist. In this order, each relationship used once:
 * 1. outgoing with outgoing, 2. incoming with incoming, where the other ends
 *    are the same concept;
 * 3. outgoing with incoming where the other ends are the same concept (an
 *    inverse);
 * 4. the same name and direction although the other ends are not (yet) said
 *    to be the same, when that name occurs once on each side.
 * Where several relationships fit one (e.g. two between the same concepts),
 * the one with the same name is taken; without one it is left to the person
 * and counted in `ambiguous`. A pair is "same" only when name, direction,
 * type and ends all agree; otherwise "similar" with a note saying what differs.
 */
export function suggestRelationPairs(
  sourceRelations: ConceptRelationship[],
  targetRelations: ConceptRelationship[],
  sameConcept: SameConcept,
  existing: RelationCorrespondence[] = [],
): { pairs: RelationCorrespondence[]; ambiguous: number } {
  const usedSource = new Set(existing.map((item) => item.sourceRelationId));
  const usedTarget = new Set(existing.map((item) => item.targetRelationId));
  const added: RelationCorrespondence[] = [];
  const ambiguousIds = new Set<string>();
  const sameName = (a: ConceptRelationship, b: ConceptRelationship) =>
    a.name.trim() !== "" && normalizedName(a.name) === normalizedName(b.name);

  const pair = (source: ConceptRelationship, target: ConceptRelationship) => {
    const differs = relationPairIssues(source, target, sameConcept).map((issue) => RELATION_PAIR_ISSUE_TEXT[issue]);
    if (!sameName(source, target)) differs.unshift("different name");
    usedSource.add(source.id);
    usedTarget.add(target.id);
    ambiguousIds.delete(source.id);
    added.push({
      sourceRelationId: source.id,
      targetRelationId: target.id,
      match: differs.length === 0 ? "same" : "similar",
      ...(differs.length > 0 ? { note: differs.join(", ") } : {}),
    });
  };

  const pass = (fits: (source: ConceptRelationship, target: ConceptRelationship) => boolean) => {
    for (const source of sourceRelations) {
      if (usedSource.has(source.id)) continue;
      const candidates = targetRelations.filter((target) => !usedTarget.has(target.id) && fits(source, target));
      if (candidates.length === 0) continue;
      // As many relationships of this concept compete for the same candidates?
      const rivals = sourceRelations.filter(
        (other) => other.id !== source.id && !usedSource.has(other.id) && candidates.some((target) => fits(other, target)),
      );
      const named = candidates.filter((target) => sameName(source, target));
      if (named.length === 1) pair(source, named[0]);
      else if (candidates.length === 1 && rivals.length === 0) pair(source, candidates[0]);
      else ambiguousIds.add(source.id);
    }
  };

  const endsMatch = (source: ConceptRelationship, target: ConceptRelationship) => sameConcept(source.otherId, target.otherId);
  pass((source, target) => source.direction === "outgoing" && target.direction === "outgoing" && endsMatch(source, target));
  pass((source, target) => source.direction === "incoming" && target.direction === "incoming" && endsMatch(source, target));
  pass((source, target) => source.direction !== target.direction && endsMatch(source, target));
  const uniqueName = (relation: ConceptRelationship, among: ConceptRelationship[]) =>
    among.filter((other) => other.direction === relation.direction && sameName(other, relation)).length === 1;
  pass(
    (source, target) =>
      source.direction === target.direction &&
      sameName(source, target) &&
      uniqueName(source, sourceRelations) &&
      uniqueName(target, targetRelations),
  );

  return { pairs: [...existing, ...added], ambiguous: ambiguousIds.size };
}

/** The other end of a relationship, seen from `nodeId`. */
export const counterpartOf = (edge: { source: string; target: string }, nodeId: string) =>
  edge.source === nodeId ? edge.target : edge.source;

/** The correspondences of a relationship whose two ends were swapped. */
export const swapCorrespondences = (items: AttributeCorrespondence[]): AttributeCorrespondence[] =>
  items.map((item) => ({ ...item, sourceAttributeId: item.targetAttributeId, targetAttributeId: item.sourceAttributeId }));

/** A concept that a metamodel concept is Same as (`GET /api/nodes/:nodeId/equivalents`). */
export const equivalentConceptSchema = z.object({
  edgeId: z.string(),
  /** Where the relationship is drawn. */
  viewId: z.number(),
  viewName: z.string(),
  projectId: z.number(),
  projectName: z.string(),
  label: z.string().optional(),
  counterpart: z.object({
    id: z.string(),
    label: z.string(),
    projectId: z.number(),
    projectName: z.string(),
    attributes: z.array(z.object({ id: z.string(), name: z.string() })),
  }),
  /** Own attribute first, the counterpart's second. */
  correspondences: z.array(
    z.object({
      ownAttributeId: z.string(),
      otherAttributeId: z.string(),
      match: z.enum(correspondenceMatchEnum),
      note: z.string().optional(),
    }),
  ),
  /** Own relationship first, the counterpart's second; `GET /api/nodes/:nodeId/relationships` names them. */
  relationCorrespondences: z.array(
    z.object({
      ownRelationId: z.string(),
      otherRelationId: z.string(),
      match: z.enum(correspondenceMatchEnum),
      note: z.string().optional(),
    }),
  ),
});
export type EquivalentConcept = z.infer<typeof equivalentConceptSchema>;

/** A concept's relationships and the saved Same as pairs (`GET /api/nodes/:nodeId/relationships`). */
export const conceptRelationshipsSchema = z.object({
  relationships: z.array(conceptRelationshipSchema),
  /** Every Same as among the user's metamodels, as pairs of concept ids. */
  sameAs: z.array(z.tuple([z.string(), z.string()])),
});
export type ConceptRelationships = z.infer<typeof conceptRelationshipsSchema>;
