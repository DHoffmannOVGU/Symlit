import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { MAX_BALANCE_SPACES, readBalanceSpaces, type BalanceSpace } from "@shared/balance-spaces";
import { readProjectSymbols } from "@shared/symbols";
import { nodes, nodeViews, projects, views, type Project } from "@shared/schema";
import { db } from "../db";
import { NotFoundError } from "../errors";
import { storage } from "../storage";
import { linkedProjectIds, rehomeElements } from "./link-group";
import { keepModelRulesOf } from "./model-rule-store";
import { recordSteps } from "./timeline";

/*
 * Splitting a model into linked projects, and reading linked projects as the
 * one model they are (docs/decisions/linked-projects.md).
 */

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export class LinkedProjectsError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 = 400,
  ) {
    super(message);
  }
}

/** The projects linked to this one, without itself, oldest first. */
export async function linkedProjects(project: Pick<Project, "id" | "linkGroup">): Promise<Project[]> {
  if (!project.linkGroup) return [];
  const linked = await Promise.all((await linkedProjectIds(db, project.id)).map((id) => storage.getProject(id)));
  return linked.filter((entry): entry is Project => entry !== undefined);
}

type ProjectData = Awaited<ReturnType<typeof storage.getProjectExportData>>;

/**
 * A project with everything its formulas, rules, sheets and balance spaces
 * read: `views` are its diagrams and those of the projects linked to it, in
 * the order they were made, so that a value is the same however the model is
 * split. `ownViews` and `project` are the project's own.
 */
export async function modelDataOf(
  projectId: number,
): Promise<{ project: Project; ownViews: ProjectData["views"]; views: ProjectData["views"]; spaces: BalanceSpace[]; linkedSpaces: BalanceSpace[] }> {
  const { project, views: ownViews } = await storage.getProjectExportData(projectId);
  const linked = await Promise.all((await linkedProjects(project)).map((entry) => storage.getProjectExportData(entry.id)));
  const linkedSpaces = linked.flatMap((entry) => readBalanceSpaces(entry.project.balanceSpaces));
  return {
    project,
    ownViews,
    views: linked.length === 0 ? ownViews : [...ownViews, ...linked.flatMap((entry) => entry.views)].sort((a, b) => a.id - b.id),
    spaces: [...readBalanceSpaces(project.balanceSpaces), ...linkedSpaces],
    linkedSpaces,
  };
}

/** Moves the balance spaces whose elements all have their home in `to` now: such a space is drawn in diagrams that are there. */
async function moveBalanceSpaces(tx: Transaction, from: Project, to: Project) {
  const spaces = readBalanceSpaces(from.balanceSpaces);
  const members = Array.from(new Set(spaces.flatMap((space) => space.members)));
  if (members.length === 0) return;
  const there = new Set(
    (await tx.select({ id: nodes.id }).from(nodes).where(and(inArray(nodes.id, members), eq(nodes.projectId, to.id)))).map((row) => row.id),
  );
  const known = readBalanceSpaces(to.balanceSpaces);
  const going = spaces
    .filter((space) => space.members.length > 0 && space.members.every((id) => there.has(id)))
    .slice(0, MAX_BALANCE_SPACES - known.length);
  if (going.length === 0) return;
  await tx.update(projects).set({ balanceSpaces: spaces.filter((space) => !going.includes(space)) }).where(eq(projects.id, from.id));
  await tx.update(projects).set({ balanceSpaces: [...known, ...going] }).where(eq(projects.id, to.id));
}

/**
 * Moves diagrams of a model into another project: a new one, which splits
 * the model, or one that is linked to it already. The diagrams keep their
 * ids, relationships, layout and rules. An element that only they show moves
 * with them; one that diagrams on both sides show keeps its home and is
 * read-only in the other project. Nothing is copied, so no value changes.
 */
