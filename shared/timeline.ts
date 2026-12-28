import { z } from "zod";

/*
 * The modeling timeline: every recorded change to a project's diagrams as a
 * step, in the order it happened, with two kinds of groups over the steps.
 *
 * - A step holds the operations it made (`TimelineOp`). Every operation can
 *   be inverted, so the model as it was after any step is the model as it is
 *   now with the later steps undone, newest first. Nothing has to be known
 *   about the time before the first step.
 * - A session is one stretch of work. A new one starts when work resumes
 *   after a break, or when the user starts one, also from an earlier step.
 * - A domain group is a phase of the engineering work ("Conceptual",
 *   "Mechanical", ...). Starting one ends the one before.
 *
 * This file has no database imports (the browser uses it too). The table
 * definitions are in shared/schema.ts, the logic in server/services/timeline*.
 */

// ---------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------

const positionSchema = z.object({ x: z.number().finite(), y: z.number().finite() });

export const timelineNodeSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  data: z.unknown(),
});
export type TimelineNode = z.infer<typeof timelineNodeSchema>;

export const timelinePlacementSchema = z.object({
  position: positionSchema,
  parentId: z.string().min(1).nullable(),
});
export type TimelinePlacement = z.infer<typeof timelinePlacementSchema>;

export const timelineEdgeSchema = z.object({
  id: z.string().min(1),
  source: z.string().min(1),
  target: z.string().min(1),
  edgeType: z.string().min(1),
  sourceHandle: z.string().nullable(),
  targetHandle: z.string().nullable(),
  data: z.unknown(),
});
export type TimelineEdge = z.infer<typeof timelineEdgeSchema>;

/** A diagram as a row, so that a deleted one can be brought back as it was. */
export const timelineViewSchema = z.object({
  id: z.number().int().positive(),
  name: z.string(),
  description: z.string().nullable(),
  viewType: z.string().min(1),
  modelRules: z.unknown(),
  createdAt: z.string().nullable(),
});
export type TimelineView = z.infer<typeof timelineViewSchema>;

const nodeContentSchema = z.object({ type: z.string().min(1), data: z.unknown() });

export const timelineOpSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("node-create"), node: timelineNodeSchema }),
  z.object({ op: z.literal("node-delete"), node: timelineNodeSchema }),
  z.object({ op: z.literal("node-update"), id: z.string().min(1), before: nodeContentSchema, after: nodeContentSchema }),
  z.object({ op: z.literal("placement-add"), viewId: z.number().int(), nodeId: z.string().min(1), placement: timelinePlacementSchema }),
  z.object({ op: z.literal("placement-remove"), viewId: z.number().int(), nodeId: z.string().min(1), placement: timelinePlacementSchema }),
  z.object({
    op: z.literal("placement-move"),
    viewId: z.number().int(),
    nodeId: z.string().min(1),
    before: timelinePlacementSchema,
    after: timelinePlacementSchema,
  }),
  z.object({ op: z.literal("edge-add"), viewId: z.number().int(), edge: timelineEdgeSchema }),
  z.object({ op: z.literal("edge-remove"), viewId: z.number().int(), edge: timelineEdgeSchema }),
  z.object({ op: z.literal("edge-update"), viewId: z.number().int(), before: timelineEdgeSchema, after: timelineEdgeSchema }),
  z.object({ op: z.literal("view-create"), view: timelineViewSchema }),
  z.object({ op: z.literal("view-delete"), view: timelineViewSchema }),
]);
export type TimelineOp = z.infer<typeof timelineOpSchema>;

// ---------------------------------------------------------------------------
// Steps and groups
// ---------------------------------------------------------------------------

export const timelineStepKindEnum = [
  "element-added",
  "element-placed",
  "element-changed",
  "element-unplaced",
  "element-removed",
  "relationship-added",
  "relationship-changed",
  "relationship-removed",
  "layout",
  "diagram-created",
  "diagram-deleted",
  "restore",
] as const;
export type TimelineStepKind = (typeof timelineStepKindEnum)[number];

export const timelineGroupKindEnum = ["session", "domain"] as const;
export type TimelineGroupKind = (typeof timelineGroupKindEnum)[number];

/** A step as listed: what happened, where and when, without its operations. */
export const timelineStepSchema = z.object({
  id: z.number().int().positive(),
  kind: z.enum(timelineStepKindEnum),
  title: z.string(),
  /** How many elements or relationships the step covers (several, when they were saved together). */
  count: z.number().int().positive(),
  /** The diagram it happened in; null for a step that covers several (a restore). */
  viewId: z.number().int().nullable(),
  viewName: z.string().nullable(),
  sessionId: z.number().int(),
  domainId: z.number().int().nullable(),
  createdAt: z.string(),
});
export type TimelineStep = z.infer<typeof timelineStepSchema>;

export const timelineGroupSchema = z.object({
  id: z.number().int().positive(),
  kind: z.enum(timelineGroupKindEnum),
  name: z.string(),
  color: z.string().nullable(),
  startedAt: z.string(),
  endedAt: z.string().nullable(),
});
export type TimelineGroup = z.infer<typeof timelineGroupSchema>;

export const timelineResponseSchema = z.object({
  /** Oldest first. The newest `TIMELINE_STEP_LIMIT` when there are more. */
  steps: z.array(timelineStepSchema),
  /** All steps of the project, also those not listed. */
  totalSteps: z.number().int().nonnegative(),
  sessions: z.array(timelineGroupSchema),
  domains: z.array(timelineGroupSchema),
  /** The domain phase new steps go into, if one is open. */
  currentDomainId: z.number().int().nullable(),
});
export type TimelineResponse = z.infer<typeof timelineResponseSchema>;

