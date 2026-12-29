/**
 * EXPERIMENT (creative experiment 12): guess first. Reads only; the second is
 * a POST because the guess comes with it. Both routes start with
 * /api/projects/:id, so they are checked for ownership like every project
 * route (server/auth.ts).
 */
import type { Express, Request, Response } from "express";
import { z } from "zod";
import type { Project } from "@shared/schema";
import { guessFirstOf } from "../services/guess-first";
import { storage } from "../storage";

const guessSchema = z.object({ elementId: z.string(), attributeId: z.string(), guess: z.number().finite().positive() });

export function registerGuessFirstRoutes(app: Express) {
  const guarded = (answer: (project: Project, req: Request) => Promise<unknown>) => async (req: Request, res: Response) => {
    try {
      const project = await storage.getProject(Number(req.params.id));
      if (!project) return res.status(404).json({ message: "Project not found" });
      if (project.projectType !== "instance") return res.status(400).json({ message: "This works on a model, not on a metamodel." });
      const answered = await answer(project, req);
      if (answered === null) return res.status(404).json({ message: "The model has no such calculated number any more." });
      res.json(answered);
    } catch (err) {
      if (err instanceof z.ZodError) return res.status(400).json({ message: err.issues[0].message });
      console.error("Guess first failed:", err);
      res.status(500).json({ message: "The model could not be worked out." });
    }
  };

  /** The numbers worth a guess, without their values. */
  app.get(
    "/api/projects/:id/guess-first",
    guarded(async (project) => {
      const { guessFirst, diagrams } = await guessFirstOf(project);
      return { questions: guessFirst.questions(), diagrams };
    }),
  );

  /** What the model says, and what would have to be true for the guess to be right. */
  app.post(
    "/api/projects/:id/guess-first",
    guarded(async (project, req) => {
      const { elementId, attributeId, guess } = guessSchema.parse(req.body);
      const { guessFirst } = await guessFirstOf(project);
      return guessFirst.argue(elementId, attributeId, guess);
    }),
  );
}
