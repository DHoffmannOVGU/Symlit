/*
 * Experiment: "the model asks you" (shared/interview.ts). Two routes of their
 * own, outside the shared contract. A turn reads only; keeping writes.
 * `/api/projects/:id/…` is checked for access like every project route.
 */
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { interviewAnswerSchema } from "@shared/interview";
import { sendError } from "../http-guards";
import { interviewTurn, keepInterview } from "../services/interview";
import { storage } from "../storage";

const answers = z.array(interviewAnswerSchema).max(1000);
const turnInput = z.object({ answers, about: z.string().max(300).optional() });
const keepInput = z.object({ answers, viewName: z.string().trim().min(1).max(200) });

export function registerInterviewRoutes(app: Express) {
  const ofModel = (req: Request, res: Response) =>
    storage.getProject(Number(req.params.id)).then((project) => {
      if (!project) res.status(404).json({ message: "Project not found" });
      else if (project.projectType !== "instance") res.status(400).json({ message: "Only a model can be interviewed about, not a metamodel." });
      else return project;
    });

  app.post("/api/projects/:id/interview", async (req, res) => {
    try {
      const input = turnInput.parse(req.body);
      const project = await ofModel(req, res);
      if (project) res.json(await interviewTurn(project, input.answers, input.about));
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post("/api/projects/:id/interview/keep", async (req, res) => {
    try {
      const input = keepInput.parse(req.body);
      const project = await ofModel(req, res);
      if (!project) return;
      const kept = await keepInterview(project, input.answers, input.viewName);
      if (!kept) return res.status(400).json({ message: "Nothing was said yet that the model could keep." });
      res.json(kept);
    } catch (err) {
      sendError(res, err, "The answers could not be kept. Nothing was changed.");
    }
  });
}
