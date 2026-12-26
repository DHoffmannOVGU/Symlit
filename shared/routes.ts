import { z } from 'zod';
import { insertProjectSchema, insertViewSchema, modelRuleSchema, type ModelRule } from './contracts';
import { magicRelationTypeEnum, metamodelSetupSchema } from './metamodel-setup';
import { copyLibraryMetamodelInputSchema, libraryMetamodelSummarySchema, projectTemplateSummarySchema } from './project-file';
import { HANDLE_SIDES, handleInputSchema, relationshipDataSchema } from './relationships';
import { edgeRouteSchema } from './edge-route';
import { availableSheetSchema, sheetSchema, sheetTableSchema } from './sheets';
import { balanceSpaceSchema, projectBalanceSpacesSchema, spaceBalanceSchema } from './balance-spaces';
import { conceptRelationshipsSchema, correspondencesSchema, equivalentConceptSchema } from './equivalence';
import { companionListingSchema, PATTERN_NAME_PLACEHOLDER, patternSlotSummarySchema, type PatternSlotSummary } from './patterns';
import { patternInsertionReviewSchema } from './pattern-updates';
import type { FeatureModel } from './variability';
import type { projects, views, nodes, users } from './schema';
import { aiMetamodelProposalSchema, aiMetamodelRequestSchema } from './ai-metamodel';
import {
  timelineDomainInputSchema,
  timelineGroupSchema,
  timelineGroupUpdateSchema,
  timelineMoveStepsInputSchema,
  timelineResponseSchema,
  timelineSessionGroupInputSchema,
  timelineSessionInputSchema,
  timelineStepSchema,
} from './timeline';

const nonBlankString = z.string().refine((value) => value.trim().length > 0, {
  message: "Value must not be blank",
});

export const flowPositionSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
});

/**
 * Element payloads are open-ended (styling, attributes, flow settings, ...),
 * so only the structure the editor relies on is enforced: an object whose
 * well-known text fields are strings and whose attributes are a list.
 */
export const flowNodeDataSchema = z
  .object({
    label: z.string().optional(),
    description: z.string().optional(),
    type: z.string().optional(),
    typeId: z.string().optional(),
    attributes: z.array(z.record(z.string(), z.unknown())).optional(),
  })
  .passthrough();

export const flowNodeInputSchema = z.object({
  id: nonBlankString,
  type: z.string().min(1).optional(),
  position: flowPositionSchema,
  data: flowNodeDataSchema,
  parentId: nonBlankString.nullable().optional(),
});

/**
 * A relationship as stored and returned. Reading stays lenient so a diagram
 * with unexpected stored data still opens; writes use `flowEdgeInputSchema`.
 */
export const flowEdgeSchema = z.object({
  id: nonBlankString,
  source: nonBlankString,
  target: nonBlankString,
  edgeType: z.string().min(1).optional(),
  sourceHandle: z.string().nullable().optional(),
  targetHandle: z.string().nullable().optional(),
  data: z.any().nullable().optional(),
});

/** A relationship as saved by clients (see shared/relationships.ts). */
export const flowEdgeInputSchema = z.object({
  id: nonBlankString,
  source: nonBlankString,
  target: nonBlankString,
  edgeType: z.enum(magicRelationTypeEnum).optional(),
  sourceHandle: handleInputSchema,
  targetHandle: handleInputSchema,
  data: relationshipDataSchema.nullable().optional(),
});

const validateFlowIdentity = <
  TNode extends { id: string },
  TEdge extends { id: string; source: string; target: string },
>(
  flow: { nodes: TNode[]; edges: TEdge[] },
  context: z.RefinementCtx,
) => {
  const nodeIds = new Set<string>();
  flow.nodes.forEach((node, index) => {
    if (nodeIds.has(node.id)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["nodes", index, "id"],
        message: `Duplicate node ID: ${node.id}`,
      });
    }
    nodeIds.add(node.id);
  });

  const edgeIds = new Set<string>();
  flow.edges.forEach((edge, index) => {
    if (edgeIds.has(edge.id)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["edges", index, "id"],
        message: `Duplicate edge ID: ${edge.id}`,
      });
    }
    edgeIds.add(edge.id);

    if (!nodeIds.has(edge.source)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["edges", index, "source"],
        message: `Edge source does not reference a node: ${edge.source}`,
      });
    }
    if (!nodeIds.has(edge.target)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["edges", index, "target"],
        message: `Edge target does not reference a node: ${edge.target}`,
      });
    }
  });
};

/** A type of a metamodel, how many diagrams show it, and how many elements of one model are of it. */
const typeUsageSchema = z.object({
  nodeId: z.string(),
  diagrams: z.number(),
  projectId: z.number(),
  projectName: z.string(),
  elements: z.number(),
});
export type TypeUsage = z.infer<typeof typeUsageSchema>;

export const flowSyncInputSchema = z
  .object({
    nodes: z.array(flowNodeInputSchema),
    edges: z.array(flowEdgeInputSchema),
    /**
     * The revision (from the flow response) this save is based on. When the
     * stored diagram has moved on, the save is refused with 409. Leave it out
     * to overwrite whatever is stored.
     */
    baseRevision: z.string().optional(),
  })
  .superRefine(validateFlowIdentity);

const layoutSizeSchema = z.object({ width: z.number().positive().max(5000), height: z.number().positive().max(5000) });
const layoutAnchorSchema = z.object({ side: z.enum(HANDLE_SIDES), offset: z.number().min(0).max(1) });

