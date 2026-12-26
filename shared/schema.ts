import { z } from "zod";
import { relations, sql } from "drizzle-orm";
import { pgTable, text, integer, serial, jsonb, timestamp, primaryKey, index, type AnyPgColumn } from "drizzle-orm/pg-core";
import type { MetamodelSetup } from "./metamodel-setup";
import {
  insertProjectSchema,
  insertViewSchema,
  type ModelRule,
} from "./contracts";
import type { TimelineOp } from "./timeline";
import type { ProjectSymbol } from "./symbols";
import type { Sheet } from "./sheets";
import type { BalanceSpace } from "./balance-spaces";
import type { ValueList } from "./value-lists";

export * from "./contracts";

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  username: text("username").notNull().unique(),
  displayName: text("display_name"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
});



export const projects = pgTable("projects", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  projectType: text("project_type").notNull().default("metamodel"),
  referencedMetamodels: jsonb("referenced_metamodels").$type<number[]>().default(sql`'[]'::jsonb`),
  /** Template the project was created from (e.g. the tutorial), if any. */
  templateId: text("template_id"),
  metamodelSetup: jsonb("metamodel_setup").$type<MetamodelSetup | null>().default(sql`'null'::jsonb`),
  /** Custom symbols the project's elements can show (shared/symbols.ts). */
  symbols: jsonb("symbols").$type<ProjectSymbol[]>().notNull().default(sql`'[]'::jsonb`),
  /** Sheets: tables such as an FMEA form that the project defines (shared/sheets.ts). */
  sheets: jsonb("sheets").$type<Sheet[]>().notNull().default(sql`'[]'::jsonb`),
  /** Balance spaces: boundaries around elements of a model, with what crosses them (shared/balance-spaces.ts). */
  balanceSpaces: jsonb("balance_spaces").$type<BalanceSpace[]>().notNull().default(sql`'[]'::jsonb`),
  /** On a metamodel: lists whose entries attributes have a value for, such as gases (shared/value-lists.ts). */
  valueLists: jsonb("value_lists").$type<ValueList[]>().notNull().default(sql`'[]'::jsonb`),
  /**
   * On a model: projects of one owner with the same value are linked, parts of
   * one model kept in projects of their own (docs/decisions/linked-projects.md).
   */
  linkGroup: text("link_group"),
  /**
   * Set while the owner shares the project by a public link (hosted edition):
   * anyone with `/s/<shareToken>` can look at it and copy it.
   */
  shareToken: text("share_token").unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  /** Last change to the project, its diagrams or their content. */
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
}, (table) => ({
  userIdIdx: index("projects_user_id_idx").on(table.userId),
}));

