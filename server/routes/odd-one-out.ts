/*
 * Experiment: "which one is different?" (shared/odd-one-out.ts). Two routes
 * of their own, outside the shared contract: one reads, keeping writes.
 * `/api/projects/:id/…` is checked for access like every project route.
 */
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { sendError } from "../http-guards";
import { keepDistinctions, oddOneOutModel } from "../services/odd-one-out";
import { storage } from "../storage";

const words = z.string().trim().min(1).max(120);
const keepInput = z.object({
  typeId: z.string().max(300),
  distinctions: z
    .array(
      z
        .object({ name: words, options: z.tuple([words, words]), values: z.record(z.string(), words) })
        .refine(({ options, values }) => options[0] !== options[1] && Object.values(values).every((value) => options.includes(value)), "The two sides need different words."),
    )
    .min(1)
    .max(50),
});

export function registerOddOneOutRoutes(app: Express) {
  const ofModel = async (req: Request, res: Response) => {
    const project = await storage.getProject(Number(req.params.id));
    if (!project) res.status(404).json({ message: "Project not found" });
    else if (project.projectType !== "instance") res.status(400).json({ message: "Only a model has elements to compare, not a metamodel." });
    else return project;
  };

  app.get("/api/projects/:id/odd-one-out", async (req, res) => {
    const project = await ofModel(req, res);
    if (project) res.json(await oddOneOutModel(project));
  });

  app.post("/api/projects/:id/odd-one-out/keep", async (req, res) => {
    try {
      const input = keepInput.parse(req.body);
      const project = await ofModel(req, res);
      if (project) res.json(await keepDistinctions(project, input.typeId, input.distinctions));
    } catch (err) {
      sendError(res, err, "The differences could not be kept.");
    }
  });
}
