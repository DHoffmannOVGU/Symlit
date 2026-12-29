/**
 * EXPERIMENT (creative experiment 15): the elements talk. Reads only. The
 * route starts with /api/projects/:id, so it is checked for ownership like
 * every project route (server/auth.ts).
 */
import type { Express } from "express";
import { talkModelOf } from "../services/elements-talk";
import { storage } from "../storage";

export function registerElementsTalkRoutes(app: Express) {
  app.get("/api/projects/:id/talk", async (req, res) => {
    try {
      const project = await storage.getProject(Number(req.params.id));
      if (!project) return res.status(404).json({ message: "Project not found" });
      if (project.projectType !== "instance") return res.status(400).json({ message: "This works on a model, not on a metamodel." });
      res.json(await talkModelOf(project));
    } catch (err) {
      console.error("The elements talk failed:", err);
      res.status(500).json({ message: "The model could not be read." });
    }
  });
}
