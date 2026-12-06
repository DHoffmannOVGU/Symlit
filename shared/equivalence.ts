import { z } from "zod";

/*
 * The "Same as" relationship (edge type `equivalence`): two metamodel
 * concepts, usually from metamodels that grew up independently, mean the
 * same thing. It has no direction. Its `data.correspondences` say which of
 * their attributes correspond, and whether they are the same or only
 * similar (e.g. a different unit or a narrower meaning, said in the note).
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

type NamedAttribute = { id: string; name: string };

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
});
export type EquivalentConcept = z.infer<typeof equivalentConceptSchema>;
