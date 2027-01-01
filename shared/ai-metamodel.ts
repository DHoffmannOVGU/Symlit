import { z } from "zod";
import { magicRelationTypeEnum, type MagicNodeType } from "./metamodel-setup";

export const aiMetamodelNodeKindEnum = [
  "object", "behavior", "concern", "performer", "requirement", "event", "capability", "measure", "interface",
] as const;
export type AiMetamodelNodeKind = (typeof aiMetamodelNodeKindEnum)[number];

/** The built-in metamodel kind (canvas node type) each AI element kind stands for. */
export const aiMetamodelNodeTypes: Record<AiMetamodelNodeKind, MagicNodeType> = {
  object: "partdef",
  behavior: "actiondef",
  concern: "concerndef",
  performer: "agentdef",
  requirement: "requirementdef",
  event: "eventdef",
  capability: "capabilitydef",
  measure: "measuredef",
  interface: "interfacedef",
};

const aiKindsByNodeType = new Map(
  Object.entries(aiMetamodelNodeTypes).map(([kind, nodeType]) => [nodeType as string, kind as AiMetamodelNodeKind]),
);

/** The AI element kind of a canvas node type, if it is one of the built-in metamodel kinds. */
export const aiKindForNodeType = (nodeType: string | null | undefined): AiMetamodelNodeKind | undefined =>
  aiKindsByNodeType.get(nodeType ?? "");

/**
 * How much of the current metamodel one request may carry. The client cuts its
 * description of the canvas to these limits (see describeMetamodelForAi), so a
 * large metamodel is still accepted.
 */
export const aiCurrentMetamodelLimits = {
  nodes: 100,
  edges: 200,
  attributesPerNode: 20,
  id: 120,
  name: 100,
  kind: 60,
  description: 500,
  attributeName: 80,
  attributeType: 30,
  unit: 30,
  relation: 40,
  label: 100,
} as const;

/** How many elements and relationships one proposal may hold; Gemini is told so. */
export const aiProposalLimits = { nodes: 30, edges: 60 } as const;

export const aiMetamodelAttributeSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(300).default(""),
  type: z.enum(["string", "number", "boolean", "date", "list", "multiselect"]),
  unit: z.string().trim().max(30).default(""),
  options: z.array(z.string().trim().min(1).max(80)).max(30).default([]),
});

export const aiMetamodelNodeSchema = z.object({
  id: z.string().trim().regex(/^[a-z][a-z0-9_-]{0,63}$/i),
  kind: z.enum(aiMetamodelNodeKindEnum),
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).default(""),
  attributes: z.array(aiMetamodelAttributeSchema).max(20).default([]),
});

export const aiMetamodelEdgeSchema = z.object({
  source: z.string().trim().min(1).max(100),
  target: z.string().trim().min(1).max(100),
  relation: z.enum(magicRelationTypeEnum),
  label: z.string().trim().max(100).default(""),
  description: z.string().trim().max(300).default(""),
});

export const aiMetamodelProposalSchema = z.object({
  summary: z.string().trim().min(1).max(1000),
  nodes: z.array(aiMetamodelNodeSchema).max(aiProposalLimits.nodes),
  edges: z.array(aiMetamodelEdgeSchema).max(aiProposalLimits.edges).default([]),
  warnings: z.array(z.string().trim().min(1).max(300)).max(30).default([]),
}).superRefine((proposal, context) => {
  const ids = new Set<string>();
  proposal.nodes.forEach((node, index) => {
    if (ids.has(node.id)) context.addIssue({ code: z.ZodIssueCode.custom, message: `Duplicate proposed node id: ${node.id}`, path: ["nodes", index, "id"] });
    ids.add(node.id);
  });
});

const limits = aiCurrentMetamodelLimits;
export const aiCurrentMetamodelSchema = z.object({
  nodes: z.array(z.object({
    id: z.string().max(limits.id),
    name: z.string().max(limits.name),
    kind: z.string().max(limits.kind),
    description: z.string().max(limits.description).default(""),
    attributes: z.array(z.object({
      name: z.string().max(limits.attributeName),
      type: z.string().max(limits.attributeType),
      unit: z.string().max(limits.unit).default(""),
    })).max(limits.attributesPerNode).default([]),
  })).max(limits.nodes),
  edges: z.array(z.object({
    source: z.string().max(limits.id),
    target: z.string().max(limits.id),
    relation: z.string().max(limits.relation),
    label: z.string().max(limits.label).default(""),
  })).max(limits.edges),
});

export type AiCurrentMetamodel = z.infer<typeof aiCurrentMetamodelSchema>;

export const aiMetamodelRequestSchema = z.object({
  prompt: z.string().trim().min(3).max(4000),
  messages: z.array(z.object({
    role: z.enum(["user", "assistant"]),
    content: z.string().trim().min(1).max(2000),
  })).max(12).default([]),
  currentModel: aiCurrentMetamodelSchema,
  allowedNodeKinds: z
    .array(z.enum(aiMetamodelNodeKindEnum))
    .min(1)
    .max(aiMetamodelNodeKindEnum.length)
    .default([...aiMetamodelNodeKindEnum]),
  /** Empty when the metamodel offers no kind of relationship; Gemini then proposes elements only. */
  allowedRelationTypes: z
    .array(z.enum(magicRelationTypeEnum))
    .max(magicRelationTypeEnum.length)
    .default([...magicRelationTypeEnum]),
});

export type AiMetamodelProposal = z.infer<typeof aiMetamodelProposalSchema>;
export type AiMetamodelRequest = z.infer<typeof aiMetamodelRequestSchema>;
