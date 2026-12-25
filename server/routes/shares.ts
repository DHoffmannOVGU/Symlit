import { randomBytes } from "node:crypto";
import type { Express, Request, Response } from "express";
import { api, projectExportInputSchema, type SharedProjectSummary } from "@shared/routes";
import { isHosted, type AppConfig } from "../config";
import { readShare, type Share } from "../auth";
import { buildProjectExport } from "../services/project-export";
import { currentFlowWithValues, isTimelineView } from "../services/timeline";
import { isDatabaseId } from "../http-guards";
import { storage } from "../storage";

export const sharePath = (token: string) => `/s/${token}`;

/**
 * Public share links (hosted edition). `/api/projects/:id/share` is checked
 * like every project route (owner only); `/api/shares/:token` needs no
 * account, answers only for a project whose link is on, and only reads.
 */
export function registerShareRoutes(app: Express, config: AppConfig) {
  const hosted = isHosted(config);

  // A link may be passed on, but its page should not end up in search engines. The page itself
  // is served like every other one.
  app.get(sharePath(":token"), (_req, res, next) => {
    res.setHeader("X-Robots-Tag", "noindex");
    next();
  });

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

  const readLink = async (req: Request, res: Response): Promise<Share | null> => {
    const share = hosted ? await readShare(String(req.params.token ?? "")) : null;
    if (!share) {
      res.status(404).json({ message: "This link is not shared (anymore)." });
      return null;
    }
    res.setHeader("X-Robots-Tag", "noindex");
    return share;
  };

  /** The metamodels the shared project names itself, in its order, that the link opens. */
  const sharedMetamodels = ({ project, projects }: Share) =>
    ((project.referencedMetamodels as number[] | null) ?? []).flatMap((id) => projects.get(id) ?? []);

  app.get(api.shares.get.path, async (req, res) => {
    const share = await readLink(req, res);
    if (!share) return;
    const { project } = share;
    const data = await storage.getProjectExportData(project.id);
    const summary: SharedProjectSummary = {
      name: project.name,
      description: project.description,
      projectType: project.projectType,
      updatedAt: project.updatedAt ? new Date(project.updatedAt).toISOString() : null,
      metamodels: sharedMetamodels(share).map((metamodel) => metamodel.name),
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
    const share = await readLink(req, res);
    if (!share) return;
    const { project } = share;
    const referencedMetamodels = sharedMetamodels(share).map(({ id, name }) => ({ id, name }));
    const views = (await storage.getViews(project.id)).filter(isTimelineView);
    res.json({
      projectId: project.id,
      projectType: project.projectType,
      referencedMetamodels,
      views: views.map((view) => ({ id: view.id, name: view.name })),
    });
  });

  app.get(api.shares.flow.path, async (req, res) => {
    const share = await readLink(req, res);
    if (!share) return;
    const { project } = share;
    const view = isDatabaseId(String(req.params.viewId)) ? await storage.getView(Number(req.params.viewId)) : undefined;
    if (!view || view.projectId !== project.id) return res.status(404).json({ message: "Diagram not found" });
    res.json(await currentFlowWithValues(project.id, view.id));
  });

  app.get(api.shares.file.path, async (req, res) => {
    const share = await readLink(req, res);
    if (!share) return;
    const { project } = share;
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