/** What Magic layout takes (`POST /api/views/:viewId/layout`). Everything is optional. */
export const layoutInputSchema = z
  .object({
    /** The flow direction. Left out, the layout picks the one that gives the better picture. */
    direction: z.enum(["DOWN", "RIGHT"]).optional(),
    /** Element sizes as drawn, by element id. Left out, sizes are estimated from the names. */
    sizes: z.record(z.string(), layoutSizeSchema).optional(),
    /** Refuses with 409 when the stored diagram has moved on since this revision. */
    baseRevision: z.string().optional(),
    /**
     * Lay out this diagram instead of the stored one and save nothing: the
     * editor sends what is open (saved or not) and applies the answer itself.
     */
    preview: z
      .object({
        nodes: z
          .array(
            z.object({
              id: nonBlankString,
              type: z.string().optional(),
              position: flowPositionSchema.optional(),
              parentId: nonBlankString.nullable().optional(),
              width: z.number().positive().max(5000).optional(),
              height: z.number().positive().max(5000).optional(),
              /** Only `label` and `typeId` are read. */
              data: z.object({ label: z.string().optional(), typeId: z.string().optional() }).passthrough().optional(),
            }),
          )
          .max(20000),
        edges: z
          .array(
            z.object({
              id: nonBlankString,
              source: nonBlankString,
              target: nonBlankString,
              edgeType: z.string().optional(),
              /** Read for the kind (`edgeType`) and for what the line shows: `label`, `multiplicity` and the `quantity` attribute. */
              data: z.record(z.string(), z.unknown()).nullable().optional(),
            }),
          )
          .max(50000),
      })
      .optional(),
  })
  .strict();

/** Where Magic layout puts every element and how it draws every relationship. */
export const layoutResponseSchema = z.object({
  /** The flow direction used. */
  direction: z.enum(["DOWN", "RIGHT"]),
  /** Grids made of repeated elements: how many elements each holds. */
  grids: z.array(z.number()),
  nodes: z.array(z.object({ id: z.string(), position: flowPositionSchema })),
  edges: z.array(
    z.object({
      id: z.string(),
      sourceHandle: z.enum(HANDLE_SIDES),
      targetHandle: z.enum(HANDLE_SIDES),
      sourceAnchor: layoutAnchorSchema,
      targetAnchor: layoutAnchorSchema,
      route: edgeRouteSchema,
    }),
  ),
  /** False for a preview: nothing was stored. */
  saved: z.boolean(),
  revision: z.string().nullable().optional(),
});

const flowNodeRecordSchema = z.object({
  id: nonBlankString,
  projectId: z.number().int(),
  type: z.string().min(1),
  data: z.unknown(),
  createdAt: z.unknown(),
  position: flowPositionSchema,
  parentId: nonBlankString.nullable().optional(),
});

export const flowResponseSchema = z
  .object({
    nodes: z.array(flowNodeRecordSchema),
    edges: z.array(flowEdgeSchema),
    revision: z.string().optional(),
  })
  .superRefine(validateFlowIdentity);

/** A diagram as it was after a step of the modeling timeline. */
export const timelineFlowResponseSchema = z.object({
  /** False when the diagram did not exist at that point. */
  exists: z.boolean(),
  nodes: z.array(flowNodeRecordSchema),
  edges: z.array(flowEdgeSchema),
  /**
   * The calculated values at that point (Derived and Related Formulas), worked
   * out over every diagram of the project as it was then: element id → attribute id → value (#200).
   */
  calculated: z.record(z.string(), z.record(z.string(), z.string())).optional(),
});

const flowRecoveryNodeSchema = z.object({
  id: z.string(),
  type: z.string(),
  position: z.unknown(),
  data: z.unknown(),
  parentId: z.string().nullable().optional(),
});

const flowRecoveryEdgeSchema = z.object({
  id: z.string(),
  source: z.string(),
  target: z.string(),
  edgeType: z.string(),
  sourceHandle: z.string().nullable().optional(),
  targetHandle: z.string().nullable().optional(),
  data: z.unknown().nullable().optional(),
});

export const flowRecoveryIssueSchema = z.object({
  type: z.enum(["node", "edge"]),
  id: z.string(),
  index: z.number().int().nonnegative(),
  field: z.string(),
  message: z.string(),
});

export const flowRecoveryResponseSchema = z.object({
  nodes: z.array(flowRecoveryNodeSchema),
  edges: z.array(flowRecoveryEdgeSchema),
  issues: z.array(flowRecoveryIssueSchema),
});

export type FlowRecoveryResponse = z.infer<typeof flowRecoveryResponseSchema>;

/**
 * What clients may set when creating a project. The owner is always the
 * current user and `templateId` is set by the server only (the tutorial uses
 * it to find, and remove, its own projects).
 */
const projectCreateInputSchema = insertProjectSchema.omit({ userId: true, templateId: true });

/**
 * What clients may change on a project. Its kind (metamodel or instance) is
 * fixed at creation: models typed by a metamodel would break otherwise.
 */
const projectUpdateInputSchema = projectCreateInputSchema
  .pick({ name: true, description: true, metamodelSetup: true, symbols: true, sheets: true, balanceSpaces: true, valueLists: true })
  .partial()
  .extend({ referencedMetamodels: z.array(z.number().int().positive()).optional() });

/** Choices for the main project when creating a project from a template. */
const createFromTemplateInputSchema = z.object({
  name: z.string().trim().min(1).optional(),
  description: z.string().optional(),
  metamodelSetup: metamodelSetupSchema.nullable().optional(),
});

/** A metamodel a model's rule could be moved to. */
const modelRuleDestinationSchema = z.object({
  id: z.number(),
  name: z.string(),
  /** Why the rule cannot be moved there. */
  problem: z.string().optional(),
  /** The other models the rule would then be checked in. */
  otherModels: z.array(z.string()),
});
export type ModelRuleDestination = z.infer<typeof modelRuleDestinationSchema>;

// ============================================
// SHARED ERROR SCHEMAS
// ============================================
export const errorSchemas = {
  validation: z.object({
    message: z.string(),
    field: z.string().optional(),
  }),
  notFound: z.object({
    message: z.string(),
  }),
  internal: z.object({
    message: z.string(),
  }),
};