export const views = pgTable("views", {
  id: serial("id").primaryKey(),
  projectId: integer("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  viewType: text("view_type").notNull().default("view"),
  modelRules: jsonb("model_rules").$type<ModelRule[]>().default(sql`'[]'::jsonb`),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
}, (table) => ({
  projectIdIdx: index("views_project_id_idx").on(table.projectId),
}));

export const nodes = pgTable("nodes", {
  id: text("id").primaryKey(),
  projectId: integer("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  type: text("type").notNull().default("default"),
  data: jsonb("data").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
}, (table) => ({
  projectIdIdx: index("nodes_project_id_idx").on(table.projectId),
}));

export const nodeViews = pgTable("node_views", {
  nodeId: text("node_id").notNull().references(() => nodes.id, { onDelete: "cascade" }),
  viewId: integer("view_id").notNull().references(() => views.id, { onDelete: "cascade" }),
  position: jsonb("position").notNull(),
  parentId: text("parent_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
}, (table) => ({
  pk: primaryKey({ columns: [table.nodeId, table.viewId] }),
  viewIdx: index("node_views_view_id_idx").on(table.viewId),
}));

export const edges = pgTable("edges", {
  id: text("id").primaryKey(),
  viewId: integer("view_id").notNull().references(() => views.id, { onDelete: "cascade" }),
  source: text("source").notNull().references(() => nodes.id, { onDelete: "cascade" }),
  target: text("target").notNull().references(() => nodes.id, { onDelete: "cascade" }),
  edgeType: text("edge_type").notNull().default("association"),
  sourceHandle: text("source_handle"),
  targetHandle: text("target_handle"),
  data: jsonb("data"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
}, (table) => ({
  viewIdIdx: index("edges_view_id_idx").on(table.viewId),
}));

/**
 * Groups over the steps of a project's modeling timeline (shared/timeline.ts):
 * `session` for a stretch of work, `domain` for a phase of the engineering work,
 * `session-group` for a named set of sessions.
 */
export const timelineGroups = pgTable("timeline_groups", {
  id: serial("id").primaryKey(),
  projectId: integer("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  name: text("name").notNull(),
  color: text("color"),
  /** For a session: the session group it belongs to, if any. */
  parentId: integer("parent_id").references((): AnyPgColumn => timelineGroups.id, { onDelete: "set null" }),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  /** Set once the group takes no more steps. */
  endedAt: timestamp("ended_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
}, (table) => ({
  projectIdIdx: index("timeline_groups_project_id_idx").on(table.projectId),
}));

/**
 * The modeling timeline: one row per recorded change, in order of `id`.
 * `ops` are the operations the step made; each can be inverted, which is how
 * an earlier state of the model is shown and restored.
 */
export const timelineSteps = pgTable("timeline_steps", {
  id: serial("id").primaryKey(),
  projectId: integer("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  /** The diagram the step happened in. Not a foreign key: steps outlive a deleted diagram. */
  viewId: integer("view_id"),
  viewName: text("view_name"),
  kind: text("kind").notNull(),
  title: text("title").notNull(),
  /** The element or relationship of a step about one: steps about the same one can merge. */
  subjectId: text("subject_id"),
  count: integer("count").notNull().default(1),
  ops: jsonb("ops").$type<TimelineOp[]>().notNull(),
  sessionId: integer("session_id").notNull().references(() => timelineGroups.id, { onDelete: "cascade" }),
  domainId: integer("domain_id").references(() => timelineGroups.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  projectIdIdx: index("timeline_steps_project_id_idx").on(table.projectId, table.id),
}));

// === RELATIONS ===

export const userRelations = relations(users, ({ many }) => ({
  projects: many(projects),
}));

export const projectRelations = relations(projects, ({ one, many }) => ({
  user: one(users, {
    fields: [projects.userId],
    references: [users.id],
  }),
  views: many(views),
}));

export const viewRelations = relations(views, ({ one, many }) => ({
  project: one(projects, {
    fields: [views.projectId],
    references: [projects.id],
  }),
  nodeViews: many(nodeViews),
  edges: many(edges),
}));

export const nodeRelations = relations(nodes, ({ one, many }) => ({
  project: one(projects, {
    fields: [nodes.projectId],
    references: [projects.id],
  }),
  nodeViews: many(nodeViews),
}));

export const nodeViewRelations = relations(nodeViews, ({ one }) => ({
  node: one(nodes, {
    fields: [nodeViews.nodeId],
    references: [nodes.id],
  }),
  view: one(views, {
    fields: [nodeViews.viewId],
    references: [views.id],
  }),
}));

export const edgeRelations = relations(edges, ({ one }) => ({
  view: one(views, {
    fields: [edges.viewId],
    references: [views.id],
  }),
}));

// === EXPLICIT API CONTRACT TYPES ===

export type User = typeof users.$inferSelect;
export type InsertUser = Omit<typeof users.$inferInsert, "id" | "createdAt">;

export type Project = typeof projects.$inferSelect;
export type InsertProject = z.infer<typeof insertProjectSchema>;

export type View = typeof views.$inferSelect;
export type InsertView = z.infer<typeof insertViewSchema>;

export type FlowNode = typeof nodes.$inferSelect;
export type InsertFlowNode = Omit<typeof nodes.$inferInsert, "createdAt">;
export type FlowNodeWithPosition = FlowNode & { position: { x: number; y: number }; parentId?: string | null };
export type InsertFlowNodeWithPosition = Omit<FlowNodeWithPosition, "createdAt">;
export type NodeView = typeof nodeViews.$inferSelect;
export type InsertNodeView = Omit<typeof nodeViews.$inferInsert, "createdAt">;

export type FlowEdge = typeof edges.$inferSelect;
export type InsertFlowEdge = Omit<typeof edges.$inferInsert, "createdAt">;

export type TimelineGroupRow = typeof timelineGroups.$inferSelect;
export type TimelineStepRow = typeof timelineSteps.$inferSelect;

export type ProjectWithViews = Project & { views: View[] };
