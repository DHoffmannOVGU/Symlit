import { z } from "zod";
import { modelRuleSchema } from "./contracts";
import { metamodelSetupSchema } from "./metamodel-setup";

/*
 * The Symlit project file: what the JSON export writes and what project
 * templates are made of (docs/decisions/project-templates.md). One file is a
 * bundle: a main project, the metamodels it references (directly or through
 * other metamodels), the projects linked to it, and their patterns.
 *
 * Ids in a file (projects, diagrams, elements) only connect things within
 * the file; importing gives everything fresh ids. Reading is lenient about
 * fields it does not need (an export carries database details such as
 * `createdAt`), strict about the ones it uses.
 */

const fileNodeSchema = z.object({
  id: z.string().trim().min(1),
  /** The project the element belongs to; defaults to the diagram's project. */
  projectId: z.number().int().optional(),
  type: z.string().min(1).optional(),
  position: z.object({ x: z.number().finite(), y: z.number().finite() }),
  data: z.record(z.string(), z.unknown()).nullable().optional(),
  parentId: z.string().min(1).nullable().optional(),
});

const fileEdgeSchema = z.object({
  id: z.string().min(1).optional(),
  source: z.string().min(1),
  target: z.string().min(1),
  edgeType: z.string().min(1).nullable().optional(),
  sourceHandle: z.string().nullable().optional(),
  targetHandle: z.string().nullable().optional(),
  data: z.unknown().optional(),
});

const fileViewSchema = z.object({
  id: z.number().int().optional(),
  name: z.string().min(1),
  description: z.string().nullable().optional(),
  modelRules: z.array(modelRuleSchema).optional(),
  nodes: z.array(fileNodeSchema).default([]),
  edges: z.array(fileEdgeSchema).default([]),
});

const fileProjectSchema = z.object({
  id: z.number().int(),
  name: z.string().min(1),
  description: z.string().nullable().optional(),
  projectType: z.enum(["metamodel", "instance"]),
  metamodelSetup: metamodelSetupSchema.nullable().optional(),
  referencedMetamodels: z.array(z.number().int()).nullable().optional(),
  /** Custom symbols (shared/symbols.ts). Read leniently: an unusable symbol is left out. */
  symbols: z.unknown().optional(),
  /** Sheets (shared/sheets.ts). Read leniently: an unusable sheet is left out. */
  sheets: z.unknown().optional(),
  /** Balance spaces (shared/balance-spaces.ts). Read leniently: an unusable one is left out. */
  balanceSpaces: z.unknown().optional(),
  /** A metamodel's lists (shared/value-lists.ts). Read leniently: an unusable one is left out. */
  valueLists: z.unknown().optional(),
  /** Projects of the file with the same value are linked: parts of one model (docs/decisions/linked-projects.md). */
  linkGroup: z.string().min(1).nullable().optional(),
});

const bundledProjectSchema = z.object({
  project: fileProjectSchema,
  views: z.array(fileViewSchema).default([]),
  patterns: z.array(fileViewSchema).optional(),
});

/** Describes a file meant as a project template. */
export const templateInfoSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  name: z.string().min(1),
  description: z.string().default(""),
  /** Offered when creating a project (the tutorial's template is not). */
  listed: z.boolean().default(true),
  /**
   * Set for an entry of the metamodel library (server/templates/library/):
   * its one referenced metamodel is what is offered, its main project an
   * example model built with it. The version goes up with every change.
   */
  library: z.object({ version: z.number().int().min(1) }).optional(),
});

export const projectFileSchema = bundledProjectSchema.extend({
  template: templateInfoSchema.optional(),
  export: z.object({ version: z.literal(1) }).passthrough(),
  referencedMetamodels: z.array(bundledProjectSchema).optional(),
  /** The projects linked to the main one, which can show each other's elements. */
  linkedProjects: z.array(bundledProjectSchema).optional(),
});

export type ProjectFile = z.infer<typeof projectFileSchema>;
export type ProjectFileInput = z.input<typeof projectFileSchema>;
export type TemplateInfo = z.infer<typeof templateInfoSchema>;

/** A project template as offered when creating a project. */
export const projectTemplateSummarySchema = templateInfoSchema.extend({
  projectType: z.enum(["metamodel", "instance"]),
  projectName: z.string(),
  projectDescription: z.string(),
  metamodelSetup: metamodelSetupSchema.nullable(),
  /** Names of the metamodels the template brings along. */
  includedMetamodels: z.array(z.string()),
});
export type ProjectTemplateSummary = z.infer<typeof projectTemplateSummarySchema>;

/** A metamodel of the library, as offered to every user to copy. */
export const libraryMetamodelSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  version: z.number().int(),
  /** The metamodel's name and description, as a copy gets them. */
  metamodelName: z.string(),
  metamodelDescription: z.string(),
  /** Its types, with their kinds, and its relationships, for a preview. */
  types: z.array(z.object({ name: z.string(), kind: z.string(), color: z.string().optional(), calculated: z.array(z.string()) })),
  relationships: z.array(z.object({ name: z.string(), source: z.string(), target: z.string() })),
  rules: z.array(z.string()),
  /** The example model that can come along with it. */
  example: z.object({ name: z.string(), description: z.string(), elements: z.number().int() }),
});
export type LibraryMetamodelSummary = z.infer<typeof libraryMetamodelSummarySchema>;

export const copyLibraryMetamodelInputSchema = z.object({
  /** The copy's name; the library metamodel's name when left out. */
  name: z.string().trim().min(1).max(200).optional(),
  /** Also create the example model, built with the copy. */
  withExample: z.boolean().default(false),
});

/**
 * A workspace backup (#84): every project of a workspace in one file, each
 * once, the metamodels they build on included. Its projects are bundled as in
 * a project file and reference each other by their ids in the file. Importing
 * it creates them all as new projects.
 */
export const workspaceBackupSchema = z.object({
  export: z.object({ version: z.literal(1), kind: z.literal("workspace") }).passthrough(),
  projects: z.array(bundledProjectSchema).min(1, "The backup holds no projects"),
});

export type WorkspaceBackup = z.infer<typeof workspaceBackupSchema>;

/** Whether a file is meant as a workspace backup rather than a project file. */
export function isWorkspaceBackup(raw: unknown): boolean {
  const kind = (raw as { export?: { kind?: unknown } } | null)?.export?.kind;
  return kind === "workspace";
}
