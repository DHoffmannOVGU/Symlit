/**
 * EXPERIMENT (creative experiment 9): the model's front page. Reads only. The
 * path starts with /api/projects/:id, so it is checked for ownership like
 * every project route (server/auth.ts).
 */
import type { Express } from "express";
import { isDatabaseId, sendError } from "../http-guards";
import { modelNewsOf } from "../services/model-news";
import { storage } from "../storage";

export function registerModelNewsRoutes(app: Express) {
  /** What is new since a step of the timeline: ?since=<step id>, 0 for before the first. */
  app.get("/api/projects/:id/news", async (req, res) => {
    try {
      const since = String(req.query.since ?? "0");
      if (since !== "0" && !isDatabaseId(since)) return res.status(404).json({ message: "Step not found" });
      const project = await storage.getProject(Number(req.params.id));
      if (!project) return res.status(404).json({ message: "Project not found" });
      if (project.projectType !== "instance") return res.status(400).json({ message: "This works on a model, not on a metamodel." });
      res.json(await modelNewsOf(project, Number(since)));
    } catch (err) {
      sendError(res, err);
    }
  });
}
