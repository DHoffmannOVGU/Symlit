import { db } from "./db";
import { NotFoundError } from "./errors";
import {
  users,
  projects,
  views,
  nodes,
  type User,
  type Project,
  type InsertProject,
  type View,
  type InsertView,
  type FlowNode,
  type FlowNodeWithPosition,
  type FlowEdge,
} from "@shared/schema";
import type {
  FlowEdgeInput,
  SyncFlowNodeInput,
} from "@shared/flow-inputs";
import { eq, and, desc, inArray } from "drizzle-orm";
import { linkedProjectIds } from "./services/link-group";
import { deleteProjectKeepingShared } from "./services/linked-projects";
import {
  getFlow as getFlowService,
  getFlows as getFlowsService,
  getFlowRecovery as getFlowRecoveryService,
  insertNodeIntoView as insertNodeIntoViewService,
  syncFlow as syncFlowService,
  type FollowedTypeChanges,
} from "./services/flow-mutations";
import {
  createView as createViewService,
  deleteView as deleteViewService,
} from "./services/view-mutations";

/**
 * `IStorage` is intentionally thin: it exposes simple CRUD over the persistence
 * layer. Anything with non-trivial business rules (multi-step transactions,
 * cross-entity validation, layout/centering math, etc.) belongs in
 * `server/services/*` and is delegated here as a pass-through. The storage
 * layer should never grow beyond plumbing.
 */
export interface IStorage {
  // Users
  getOrCreateUser(username: string): Promise<User>;
  getUserByUsername(username: string): Promise<User | undefined>;
  getUserById(id: number): Promise<User | undefined>;
  updateUserDisplayName(id: number, displayName: string): Promise<User>;

  // Projects
  getProjectsByUser(userId: number): Promise<Project[]>;
  getProject(id: number): Promise<Project | undefined>;
  getProjectExportData(projectId: number): Promise<{
    project: Project;
    views: Array<
      View & { nodes: Array<FlowNodeWithPosition>; edges: FlowEdge[] }
    >;
  }>;
  createProject(project: InsertProject): Promise<Project>;
  updateProject(
    id: number,
    project: Partial<InsertProject> & { referencedMetamodels?: number[] },
  ): Promise<Project>;
  deleteProject(id: number): Promise<void>;
  /** Sets or (with null) removes the project's public share token; leaves updatedAt alone. */
  setProjectShareToken(id: number, token: string | null): Promise<Project>;
  getProjectByShareToken(token: string): Promise<Project | undefined>;

  // Views
  getViews(projectId: number): Promise<View[]>;
  getView(id: number): Promise<View | undefined>;
  createView(view: InsertView): Promise<View>;
  updateView(id: number, view: Partial<InsertView>): Promise<View>;
  deleteView(id: number): Promise<void>;

  // Patterns
  getPatterns(projectId: number): Promise<View[]>;

  // Flow (Nodes/Edges)
  getNodeById(nodeId: string): Promise<FlowNode | undefined>;
  getFlowRecovery(viewId: number): ReturnType<typeof getFlowRecoveryService>;
  getFlow(
    viewId: number,
  ): Promise<{ nodes: FlowNodeWithPosition[]; edges: FlowEdge[] }>;
  getFlows(viewIds: number[]): ReturnType<typeof getFlowsService>;
  syncFlow(
    viewId: number,
    nodes: SyncFlowNodeInput[],
    edges: FlowEdgeInput[],
    options?: { baseRevision?: string },
  ): Promise<{ revision: string | null; relabeled: number; followed: FollowedTypeChanges }>;
  insertNodeIntoView(
    viewId: number,
    nodeId: string,
    position: { x: number; y: number },
  ): Promise<void>;
}

export class DatabaseStorage implements IStorage {
  // Users
  /**
   * Safe to call twice at once for a new name (one person finishing sign-in
   * in two tabs): the second insert does nothing and the row the first one
   * made is read back.
   */
  async getOrCreateUser(username: string): Promise<User> {
    const existing = await this.getUserByUsername(username);
    if (existing) return existing;
    const [created] = await db
      .insert(users)
      .values({ username })
      .onConflictDoNothing({ target: users.username })
      .returning();
    return created ?? (await this.getUserByUsername(username))!;
  }

