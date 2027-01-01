import { z } from "zod";
import { magicRelationTypeEnum, type MagicRelationType } from "./metamodel-setup";
import { correspondencesSchema, relationCorrespondencesSchema } from "./equivalence";
import { edgeRouteSchema } from "./edge-route";
import { lineNotationSchema } from "./line-notation";

/*
 * Relationship (edge) data shared by the client and server. Browser-safe: no
 * database imports.
 *
 * Writes are strict (`relationshipDataSchema`, `normalizeRelationship`);
 * reads stay lenient so a diagram with unexpected stored data still opens.
 * Migration 0005 cleaned stored relationships to match these rules.
 */

/** Every element has one handle per side; it works as start and end of a relationship. */
export const HANDLE_SIDES = ["top", "right", "bottom", "left"] as const;
export type HandleSide = (typeof HANDLE_SIDES)[number];

/** Handle ids written by older versions, which had separate source/target handles per side. */
export const LEGACY_HANDLE_IDS = ["top-source", "left-source", "right-target", "bottom-target"] as const;

/**
 * Maps a stored handle id to its side. Older diagrams used `null` for the
 * default handles (bottom for sources, top for targets) and suffixed ids.
 */
export const normalizeHandleId = (
  kind: "source" | "target",
  handleId: string | null | undefined,
): HandleSide => {
  if (!handleId) return kind === "source" ? "bottom" : "top";
  const side = handleId.replace(/-(source|target)$/, "");
  return (HANDLE_SIDES as readonly string[]).includes(side)
    ? (side as HandleSide)
    : kind === "source"
      ? "bottom"
      : "top";
};

const anchorSchema = z.object({
  side: z.enum(HANDLE_SIDES),
  offset: z.number().min(0).max(1),
});

/** An attribute of a relationship: the same shape as an element's attribute. */
const relationshipAttributeSchema = z
  .object({
    id: z.string().min(1),
    name: z.string(),
    type: z.string().optional(),
    value: z.string().optional(),
    unit: z.string().optional(),
    formula: z.string().optional(),
    options: z.array(z.string()).optional(),
  })
  .passthrough();

/**
 * What a relationship's `data` may contain. Known fields must have the right
 * type; other fields are kept so newer clients can add some without breaking
 * older servers.
 */
export const relationshipDataSchema = z
  .object({
    edgeType: z.enum(magicRelationTypeEnum).optional(),
    label: z.string().optional(),
    description: z.string().optional(),
    multiplicity: z.string().optional(),
    /** Role names of the source and target ends (UML association end names). */
    sourceRole: z.string().optional(),
    targetRole: z.string().optional(),
    variability: z.enum(["mandatory", "optional"]).optional(),
    strokeWidth: z.number().positive().max(50).optional(),
    strokeColor: z.string().optional(),
    lineStyle: z.enum(["solid", "dashed", "dotted"]).optional(),
    sourceArrow: z.enum(["none", "arrow", "arrowclosed"]).optional(),
    targetArrow: z.enum(["none", "arrow", "arrowclosed"]).optional(),
    /** In a metamodel: how it is drawn, in it and in the models that follow it. */
    notation: lineNotationSchema.optional(),
    pathType: z.enum(["default", "straight", "step", "smoothstep"]).optional(),
    animated: z.boolean().optional(),
    sourceAnchor: anchorSchema.optional(),
    targetAnchor: anchorSchema.optional(),
    /** The right-angled line Auto layout drew; followed while both ends stay where it expects them. */
    route: edgeRouteSchema.optional(),
    /** In a model: the id of the metamodel relationship it was made from. */
    relationId: z.string().min(1).optional(),
    /** Shown in another diagram too: the relationship this is a linked copy of (#130). */
    copyOf: z.string().min(1).optional(),
    /** On a Same as relationship: which attributes of the two concepts correspond. */
    correspondences: correspondencesSchema.optional(),
    /** On a Same as relationship: which relationships of the two concepts correspond. */
    relationCorrespondences: relationCorrespondencesSchema.optional(),
    /**
     * The relationship's attributes, stored as an element's are: in a
     * metamodel their definitions (and default values), in a model the values
     * of the relationship it was made from.
     */
    attributes: z.array(relationshipAttributeSchema).optional(),
  })
  .passthrough();