/** How many steps the timeline lists. Older ones stay stored and can still be restored to. */
export const TIMELINE_STEP_LIMIT = 1000;

/** Work that resumes after this long without a step starts a new session. */
export const SESSION_IDLE_MS = 30 * 60 * 1000;

/** Changes to the same element or relationship within this time are one step. */
export const STEP_MERGE_WINDOW_MS = 60 * 1000;

/** More changes of one kind than this in a single save become one step ("Added 12 elements"). */
export const STEP_BULK_THRESHOLD = 5;

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

export const TIMELINE_NAME_MAX = 80;

const groupNameSchema = z
  .string()
  .trim()
  .min(1, "Enter a name")
  .max(TIMELINE_NAME_MAX, `A name can have up to ${TIMELINE_NAME_MAX} characters`);

const groupColorSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, "A colour is written as #rrggbb")
  .transform((value) => value.toLowerCase());

export const timelineSessionInputSchema = z
  .object({
    name: groupNameSchema.optional(),
    /**
     * The step the session begins with: it and the steps after it, up to the
     * next session, move into the new one. Left out, the session begins with
     * the next step.
     */
    fromStepId: z.number().int().positive().optional(),
  })
  .strict();

export const timelineDomainInputSchema = z
  .object({
    name: groupNameSchema,
    color: groupColorSchema.optional(),
    /**
     * The step the phase begins with: it and every step after it move into
     * the new phase. Left out, the phase begins with the next step.
     */
    fromStepId: z.number().int().positive().optional(),
  })
  .strict();

export const timelineGroupUpdateSchema = z
  .object({
    name: groupNameSchema.optional(),
    color: groupColorSchema.nullable().optional(),
    /** For a session: an earlier step it is to begin with, one of the session before it. */
    fromStepId: z.number().int().positive().optional(),
  })
  .strict()
  .refine((value) => value.name !== undefined || value.color !== undefined || value.fromStepId !== undefined, {
    message: "Nothing to change",
  });

/** Domain phases that are offered when starting one; any name can be entered. */
export const DOMAIN_SUGGESTIONS = [
  { name: "Conceptual", color: "#6366f1" },
  { name: "Mechanical", color: "#0ea5e9" },
  { name: "Electrical", color: "#f59e0b" },
  { name: "Software", color: "#10b981" },
  { name: "Automation", color: "#ec4899" },
] as const;

export const DEFAULT_DOMAIN_COLOR = "#64748b";

/** The colour a new domain phase gets when none was chosen. */
export function defaultDomainColor(name: string): string {
  const wanted = name.trim().toLowerCase();
  return DOMAIN_SUGGESTIONS.find((suggestion) => suggestion.name.toLowerCase() === wanted)?.color ?? DEFAULT_DOMAIN_COLOR;
}

// ---------------------------------------------------------------------------
// Laying the groups over the steps
// ---------------------------------------------------------------------------

export type TimelineSpan = {
  /** The group; null for steps outside any domain phase. */
  groupId: number | null;
  /** Index of its first and last step in the listed steps. */
  start: number;
  end: number;
};

/**
 * The runs of neighbouring steps that share a group: what a lane of the
 * timeline draws. A group has more than one span when its steps are not
 * neighbours, as in workspaces from when single steps could be moved to
 * another session.
 */
export function timelineSpans(
  steps: Pick<TimelineStep, "sessionId" | "domainId">[],
  kind: TimelineGroupKind,
): TimelineSpan[] {
  const spans: TimelineSpan[] = [];
  steps.forEach((step, index) => {
    const groupId = kind === "session" ? step.sessionId : step.domainId;
    const last = spans[spans.length - 1];
    if (last && last.groupId === groupId) last.end = index;
    else spans.push({ groupId, start: index, end: index });
  });
  return spans;
}

/**
 * Where the marker stands: after the step with this id, `0` for before the
 * first step, `null` for the present (after the last step).
 */
export type TimelineMarker = number | null;

/**
 * The marker one step earlier or later; null once it reaches the present.
 * When older steps exist that are not listed (`hasEarlier`), the marker stops
 * at the first listed step: "before the first step" would skip the unlisted ones.
 */
export function moveTimelineMarker(
  steps: Pick<TimelineStep, "id">[],
  marker: TimelineMarker,
  direction: -1 | 1,
  hasEarlier = false,
): TimelineMarker {
  if (steps.length === 0) return null;
  const lastIndex = steps.length - 1;
  // Index of the step the marker stands after; -1 is before the first.
  const found = marker === 0 ? -1 : steps.findIndex((step) => step.id === marker);
  const current = marker === null || (marker !== 0 && found === -1) ? lastIndex : found;
  const next = Math.min(lastIndex, Math.max(hasEarlier ? 0 : -1, current + direction));
  if (next >= lastIndex) return null;
  return next === -1 ? 0 : steps[next].id;
}

/** How many of the listed steps are rolled back (shown after the marker). */
export function rolledBackCount(steps: Pick<TimelineStep, "id">[], marker: TimelineMarker): number {
  if (marker === null) return 0;
  if (marker === 0) return steps.length;
  const index = steps.findIndex((step) => step.id === marker);
  return index === -1 ? 0 : steps.length - 1 - index;
}