export type ProjectExportOptions = z.infer<typeof projectExportInputSchema>;

export const projectExportInputSchema = z.object({
  /**
   * `ecore`: a metamodel (or the metamodels a model uses) as an Ecore model;
   * `xmi`: a model as XMI, its elements instances of that Ecore model.
   */
  format: z.enum(["json", "elements-csv", "relationships-csv", "ecore", "xmi"]).default("json"),
  viewIds: z.array(z.number().int().positive()).optional(),
  includeProjectDetails: z.boolean().default(true),
  includeElements: z.boolean().default(true),
  includeRelationships: z.boolean().default(true),
  includePatterns: z.boolean().default(false),
  // On by default: a model's file is only importable together with its metamodels.
  includeReferencedMetamodels: z.boolean().default(true),
  /**
   * The projects linked to a model. Without them, the elements it shows of
   * them become its own in the file, which then is a model by itself.
   */
  includeLinkedProjects: z.boolean().default(true),
});

export type ProjectExportInput = z.infer<typeof projectExportInputSchema>;

export const appConfigSchema = z.object({
  /** "hosted": served to several people (an account per browser, or sign-in). */
  edition: z.enum(["local", "hosted"]),
  version: z.string(),
  /** Where this version's source code is offered (AGPL-3.0 section 13). */
  sourceUrl: z.string().optional(),
  features: z.object({
    ai: z.boolean(),
  }),
});

export type AppConfig = z.infer<typeof appConfigSchema>;

/** What a public share link shows before the project is copied. */
export const sharedProjectSummarySchema = z.object({
  name: z.string(),
  description: z.string().nullable(),
  projectType: z.string(),
  updatedAt: z.string().nullable(),
  /** Metamodels the project builds on; a copy brings them along. */
  metamodels: z.array(z.string()),
  diagrams: z.array(
    z.object({ id: z.number(), name: z.string(), elements: z.number(), relationships: z.number() }),
  ),
});

export type SharedProjectSummary = z.infer<typeof sharedProjectSummarySchema>;

// ============================================
// API CONTRACT
// ============================================
/** A pattern as listed for a project: its own, or one of a referenced metamodel. */
export type PatternListing = typeof views.$inferSelect & {
  projectName: string;
  ownedByProject: boolean;
  /** How many elements the pattern holds. */
  elementCount: number;
  /** The names of its elements, as shown in the pattern list. */
  elementLabels: string[];
  /** Whether an element's name or description contains `{name}`, filled in on insert. */
  asksForName: boolean;
  /** Its elements that existing elements can take the place of (shared/patterns.ts). */
  slots: PatternSlotSummary[];
  /** Its options (drawn in the pattern), or null when it has none (shared/variability.ts). */
  featureModel: FeatureModel | null;
};

/**
 * A pattern's copy as inserted. Relationships may end at bound elements,
 * which are already in the diagram and not among `nodes`.
 */
export const patternInsertResponseSchema = z.object({
  nodes: z.array(flowNodeRecordSchema),
  edges: z.array(flowEdgeSchema),
  /** Which existing element took each bound slot's place. */
  bound: z.array(z.object({ slotId: z.string(), nodeId: z.string() })),
  /** Bound elements whose empty attribute values the slots filled in: their new data. */
  filled: z.array(z.object({ id: z.string(), data: z.unknown() })),
  /** Shared elements the model already had: linked to, not copied (their data as stored). */
  reused: z.array(z.string()).default([]),
});
export { patternSlotSummarySchema };

export { PATTERN_NAME_PLACEHOLDER };

