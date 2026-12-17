import { randomBytes } from "node:crypto";
import type { Express, Request, Response } from "express";
import { api, projectExportInputSchema, type SharedProjectSummary } from "@shared/routes";
import type { Project } from "@shared/schema";
import { isHosted, type AppConfig } from "../config";
import { sharedProjectIds } from "../auth";
import { buildProjectExport } from "../services/project-export";
import { currentFlowWithValues, isTimelineView } from "../services/timeline";
import { isDatabaseId } from "../http-guards";
import { storage } from "../storage";

const SHARE_TOKEN = /^[A-Za-z0-9_-]{22}$/;

export const sharePath = (token: string) => `/s/${token}`;

/**
 * Public share links (hosted edition). `/api/projects/:id/share` is checked
 * like every project route (owner only); `/api/shares/:token` needs no
 * account, answers only for a project whose link is on, and only reads.
 */
export function registerShareRoutes(app: Express, config: AppConfig) {
  const hosted = isHosted(config);

  app.put(api.shares.enable.path, async (req, res) => {
    if (!hosted) {
      return res.status(403).json({ message: "Share links are part of the hosted edition." });
    }
    const project = await storage.getProject(Number(req.params.id));
    if (!project) return res.status(404).json({ message: "Project not found" });
    // 128 random bits: a link cannot be guessed.
    const token = project.shareToken ?? randomBytes(16).toString("base64url");
    if (!project.shareToken) await storage.setProjectShareToken(project.id, token);
    res.json({ shareToken: token, path: sharePath(token) });
  });

  app.delete(api.shares.disable.path, async (req, res) => {
    const project = await storage.getProject(Number(req.params.id));
    if (!project) return res.status(404).json({ message: "Project not found" });
    await storage.setProjectShareToken(project.id, null);
    res.status(204).end();
  });

  const sharedProject = async (req: Request, res: Response): Promise<Project | null> => {
    const token = String(req.params.token ?? "");
    const project = hosted && SHARE_TOKEN.test(token) ? await storage.getProjectByShareToken(token) : undefined;
    if (!project) {
      res.status(404).json({ message: "This link is not shared (anymore)." });
      return null;
    }
    // A link may be passed on, but its pages should not end up in search engines.
    res.setHeader("X-Robots-Tag", "noindex");
    return project;
  };

  app.get(api.shares.get.path, async (req, res) => {
    const project = await sharedProject(req, res);
    if (!project) return;
    const data = await storage.getProjectExportData(project.id);
    const metamodels: string[] = [];
    for (const id of (project.referencedMetamodels as number[] | null) ?? []) {
      const metamodel = await storage.getProject(id);
      if (metamodel && metamodel.userId === project.userId) metamodels.push(metamodel.name);
    }
    const summary: SharedProjectSummary = {
      name: project.name,
      description: project.description,
      projectType: project.projectType,
      updatedAt: project.updatedAt ? new Date(project.updatedAt).toISOString() : null,
      metamodels,
      diagrams: data.views.filter(isTimelineView).map((view) => ({
        id: view.id,
        name: view.name,
        elements: view.nodes.length,
        relationships: view.edges.length,
      })),
    };
    res.json(summary);
  });

  app.get(api.shares.project.path, async (req, res) => {
    const project = await sharedProject(req, res);
    if (!project) return;
    const shared = await sharedProjectIds(String(req.params.token));
    const referencedMetamodels = [];
    for (const id of (project.referencedMetamodels as number[] | null) ?? []) {
      const metamodel = shared?.ids.has(id) ? await storage.getProject(id) : undefined;
      if (metamodel) referencedMetamodels.push({ id: metamodel.id, name: metamodel.name });
    }
    const views = (await storage.getViews(project.id)).filter(isTimelineView);
    res.json({
      projectId: project.id,
      projectType: project.projectType,
      referencedMetamodels,
      views: views.map((view) => ({ id: view.id, name: view.name })),
    });
  });

  app.get(api.shares.flow.path, async (req, res) => {
    const project = await sharedProject(req, res);
    if (!project) return;
    const view = isDatabaseId(String(req.params.viewId)) ? await storage.getView(Number(req.params.viewId)) : undefined;
    if (!view || view.projectId !== project.id) return res.status(404).json({ message: "Diagram not found" });
    res.json(await currentFlowWithValues(project.id, view.id));
  });

  app.get(api.shares.file.path, async (req, res) => {
    const project = await sharedProject(req, res);
    if (!project) return;
    // The project file as its owner would export it: with the metamodels it builds on
    // (the owner's own) and its patterns, so that the copy works on its own.
    const file = await buildProjectExport(
      project.id,
      projectExportInputSchema.parse({ format: "json", includePatterns: true }),
      async (candidate) => candidate.userId === project.userId,
    );
    res.setHeader("Content-Type", file.contentType);
    res.status(200).send(file.body);
  });
}
