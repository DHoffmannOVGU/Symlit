import type { Express } from "express";
import { api } from "@shared/routes";
import { roleCapabilities } from "@shared/authorization";
import { storage } from "../storage";
import { sendError } from "../http-guards";
import { moveDiagrams } from "../services/linked-projects";
import { projectRole } from "../auth";
import { typeUsage } from "../services/type-usage";
import type { User } from "@shared/schema";

class InvalidReferenceError extends Error {
  readonly status = 400;
}

/**
 * Newly added metamodel references must point at metamodel projects the
 * current user can access. References that are already stored are left
 * alone so a project whose metamodel was deleted can still be edited.
 */
async function assertValidMetamodelReferences(
  user: User,
  projectId: number | null,
  requested: number[] | undefined,
  existing: number[] = [],
) {
  if (!requested) return;
  const known = new Set(existing);
  for (const id of new Set(requested)) {
    if (known.has(id)) continue;
    if (id === projectId) throw new InvalidReferenceError("A project cannot reference itself");
    const target = await storage.getProject(id);
    if (!target || !(await projectRole(target, user))) {
      throw new InvalidReferenceError(`Metamodel ${id} was not found`);
    }
    if (target.projectType !== "metamodel") {
      throw new InvalidReferenceError(`Project ${id} is not a metamodel`);
    }
    // A metamodel that builds on this one, directly or further down, cannot be built on (#100).
    if (projectId !== null && (await buildsOn(id, projectId))) {
      throw new InvalidReferenceError(`"${target.name}" already builds on this metamodel, so this one cannot build on it`);
    }
  }
}

/** Whether a metamodel references another, directly or through the metamodels it references. */
async function buildsOn(metamodelId: number, otherId: number): Promise<boolean> {
  const seen = new Set<number>();
  const queue = [metamodelId];
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const project = await storage.getProject(id);
    const references = (project?.referencedMetamodels as number[] | null) ?? [];
    if (references.includes(otherId)) return true;
    queue.push(...references);
  }
  return false;
}

export function registerProjectRoutes(app: Express) {
  // Projects
  app.get(api.projects.list.path, async (req, res) => {
    const projects = await storage.getProjectsByUser(req.workspaceUser!.id);
    res.json(projects);
  });

  app.post(api.projects.create.path, async (req, res) => {
    try {
      const input = api.projects.create.input.parse(req.body);
      await assertValidMetamodelReferences(req.workspaceUser!, null, input.referencedMetamodels);
      const project = await storage.createProject({
        ...input,
        userId: req.workspaceUser!.id,
      });
      res.status(201).json(project);
    } catch (err) {
      sendError(res, err);
    }
  });

  app.get(api.projects.get.path, async (req, res) => {
    const project = await storage.getProject(Number(req.params.id));
    if (!project) return res.status(404).json({ message: "Project not found" });
    if (req.shareView) {
      // A visitor of a share link reads the project, not its owner's links.
      return res.json({ ...project, shareToken: null, linkGroup: null });
    }
    res.json(project);
  });

  app.get(api.projects.access.path, async (req, res) => {
    const project = await storage.getProject(Number(req.params.id));
    if (!project) return res.status(404).json({ message: "Project not found" });
    const role = await projectRole(project, req.workspaceUser!);
    if (!role) return res.status(403).json({ message: "You do not have access to this project" });
    res.json({ role, capabilities: roleCapabilities(role) });
  });

  app.get(api.projects.typeUsage.path, async (req, res) => {
    // Its own models only: the names of somebody else's are not told to who may read the metamodel.
    res.json(await typeUsage(Number(req.params.id), req.workspaceUser!.id));
  });

  app.patch(api.projects.update.path, async (req, res) => {
    try {
      const id = Number(req.params.id);
      const input = api.projects.update.input.parse(req.body);
      const current = await storage.getProject(id);
      await assertValidMetamodelReferences(
        req.workspaceUser!,
        id,
        input.referencedMetamodels,
        current?.referencedMetamodels ?? [],
      );
      const project = await storage.updateProject(id, input);
      res.json(project);
    } catch (err) {
      sendError(res, err, "Failed to update project");
    }
  });

  app.post(api.projects.moveDiagrams.path, async (req, res) => {
    try {
      // The project of the path is checked for its owner; the target can only be one linked to it, which has the same owner.
      res.json(await moveDiagrams(Number(req.params.id), api.projects.moveDiagrams.input.parse(req.body)));
    } catch (err) {
      sendError(res, err, "The diagrams could not be moved. Nothing was changed.");
    }
  });

  app.delete(api.projects.delete.path, async (req, res) => {
    const project = await storage.getProject(Number(req.params.id));
    if (!project) return res.status(404).json({ message: "Project not found" });
    await storage.deleteProject(Number(req.params.id));
    res.status(204).send();
  });
}