export async function moveDiagrams(
  projectId: number,
  input: { viewIds: number[]; name?: string; toProjectId?: number },
): Promise<{ project: Project; movedDiagrams: number; movedElements: number; sharedElements: number }> {
  return db.transaction(async (tx) => {
    const [source] = await tx.select().from(projects).where(eq(projects.id, projectId)).for("update");
    if (!source) throw new NotFoundError("Project not found");
    if (source.projectType !== "instance") {
      throw new LinkedProjectsError("Only a model can be split. A metamodel can build on another one instead.");
    }
    const viewIds = Array.from(new Set(input.viewIds));
    const diagrams = await tx.select().from(views).where(and(eq(views.projectId, projectId), eq(views.viewType, "view")));
    const moving = diagrams.filter((view) => viewIds.includes(view.id));
    if (moving.length !== viewIds.length) throw new LinkedProjectsError("Diagram not found in this project", 404);

    let target: Project;
    if (input.toProjectId !== undefined) {
      const linked = await linkedProjectIds(tx, projectId);
      if (!linked.includes(input.toProjectId)) throw new LinkedProjectsError("Diagrams can only move to a project linked to this one.");
      [target] = await tx.select().from(projects).where(eq(projects.id, input.toProjectId)).for("update");
    } else {
      if (moving.length === diagrams.length) throw new LinkedProjectsError("Leave at least one diagram here: a project without diagrams is no part of a model.");
      const linkGroup = source.linkGroup ?? randomUUID();
      if (!source.linkGroup) await tx.update(projects).set({ linkGroup }).where(eq(projects.id, source.id));
      [target] = await tx
        .insert(projects)
        .values({
          userId: source.userId,
          name: input.name ?? `${source.name}, part 2`,
          description: "",
          projectType: source.projectType,
          referencedMetamodels: source.referencedMetamodels ?? [],
          linkGroup,
        })
        .returning();
    }

    await tx.update(views).set({ projectId: target.id }).where(inArray(views.id, viewIds));
    const placed = await tx
      .selectDistinct({ id: nodes.id, projectId: nodes.projectId })
      .from(nodeViews)
      .innerJoin(nodes, eq(nodes.id, nodeViews.nodeId))
      .where(inArray(nodeViews.viewId, viewIds));
    const moved = await rehomeElements(tx, placed.map((row) => row.id), { preferred: target.id });
    await moveBalanceSpaces(tx, source, target);

    const names = moving.map((view) => `"${view.name}"`);
    const what = names.length <= 2 ? `the ${names.length === 1 ? "diagram" : "diagrams"} ${names.join(" and ")}` : `${names.length} diagrams`;
    // Listed, not undone: the diagrams have their history in the other project from here.
    await recordSteps(tx, source.id, null, [{ kind: "diagrams-moved", subjectId: null, count: moving.length, ops: [] }], () => undefined, {
      title: `Moved ${what} to "${target.name}"`,
    });
    const now = new Date();
    const updated = await tx.update(projects).set({ updatedAt: now }).where(inArray(projects.id, [source.id, target.id])).returning();
    return {
      project: updated.find((project) => project.id === target.id)!,
      movedDiagrams: moving.length,
      movedElements: moved.length,
      sharedElements: placed.filter((row) => row.projectId === source.id).length - moved.length,
    };
  });
}

/**
 * Deletes a project. Its elements that linked projects show stay, in one of
 * those, with the symbols they show, and so do its rules, which apply to the
 * whole model: the diagrams of the others lose nothing.
 */
export async function deleteProjectKeepingShared(projectId: number): Promise<void> {
  await db.transaction(async (tx) => {
    const [project] = await tx.select().from(projects).where(eq(projects.id, projectId)).for("update");
    if (!project) return;
    if (project.linkGroup) {
      const diagrams = await tx.select({ id: views.id }).from(views).where(and(eq(views.projectId, projectId), eq(views.viewType, "view")));
      await keepModelRulesOf(tx, projectId, diagrams.map((view) => view.id));
      const own = await tx.select({ id: nodes.id }).from(nodes).where(eq(nodes.projectId, projectId));
      const kept = await rehomeElements(tx, own.map((row) => row.id), { leaving: projectId });
      const symbols = readProjectSymbols(project.symbols);
      for (const homeId of symbols.length > 0 ? Array.from(new Set(kept.map((element) => element.projectId))) : []) {
        const shown = JSON.stringify(kept.filter((element) => element.projectId === homeId).map((element) => element.data));
        const [home] = await tx.select().from(projects).where(eq(projects.id, homeId));
        const known = readProjectSymbols(home.symbols);
        const missing = symbols.filter((symbol) => shown.includes(symbol.id) && !known.some((entry) => entry.id === symbol.id));
        if (missing.length > 0) await tx.update(projects).set({ symbols: [...known, ...missing] }).where(eq(projects.id, homeId));
      }
    }
    // Views, elements, placements and relationships cascade in the database.
    await tx.delete(projects).where(eq(projects.id, projectId));
  });
}