  async getUserByUsername(username: string): Promise<User | undefined> {
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.username, username));
    return user;
  }

  async getUserById(id: number): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.id, id));
    return user;
  }


  async updateUserDisplayName(id: number, displayName: string): Promise<User> {
    const [user] = await db
      .update(users)
      .set({ displayName })
      .where(eq(users.id, id))
      .returning();
    if (!user) throw new NotFoundError("User not found");
    return user;
  }

  // Projects
  async getProjectsByUser(userId: number): Promise<Project[]> {
    return db
      .select()
      .from(projects)
      .where(eq(projects.userId, userId))
      .orderBy(desc(projects.updatedAt), desc(projects.id));
  }

  async getProject(id: number): Promise<Project | undefined> {
    const [project] = await db
      .select()
      .from(projects)
      .where(eq(projects.id, id));
    return project;
  }

  async getProjectExportData(projectId: number) {
    const project = await this.getProject(projectId);
    if (!project) throw new NotFoundError("Project not found");

    const viewRows = await this.getViews(projectId);
    const flows = await this.getFlows(viewRows.map((view) => view.id));
    const viewsWithFlow = viewRows.map((view) => {
      const flow = flows.get(view.id)!;
      return { ...view, nodes: flow.nodes, edges: flow.edges };
    });
    return { project, views: viewsWithFlow };
  }

  async createProject(insertProject: InsertProject): Promise<Project> {
    const [project] = await db
      .insert(projects)
      .values(insertProject)
      .returning();
    return project;
  }

  async updateProject(
    id: number,
    update: Partial<InsertProject> & { referencedMetamodels?: number[] },
  ): Promise<Project> {
    return db.transaction(async (tx) => {
      const [project] = await tx
        .update(projects)
        .set({ ...update, updatedAt: new Date() })
        .where(eq(projects.id, id))
        .returning();
      if (!project) throw new NotFoundError("Project not found");
      // Linked projects are one model: they use the same metamodels.
      if (update.referencedMetamodels) {
        const linked = await linkedProjectIds(tx, id);
        if (linked.length > 0) {
          await tx.update(projects).set({ referencedMetamodels: update.referencedMetamodels }).where(inArray(projects.id, linked));
        }
      }
      return project;
    });
  }

  async setProjectShareToken(id: number, token: string | null): Promise<Project> {
    const [project] = await db
      .update(projects)
      .set({ shareToken: token })
      .where(eq(projects.id, id))
      .returning();
    if (!project) throw new NotFoundError("Project not found");
    return project;
  }

  async getProjectByShareToken(token: string): Promise<Project | undefined> {
    const [project] = await db.select().from(projects).where(eq(projects.shareToken, token));
    return project;
  }

  deleteProject(id: number): Promise<void> {
    return deleteProjectKeepingShared(id);
  }



  // Views
  async getViews(projectId: number): Promise<View[]> {
    return db
      .select()
      .from(views)
      .where(and(eq(views.projectId, projectId), eq(views.viewType, "view")))
      .orderBy(views.id);
  }

  async getView(id: number): Promise<View | undefined> {
    const [view] = await db.select().from(views).where(eq(views.id, id));
    return view;
  }

  createView(insertView: InsertView): Promise<View> {
    return createViewService(insertView);
  }

  async updateView(id: number, update: Partial<InsertView>): Promise<View> {
    const [view] = await db
      .update(views)
      .set(update)
      .where(eq(views.id, id))
      .returning();
    if (!view) throw new NotFoundError("View not found");
    await this.touchProject(view.projectId);
    return view;
  }

  /** Records that the project (or something in it) changed just now. */
  async touchProject(id: number): Promise<void> {
    await db.update(projects).set({ updatedAt: new Date() }).where(eq(projects.id, id));
  }

  deleteView(id: number): Promise<void> {
    return deleteViewService(id);
  }

  // Patterns
  async getPatterns(projectId: number): Promise<View[]> {
    return db
      .select()
      .from(views)
      .where(
        and(eq(views.projectId, projectId), eq(views.viewType, "pattern")),
      )
      .orderBy(views.id);
  }

  // Flow
  async getNodeById(nodeId: string): Promise<FlowNode | undefined> {
    const [node] = await db.select().from(nodes).where(eq(nodes.id, nodeId));
    return node;
  }

  getFlow(viewId: number) {
    return getFlowService(viewId);
  }

  getFlows(viewIds: number[]) {
    return getFlowsService(viewIds);
  }

  getFlowRecovery(viewId: number) {
    return getFlowRecoveryService(viewId);
  }

  syncFlow(
    viewId: number,
    newNodes: SyncFlowNodeInput[],
    newEdges: FlowEdgeInput[],
    options?: { baseRevision?: string },
  ): Promise<{ revision: string | null; relabeled: number; followed: FollowedTypeChanges }> {
    return syncFlowService(viewId, newNodes, newEdges, options);
  }

  insertNodeIntoView(
    viewId: number,
    nodeId: string,
    position: { x: number; y: number },
  ): Promise<void> {
    return insertNodeIntoViewService(viewId, nodeId, position);
  }
}

export const storage = new DatabaseStorage();
