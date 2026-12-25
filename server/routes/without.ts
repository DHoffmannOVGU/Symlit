/**
 * EXPERIMENT (creative experiment 11): the model without some of its
 * elements. Reads only; a POST because the list of elements can be long. The
 * path starts with /api/projects/:id, so it is checked for ownership like
 * every project route (server/auth.ts).
 */
import type { Express } from "express";
import { z } from "zod";
import { sendError } from "../http-guards";
import { modelWithout } from "../services/without";
import { storage } from "../storage";

const bodySchema = z.object({ out: z.array(z.string().max(400)).max(500) });

export function registerWithoutRoutes(app: Express) {
  app.post("/api/projects/:id/without", async (req, res) => {
    try {
      const body = bodySchema.safeParse(req.body);
      if (!body.success) return res.status(400).json({ message: "Say which elements to take away: { out: [ids] }" });
      const project = await storage.getProject(Number(req.params.id));
      if (!project) return res.status(404).json({ message: "Project not found" });
      if (project.projectType !== "instance") return res.status(400).json({ message: "This works on a model, not on a metamodel." });
      res.json(await modelWithout(project, body.data.out));
    } catch (err) {
      sendError(res, err);
    }
  });
}