export type RelationshipData = z.infer<typeof relationshipDataSchema>;

/**
 * The id that names a metamodel relationship wherever it is shown: the
 * metamodel edge's own id. A model's editor knows a referenced metamodel's
 * relationships as `mm:<metamodel>:<diagram>:<edge id>`, and a project file
 * may write them as it writes types, `mm:<metamodel>:<edge id>`.
 */
export const metaRelationIdOf = (id: string) => /^mm:\d+:(?:\d+:)?(.+)$/.exec(id)?.[1] ?? id;

/** Whether a relationship is named with its metamodel: a form that is never stored as `data.relationId`. */
export const isQualifiedRelationId = (id: string) => metaRelationIdOf(id) !== id;

/** A handle as sent by clients: a side, an older id, or nothing (the default). */
export const handleInputSchema = z
  .union([z.enum(HANDLE_SIDES), z.enum(LEGACY_HANDLE_IDS)])
  .nullable()
  .optional();

type RelationshipLike = {
  edgeType?: string | null;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  data?: unknown;
};

/**
 * The canonical stored form of a relationship: a known type that matches
 * `data.edgeType`, handles named by side, and `data` always an object.
 */
export function normalizeRelationship<T extends RelationshipLike>(edge: T) {
  const data = edge.data && typeof edge.data === "object" && !Array.isArray(edge.data)
    ? (edge.data as Record<string, unknown>)
    : {};
  const candidate = edge.edgeType ?? data.edgeType;
  const edgeType: MagicRelationType = (magicRelationTypeEnum as readonly unknown[]).includes(candidate)
    ? (candidate as MagicRelationType)
    : "association";
  // The flow type (object, behaviour or information flow) went with flow mode;
  // older diagrams and files may still carry it.
  const { flowType: _retiredFlowType, ...rest } = data;
  return {
    ...edge,
    edgeType,
    sourceHandle: normalizeHandleId("source", edge.sourceHandle),
    targetHandle: normalizeHandleId("target", edge.targetHandle),
    data: { ...rest, edgeType },
  };
}

/**
 * How many of the target a relationship stands for (#49): the number in its
 * attribute named `quantity`, such as "Wind farm consists of Turbine,
 * quantity 165". One Turbine element then stands for all 165; roll-ups
 * multiply by it (`sum([quantity] * [mass] of "consists of")`) and the line
 * shows "×165". Undefined when there is no such attribute or it holds no
 * plain number.
 */
export function relationshipQuantity(data: unknown): number | undefined {
  if (!data || typeof data !== "object") return undefined;
  const attributes = (data as { attributes?: unknown }).attributes;
  if (!Array.isArray(attributes)) return undefined;
  const attribute = attributes.find(
    (candidate) =>
      candidate && typeof candidate === "object" && typeof candidate.name === "string" && candidate.name.trim().toLowerCase() === "quantity",
  ) as { value?: unknown } | undefined;
  const raw = typeof attribute?.value === "number" ? String(attribute.value) : typeof attribute?.value === "string" ? attribute.value.trim() : "";
  if (!/^\d+(\.\d+)?$/.test(raw)) return undefined;
  return Number(raw);
}

/** Whether a relationship leads from a whole to its parts: its quantity then says how many the part stands for. */
export const leadsToPart = (relationship: { kind?: string }) => relationship.kind === "composition" || relationship.kind === "aggregation";

/** The quantity as the line shows it: "×165". */
export const quantityLabel = (quantity: number) => `×${quantity.toLocaleString("en-US")}`;