export const api = {
  ai: {
    proposeMetamodel: {
      method: 'POST' as const,
      path: '/api/projects/:projectId/views/:viewId/ai/metamodel',
      input: aiMetamodelRequestSchema,
      responses: {
        200: aiMetamodelProposalSchema,
        400: errorSchemas.validation,
        404: errorSchemas.notFound,
        429: errorSchemas.internal,
        502: errorSchemas.internal,
        503: errorSchemas.internal,
        504: errorSchemas.internal,
        422: errorSchemas.internal,
      },
    },
  },
  config: {
    get: {
      method: 'GET' as const,
      path: '/api/config',
      responses: {
        200: appConfigSchema,
      },
    },
  },
  auth: {
    me: {
      method: 'GET' as const,
      path: '/api/auth/me',
      responses: {
        200: z.object({
          user: z.custom<typeof users.$inferSelect>(),
          role: z.string(),
          authKind: z.string(),
          signOutUrl: z.string().optional(),
          capabilities: z.record(z.string(), z.boolean()),
        }),
      },
    },
  },
  projects: {
    list: {
      method: 'GET' as const,
      path: '/api/projects',
      responses: {
        200: z.array(z.custom<typeof projects.$inferSelect>()),
      },
    },
    create: {
      method: 'POST' as const,
      path: '/api/projects',
      input: projectCreateInputSchema,
      responses: {
        201: z.custom<typeof projects.$inferSelect>(),
        400: errorSchemas.validation,
      },
    },
    /** Copies a project; the copy keeps using the same metamodels. */
    duplicate: {
      method: 'POST' as const,
      path: '/api/projects/:id/duplicate',
      input: z.object({ name: z.string().trim().min(1).optional() }),
      responses: {
        201: z.object({
          project: z.custom<typeof projects.$inferSelect>(),
          firstViewId: z.number().nullable(),
        }),
        404: errorSchemas.notFound,
      },
    },
    /**
     * Moves diagrams of a model into a new project linked to it (`name`), or
     * into one that is linked already (`toProjectId`). Linked projects show
     * each other's elements read-only and calculate as one model.
     */
    moveDiagrams: {
      method: 'POST' as const,
      path: '/api/projects/:id/move-diagrams',
      input: z
        .object({
          viewIds: z.array(z.number().int().positive()).min(1, "Choose at least one diagram"),
          name: z.string().trim().min(1, "Give the new project a name").max(200).optional(),
          toProjectId: z.number().int().positive().optional(),
        })
        .refine((input) => (input.name === undefined) !== (input.toProjectId === undefined), "Give either a name for a new project or a linked project"),
      responses: {
        200: z.object({
          project: z.custom<typeof projects.$inferSelect>(),
          movedDiagrams: z.number(),
          /** Elements whose home is the other project now. */
          movedElements: z.number(),
          /** Elements the moved diagrams show that stay at home here. */
          sharedElements: z.number(),
        }),
        400: errorSchemas.validation,
        404: errorSchemas.notFound,
      },
    },
    get: {
      method: 'GET' as const,
      path: '/api/projects/:id',
      responses: {
        200: z.custom<typeof projects.$inferSelect>(),
        404: errorSchemas.notFound,
      },
    },
    update: {
      method: 'PATCH' as const,
      path: '/api/projects/:id',
      input: projectUpdateInputSchema,
      responses: {
        200: z.custom<typeof projects.$inferSelect>(),
        400: errorSchemas.validation,
        404: errorSchemas.notFound,
      },
    },
    delete: {
      method: 'DELETE' as const,
      path: '/api/projects/:id',
      responses: {
        204: z.void(),
        404: errorSchemas.notFound,
      },
    },
    /**
     * Every element of the project and the relationships of all its
     * diagrams, as saved: what Related Formulas calculate over.
     */
    validate: {
      method: 'POST' as const,
      path: '/api/projects/:id/validate',
      responses: {
        200: z.object({
          issues: z.array(z.object({
            type: z.enum(["node", "edge"]),
            id: z.string(),
            message: z.string(),
            relatedNodeIds: z.array(z.string()).optional(),
          })),
        }),
        404: errorSchemas.notFound,
      },
    },
    /** The elements of the user's models that are of this metamodel's types, as saved (#491). */
    typeUsage: {
      method: 'GET' as const,
      path: '/api/projects/:id/type-usage',
      responses: {
        200: z.array(typeUsageSchema),
        404: errorSchemas.notFound,
      },
    },
    /** How many issues Validate finds in each diagram, as saved (#486). */
    diagramIssues: {
      method: 'GET' as const,
      path: '/api/projects/:id/diagram-issues',
      responses: {
        200: z.array(z.object({ viewId: z.number(), name: z.string(), issues: z.number() })),
        404: errorSchemas.notFound,
      },
    },
    /**
     * Changes the rules of a model (#530), which apply to all its diagrams:
     * `rules` are added (stored with the diagram `viewId`) or, where the model
     * has a rule of that id, take its place; `removed` are taken out. Rules
     * that are not named stay. Answers the model's rules.
     */
    updateModelRules: {
      method: 'PATCH' as const,
      path: '/api/projects/:id/model-rules',
      input: z.object({
        viewId: z.number().int().positive().optional(),
        rules: z.array(modelRuleSchema).default([]),
        removed: z.array(z.string()).default([]),
      }),
      responses: {
        200: z.array(z.custom<ModelRule>()),
        400: errorSchemas.validation,
        404: errorSchemas.notFound,
      },
    },
    /** The metamodels of a model that a rule of it can be moved to, or why it cannot. */
    modelRuleDestinations: {
      method: 'GET' as const,
      path: '/api/projects/:id/model-rules/:ruleId/destinations',
      responses: {
        200: z.array(modelRuleDestinationSchema),
        404: errorSchemas.notFound,
      },
    },
    /** Moves a rule of a model to one of its metamodels: it then applies to every model that uses it. */
    moveModelRule: {
      method: 'POST' as const,
      path: '/api/projects/:id/model-rules/:ruleId/move',
      input: z.object({ metamodelId: z.number().int().positive() }),
      responses: {
        200: z.object({ metamodelId: z.number(), viewId: z.number() }),
        400: errorSchemas.validation,
        404: errorSchemas.notFound,
      },
    },
    graph: {
      method: 'GET' as const,
      path: '/api/projects/:id/graph',
      responses: {
        200: z.object({
          elements: z.array(
            z.object({
              id: z.string(),
              name: z.string(),
              description: z.string().optional(),
              /** The type's name, and its id: rules, formulas and multiplicities match types by id (#61). */
              type: z.string(),
              typeId: z.string().optional(),
              /** What kind of element it is on the canvas (part, port, …): Validate counts parts. */
              kind: z.string().optional(),
              attributes: z.array(z.record(z.string(), z.unknown())),
            }),
          ),
          relationships: z.array(
            z.object({
              id: z.string().optional(),
              /** Which relationship it is: linked copies in several diagrams share it. */
              key: z.string().optional(),
              source: z.string(),
              target: z.string(),
              name: z.string(),
              kind: z.string().optional(),
              /** The metamodel relationship it stands for, when it records one. */
              relationId: z.string().optional(),
              /** The relationship's own attributes. */
              attributes: z.array(z.record(z.string(), z.unknown())).optional(),
              /** On a Same as between types: which of their attributes correspond. */
              correspondences: correspondencesSchema.optional(),
              viewId: z.number().optional(),
            }),
          ),
          /** Balance spaces of linked projects: elements can lie in them. */
          linkedSpaces: z.array(balanceSpaceSchema).optional(),
        }),
        404: errorSchemas.notFound,
      },
    },
    /**
     * The sheets a project can show (shared/sheets.ts): its own and those of
     * the metamodels it builds on.
     */
    sheets: {
      method: 'GET' as const,
      path: '/api/projects/:id/sheets',
      responses: {
        200: z.array(availableSheetSchema),
        404: errorSchemas.notFound,
      },
    },
    /**
     * The project's balance spaces with what crosses their edges added up
     * (shared/balance-spaces.ts), from the project as saved.
     */
    balances: {
      method: 'GET' as const,
      path: '/api/projects/:id/balance-spaces',
      responses: {
        200: z.array(spaceBalanceSchema),
        404: errorSchemas.notFound,
      },
    },
    /** Balance spaces as they are being defined, added up from the project as saved: what their editor shows. */
    balancesPreview: {
      method: 'POST' as const,
      path: '/api/projects/:id/balance-spaces/preview',
      input: projectBalanceSpacesSchema,
      responses: {
        200: z.array(spaceBalanceSchema),
        404: errorSchemas.notFound,
      },
    },
    /** A sheet filled in from the project as saved, over all its diagrams. */
    sheetTable: {
      method: 'GET' as const,
      path: '/api/projects/:id/sheets/:sheetId',
      responses: {
        200: sheetTableSchema,
        404: errorSchemas.notFound,
      },
    },
    /** A sheet as it is being defined, filled in from the project: what its editor shows. */
    sheetPreview: {
      method: 'POST' as const,
      path: '/api/projects/:id/sheets/preview',
      input: sheetSchema,
      responses: {
        200: sheetTableSchema,
        400: errorSchemas.validation,
        404: errorSchemas.notFound,
      },
    },
    /** The same sheet as an Excel workbook (.xlsx), merged cells included. */
    sheetXlsx: {
      method: 'GET' as const,
      path: '/api/projects/:id/sheets/:sheetId/xlsx',
      responses: {
        200: z.any(),
        404: errorSchemas.notFound,
      },
    },
    export: {
      method: 'POST' as const,
      path: '/api/projects/:id/export',
      input: projectExportInputSchema,
      responses: {
        200: z.any(),
        404: errorSchemas.notFound,
      },
    },
    /**
     * Creates projects from an Ecore model (one metamodel per package) and,
     * with `xmi`, a model whose elements are instances of it.
     */
    importEcore: {
      method: 'POST' as const,
      path: '/api/projects/import-ecore',
      input: z.object({
        /** Optional with `xmi` when the workspace has the metamodel already. */
        ecore: z.string().min(1).optional(),
        xmi: z.string().min(1).optional(),
        /** The name of the model made from `xmi`. */
        name: z.string().trim().min(1).max(200).optional(),
      }).refine((input) => input.ecore !== undefined || input.xmi !== undefined, { message: "Choose an Ecore file, or an XMI file" }),
      responses: {
        201: z.object({
          project: z.custom<typeof projects.$inferSelect>(),
          firstViewId: z.number().nullable(),
          createdProjects: z.number(),
          /** What could not be carried over. */
          notes: z.array(z.string()),
        }),
        400: errorSchemas.validation,
      },
    },
    /**
     * Every project of the workspace in one file, the metamodels they build on
     * included (#84). The import below reads it back as new projects.
     */
    backup: {
      method: 'GET' as const,
      path: '/api/workspace/backup',
      responses: {
        200: z.any(),
      },
    },
    /**
     * The metamodels a project file brings along, compared with those of the
     * workspace: `existing` is one that is defined the same, so that the
     * import can use it (#58); `difference` says why the one of this name
     * cannot be used. A workspace backup answers none. Nothing is saved.
     */
    checkImport: {
      method: 'POST' as const,
      path: '/api/projects/import/check',
      input: z.unknown(),
      responses: {
        200: z.object({
          metamodels: z.array(
            z.object({
              name: z.string(),
              existing: z.object({ id: z.number(), name: z.string() }).optional(),
              difference: z.string().optional(),
            }),
          ),
        }),
        400: errorSchemas.validation,
      },
    },
    /**
     * Creates the projects of a project file (the JSON export) or a workspace backup, with fresh ids.
     * With `?useOwnMetamodels=true` those `checkImport` finds are used instead of created again.
     */
    import: {
      method: 'POST' as const,
      path: '/api/projects/import',
      input: z.unknown(),
      responses: {
        201: z.object({
          project: z.custom<typeof projects.$inferSelect>(),
          firstViewId: z.number().nullable(),
          /** How many projects were created (the project and the metamodels it brought). */
          createdProjects: z.number(),
          /** The names of the workspace's metamodels it uses instead of the file's. */
          usedMetamodels: z.array(z.string()),
        }),
        400: errorSchemas.validation,
      },
    },
    access: {
      method: 'GET' as const,
      path: '/api/projects/:id/access',
      responses: {
        200: z.object({
          role: z.string(),
          capabilities: z.record(z.string(), z.boolean()),
        }),
        404: errorSchemas.notFound,
      },
    },
  },
  /**
   * Public share links (hosted edition only). The owner turns a link on or off;
   * anyone with the link can look at the project and copy it into their own
   * workspace. Nothing can be changed through a link.
   */
  shares: {
    enable: {
      method: 'PUT' as const,
      path: '/api/projects/:id/share',
      responses: {
        200: z.object({ shareToken: z.string(), path: z.string() }),
        404: errorSchemas.notFound,
      },
    },
    disable: {
      method: 'DELETE' as const,
      path: '/api/projects/:id/share',
      responses: {
        204: z.void(),
        404: errorSchemas.notFound,
      },
    },
    get: {
      method: 'GET' as const,
      path: '/api/shares/:token',
      responses: {
        200: sharedProjectSummarySchema,
        404: errorSchemas.notFound,
      },
    },
    /** A diagram of the shared project as it is now, with its calculated values. */
    flow: {
      method: 'GET' as const,
      path: '/api/shares/:token/views/:viewId/flow',
      responses: {
        200: z.any(),
        404: errorSchemas.notFound,
      },
    },
    /** Ids the live view needs: the project, its diagrams and what it builds on. */
    project: {
      method: 'GET' as const,
      path: '/api/shares/:token/project',
      responses: {
        200: z.object({
          projectId: z.number(),
          projectType: z.string(),
          referencedMetamodels: z.array(z.object({ id: z.number(), name: z.string() })),
          views: z.array(z.object({ id: z.number(), name: z.string() })),
        }),
        404: errorSchemas.notFound,
      },
    },
    file: {
      method: 'GET' as const,
      path: '/api/shares/:token/file',
      responses: {
        200: z.any(),
        404: errorSchemas.notFound,
      },
    },
  },
  tutorial: {
    create: {
      method: 'POST' as const,
      path: '/api/tutorial',
      responses: {
        201: z.object({
          metamodel: z.custom<typeof projects.$inferSelect>(),
          instance: z.custom<typeof projects.$inferSelect>(),
          metamodelViewId: z.number(),
          instanceViewId: z.number(),
        }),
        500: errorSchemas.internal,
      },
    },
    delete: {
      method: 'DELETE' as const,
      path: '/api/tutorial',
      responses: {
        200: z.object({ deletedProjects: z.number() }),
      },
    },
    // One tutorial by its id (shared/tutorial.ts). The routes above create the
    // first tutorial and remove the projects of all tutorials.
    createOne: {
      method: 'POST' as const,
      path: '/api/tutorial/:tutorial',
      responses: {
        201: z.object({
          metamodel: z.custom<typeof projects.$inferSelect>(),
          instance: z.custom<typeof projects.$inferSelect>(),
          metamodelViewId: z.number(),
          instanceViewId: z.number(),
        }),
        404: errorSchemas.notFound,
        500: errorSchemas.internal,
      },
    },
    deleteOne: {
      method: 'DELETE' as const,
      path: '/api/tutorial/:tutorial',
      responses: {
        200: z.object({ deletedProjects: z.number() }),
        404: errorSchemas.notFound,
      },
    },
  },
  views: {
    list: {
      method: 'GET' as const,
      path: '/api/projects/:projectId/views',
      responses: {
        200: z.array(z.custom<typeof views.$inferSelect>()),
      },
    },
    create: {
      method: 'POST' as const,
      path: '/api/projects/:projectId/views',
      input: insertViewSchema.omit({ projectId: true }), // projectId from param
      responses: {
        201: z.custom<typeof views.$inferSelect>(),
        400: errorSchemas.validation,
      },
    },
    get: {
      method: 'GET' as const,
      path: '/api/views/:id',
      responses: {
        200: z.custom<typeof views.$inferSelect>(),
        404: errorSchemas.notFound,
      },
    },
    update: {
      method: 'PATCH' as const,
      path: '/api/views/:id',
      input: insertViewSchema.partial(),
      responses: {
        200: z.custom<typeof views.$inferSelect>(),
        400: errorSchemas.validation,
        404: errorSchemas.notFound,
      },
    },
    delete: {
      method: 'DELETE' as const,
      path: '/api/views/:id',
      responses: {
        204: z.void(),
        404: errorSchemas.notFound,
      },
    },
  },
  nodes: {
    get: {
      method: 'GET' as const,
      path: '/api/nodes/:nodeId',
      responses: {
        200: z.custom<typeof nodes.$inferSelect>().nullable(),
        404: errorSchemas.notFound,
      },
    },
    /** The concepts this metamodel concept is "Same as", from every metamodel of the user. */
    equivalents: {
      method: 'GET' as const,
      path: '/api/nodes/:nodeId/equivalents',
      responses: {
        200: z.array(equivalentConceptSchema),
        404: errorSchemas.notFound,
      },
    },
    /** A metamodel concept's relationships (also inherited), from every diagram of the user's metamodels. */
    relationships: {
      method: 'GET' as const,
      path: '/api/nodes/:nodeId/relationships',
      responses: {
        200: conceptRelationshipsSchema,
        404: errorSchemas.notFound,
      },
    },
  },
  projectTemplates: {
    list: {
      method: 'GET' as const,
      path: '/api/project-templates',
      responses: {
        200: z.array(projectTemplateSummarySchema),
      },
    },
    /** Creates the template's projects (a bundle: e.g. a metamodel and a model typed by it). */
    create: {
      method: 'POST' as const,
      path: '/api/project-templates/:templateId/projects',
      input: createFromTemplateInputSchema,
      responses: {
        201: z.object({
          project: z.custom<typeof projects.$inferSelect>(),
          firstViewId: z.number().nullable(),
          /** Everything created, including metamodels the template brings. */
          projects: z.array(z.custom<typeof projects.$inferSelect>()),
        }),
        400: errorSchemas.validation,
        404: errorSchemas.notFound,
      },
    },
  },
  /**
   * The metamodel library: verified metamodels every user can copy into their
   * own projects. A copy is independent: later versions never change it.
   */
  metamodelLibrary: {
    list: {
      method: 'GET' as const,
      path: '/api/metamodel-library',
      responses: {
        200: z.array(libraryMetamodelSummarySchema),
      },
    },
    copy: {
      method: 'POST' as const,
      path: '/api/metamodel-library/:libraryId/copies',
      input: copyLibraryMetamodelInputSchema,
      responses: {
        201: z.object({
          /** The copied metamodel. */
          project: z.custom<typeof projects.$inferSelect>(),
          /** The example model, when asked for. */
          example: z.custom<typeof projects.$inferSelect>().nullable(),
          /** The diagram to open: the example's first, else the metamodel's. */
          firstViewId: z.number().nullable(),
          firstViewProjectId: z.number(),
        }),
        400: errorSchemas.validation,
        404: errorSchemas.notFound,
      },
    },
  },
  patterns: {
    list: {
      method: 'GET' as const,
      path: '/api/projects/:projectId/patterns',
      responses: {
        // The project's own patterns, then those of every metamodel it
        // references (directly or through other metamodels).
        200: z.array(z.custom<PatternListing>()),
      },
    },
    create: {
      method: 'POST' as const,
      path: '/api/projects/:projectId/patterns',
      input: z.object({
        name: z.string().min(1),
        description: z.string().optional(),
        nodes: z.array(z.object({
          nodeId: z.string().min(1),
          type: z.string().min(1),
          position: z.object({ x: z.number(), y: z.number() }),
          data: flowNodeDataSchema,
          parentId: z.string().min(1).nullable().optional(),
        })).min(1, "A pattern needs at least one element"),
        edges: z.array(z.object({
          source: z.string().min(1),
          target: z.string().min(1),
          edgeType: z.enum(magicRelationTypeEnum).optional(),
          sourceHandle: handleInputSchema,
          targetHandle: handleInputSchema,
          data: relationshipDataSchema.nullable().optional(),
        })),
      }),
      responses: {
        201: z.object({ success: z.boolean() }),
        400: errorSchemas.validation,
      },
    },
    /**
     * An empty pattern, to be drawn in its own diagram. In a metamodel this
     * is how its pattern library is written: elements of its own types.
     */
    createEmpty: {
      method: 'POST' as const,
      path: '/api/projects/:projectId/patterns/empty',
      input: z.object({
        name: z.string().trim().min(1, "A pattern needs a name"),
        description: z.string().optional(),
      }),
      responses: {
        201: z.custom<typeof views.$inferSelect>(),
        400: errorSchemas.validation,
        404: errorSchemas.notFound,
      },
    },
    /** What the project's types bring along (`data.companions` on metamodel types). */
    companions: {
      method: 'GET' as const,
      path: '/api/projects/:projectId/companions',
      responses: {
        200: z.array(companionListingSchema),
        404: errorSchemas.notFound,
      },
    },
    /**
     * Adds a companion pattern for a saved element into the named concern
     * diagram (created when missing), placing the element there too. Saved at once.
     */
    addCompanion: {
      method: 'POST' as const,
      path: '/api/nodes/:nodeId/companions/:patternId',
      input: z.object({ diagram: z.string().trim().min(1, "Name the diagram the content goes into") }),
      responses: {
        201: z.object({ viewId: z.number(), viewName: z.string(), created: z.number(), linked: z.number() }),
        400: errorSchemas.validation,
        404: errorSchemas.notFound,
        409: errorSchemas.validation,
      },
    },
  },
  /**
   * The modeling timeline of a project (shared/timeline.ts). `:step` is a
   * step's id, or `0` for the state before the first step.
   */
  timeline: {
    get: {
      method: 'GET' as const,
      path: '/api/projects/:projectId/timeline',
      responses: {
        200: timelineResponseSchema,
        404: errorSchemas.notFound,
      },
    },
    /** A diagram as it was after the step. */
    flow: {
      method: 'GET' as const,
      path: '/api/projects/:projectId/timeline/steps/:step/views/:viewId/flow',
      responses: {
        200: timelineFlowResponseSchema,
        404: errorSchemas.notFound,
      },
    },
    /** Undoes every later step. The restore is added as a step, so it can be undone too. */
    restore: {
      method: 'POST' as const,
      path: '/api/projects/:projectId/timeline/steps/:step/restore',
      responses: {
        200: z.object({ step: timelineStepSchema, undoneSteps: z.number().int().positive() }),
        404: errorSchemas.notFound,
        409: errorSchemas.validation,
      },
    },
    startSession: {
      method: 'POST' as const,
      path: '/api/projects/:projectId/timeline/sessions',
      input: timelineSessionInputSchema,
      responses: {
        201: timelineGroupSchema,
        400: errorSchemas.validation,
        404: errorSchemas.notFound,
      },
    },
    startDomain: {
      method: 'POST' as const,
      path: '/api/projects/:projectId/timeline/domains',
      input: timelineDomainInputSchema,
      responses: {
        201: timelineGroupSchema,
        400: errorSchemas.validation,
        404: errorSchemas.notFound,
      },
    },
    /** Groups sessions under a name. */
    createSessionGroup: {
      method: 'POST' as const,
      path: '/api/projects/:projectId/timeline/session-groups',
      input: timelineSessionGroupInputSchema,
      responses: {
        201: timelineGroupSchema,
        400: errorSchemas.validation,
        404: errorSchemas.notFound,
      },
    },
    /** Moves steps into another session, or into a new one made for them. */
    moveSteps: {
      method: 'POST' as const,
      path: '/api/projects/:projectId/timeline/move-steps',
      input: timelineMoveStepsInputSchema,
      responses: {
        200: z.object({ session: timelineGroupSchema, moved: z.number().int().nonnegative() }),
        400: errorSchemas.validation,
        404: errorSchemas.notFound,
      },
    },
    updateGroup: {
      method: 'PATCH' as const,
      path: '/api/projects/:projectId/timeline/groups/:groupId',
      input: timelineGroupUpdateSchema,
      responses: {
        200: timelineGroupSchema,
        400: errorSchemas.validation,
        404: errorSchemas.notFound,
      },
    },
    endGroup: {
      method: 'POST' as const,
      path: '/api/projects/:projectId/timeline/groups/:groupId/end',
      responses: {
        200: timelineGroupSchema,
        404: errorSchemas.notFound,
        409: errorSchemas.validation,
      },
    },
    /** Removes a domain phase (its steps stay) or a session group (its sessions stay). */
    deleteGroup: {
      method: 'DELETE' as const,
      path: '/api/projects/:projectId/timeline/groups/:groupId',
      responses: {
        204: z.void(),
        400: errorSchemas.validation,
        404: errorSchemas.notFound,
      },
    },
  },
  flow: {
    sync: {
      method: 'POST' as const,
      path: '/api/views/:viewId/sync',
      input: flowSyncInputSchema,
      responses: {
        200: z.object({
          success: z.boolean(),
          revision: z.string().nullable().optional(),
          /** Model relationships that took the new name of a metamodel relationship this save renamed. */
          relabeled: z.number().optional(),
          /** Elements in models that took over a formula or unit this save changed on their type (#280). */
          followedTypeChanges: z.number().optional(),
        }),
        400: errorSchemas.validation,
        404: errorSchemas.notFound,
        409: errorSchemas.validation,
      },
    },
    get: {
      method: 'GET' as const,
      path: '/api/views/:viewId/flow',
      responses: {
        200: flowResponseSchema,
        404: errorSchemas.notFound,
        422: errorSchemas.validation,
      },
    },
    recovery: {
      method: 'GET' as const,
      path: '/api/views/:viewId/flow/recovery',
      responses: {
        200: flowRecoveryResponseSchema,
        404: errorSchemas.notFound,
      },
    },
    /**
     * Magic layout: places the diagram's elements, picks the side each
     * relationship attaches to and routes the relationships in right angles
     * around the elements. The stored diagram is laid out and saved (one
     * step of the timeline); with `preview` the given diagram is laid out
     * and nothing is saved.
     */
    layout: {
      method: 'POST' as const,
      path: '/api/views/:viewId/layout',
      input: layoutInputSchema,
      responses: {
        200: layoutResponseSchema,
        400: errorSchemas.validation,
        404: errorSchemas.notFound,
        409: errorSchemas.validation,
      },
    },
    /**
     * Relationships of other diagrams between elements this diagram shows,
     * that it does not show (#130). Each comes as a linked copy ready to add
     * to the diagram (nothing is saved); `nodeId` keeps those of one element.
     */
    hiddenRelationships: {
      method: 'GET' as const,
      path: '/api/views/:viewId/hidden-relationships',
      responses: {
        200: z.object({
          relationships: z.array(
            z.object({
              key: z.string(),
              /** The diagrams that show it. */
              viewIds: z.array(z.number()),
              copy: flowEdgeInputSchema,
            }),
          ),
        }),
        404: errorSchemas.notFound,
      },
    },
    insertNode: {
      method: 'POST' as const,
      path: '/api/views/:viewId/nodes/:nodeId/insert',
      input: z.object({
        position: flowPositionSchema,
      }),
      responses: {
        // The placement is stored at once, which changes the diagram's
        // revision. The editor adopts the new one when its own was still
        // current, so that its next save is not taken for a conflict.
        200: z.object({
          success: z.boolean(),
          revisionBefore: z.string().nullable().optional(),
          revision: z.string().nullable().optional(),
        }),
        400: errorSchemas.validation,
        404: errorSchemas.notFound,
      },
    },
    /**
     * A fresh copy of a pattern for this diagram, centred on `position`. Not
     * saved: the editor adds it to the open diagram and saves it with the
     * diagram. Copies carry `data.pattern` (where they came from).
     */
    instantiatePattern: {
      method: 'POST' as const,
      path: '/api/views/:viewId/patterns/:patternId/instantiate',
      input: z.object({
        position: flowPositionSchema,
        /** Fills `{name}` in the copies' names and descriptions. */
        name: z.string().trim().max(200).optional(),
        /**
         * Existing elements of the open diagram that take a slot's place. The
         * editor sends their kind and data (they may not be saved yet): the
         * type must fit the slot, and empty values are filled from it.
         */
        bindings: z
          .array(
            z.object({
              slotId: z.string().min(1),
              nodeId: z.string().min(1),
              type: z.string().min(1),
              data: z.unknown(),
            }),
          )
          .optional(),
        /** A bound slot whose element stays where it is; the copy is laid out around it. Else `position` is the copy's centre. */
        anchor: z.string().min(1).optional(),
        /** The options chosen, for a pattern that has some; else its starting configuration. */
        configuration: z.array(z.string()).optional(),
      }),
      responses: {
        200: patternInsertResponseSchema,
        400: errorSchemas.validation,
        404: errorSchemas.notFound,
      },
    },
    reviewPatternUpdate: {
      method: 'POST' as const,
      path: '/api/views/:viewId/patterns/:patternId/changes',
      /**
       * The diagram's copies of the pattern (and the elements bound to its
       * slots), as the editor has them now; they may not be saved yet.
       */
      input: z.object({
        nodes: z.array(
          z.object({
            id: z.string().min(1),
            type: z.string().min(1),
            position: flowPositionSchema,
            parentId: z.string().nullable().optional(),
            data: z.unknown(),
          }),
        ),
        edges: z.array(
          z.object({
            id: z.string().min(1),
            source: z.string().min(1),
            target: z.string().min(1),
            edgeType: z.string().nullable().optional(),
            sourceHandle: z.string().nullable().optional(),
            targetHandle: z.string().nullable().optional(),
            data: z.unknown(),
          }),
        ),
        /** Review only these inserts; without it, every insert found among the copies. */
        insertionIds: z.array(z.string()).optional(),
      }),
      responses: {
        /** One review per insert of the pattern found among the copies. */
        200: z.object({ patternName: z.string(), insertions: z.array(patternInsertionReviewSchema) }),
        400: errorSchemas.validation,
        404: errorSchemas.notFound,
      },
    },
    validate: {
      method: 'POST' as const,
      path: '/api/views/:viewId/validate',
      responses: {
        200: z.object({
          issues: z.array(z.object({
            type: z.enum(["node", "edge"]),
            id: z.string(),
            message: z.string(),
            relatedNodeIds: z.array(z.string()).optional(),
          })),
        }),
        404: errorSchemas.notFound,
      },
    },
  },
};

export function buildUrl(path: string, params?: Record<string, string | number>): string {
  let url = path;
  if (params) {
    Object.entries(params).forEach(([key, value]) => {
      if (url.includes(`:${key}`)) {
        url = url.replace(`:${key}`, String(value));
      }
    });
  }
  return url;
}
