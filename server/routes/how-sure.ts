/**
 * EXPERIMENT (creative experiment 8): how sure is this number. Reads only; a
 * POST because what was said about the guesses comes with the question. Both
 * routes start with /api/projects/:id, so they are checked for ownership like
 * every project route (server/auth.ts).
 */
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { howSureInputSchema, type HowSureInput } from "@shared/how-sure";
import type { Project } from "@shared/schema";
import { howSureOf } from "../services/how-sure";
import { storage } from "../storage";

export function registerHowSureRoutes(app: Express) {
  const guarded = (answer: (project: Project, input: HowSureInput, req: Request) => Promise<unknown>) => async (req: Request, res: Response) => {
    try {
      const input = howSureInputSchema.parse(req.body ?? {});
      const project = await storage.getProject(Number(req.params.id));
      if (!project) return res.status(404).json({ message: "Project not found" });
      if (project.projectType !== "instance") return res.status(400).json({ message: "This works on a model, not on a metamodel." });
      const answered = await answer(project, input, req);
      if (answered === null) return res.status(404).json({ message: "The model has no such rule or number any more." });
      res.json(answered);
    } catch (err) {
      if (err instanceof z.ZodError) return res.status(400).json({ message: err.issues[0].message });
      console.error("How sure failed:", err);
      res.status(500).json({ message: "The model could not be worked out." });
    }
  };

  /** Every rule and calculated number that rests on guesses, and the guesses. */
  app.post(
    "/api/projects/:id/how-sure",
    guarded(async (project, input) => {
      const { howSure, viewOf } = await howSureOf(project, input);
      return { ...howSure.overview(), views: viewOf };
    }),
  );

  /** One of them, with what to ask about first: ?outcome=<id>. */
  app.post(
    "/api/projects/:id/how-sure/answer",
    guarded(async (project, input, req) => {
      const { howSure } = await howSureOf(project, input);
      return howSure.answer(String(req.query.outcome ?? ""));
    }),
  );
}
