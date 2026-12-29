/**
 * EXPERIMENT (creative experiment 13): line them up. Reads only. The route
 * starts with /api/projects/:id, so it is checked for ownership like every
 * project route (server/auth.ts).
 */
import type { Express } from "express";
import { lineUpModelOf } from "../services/line-up";
import { storage } from "../storage";

export function registerLineUpRoutes(app: Express) {
  app.get("/api/projects/:id/line-up", async (req, res) => {
    try {
      const project = await storage.getProject(Number(req.params.id));
      if (!project) return res.status(404).json({ message: "Project not found" });
      if (project.projectType !== "instance") return res.status(400).json({ message: "This works on a model, not on a metamodel." });
      res.json(await lineUpModelOf(project));
    } catch (err) {
      console.error("Line them up failed:", err);
      res.status(500).json({ message: "The model could not be read." });
    }
  });
}
