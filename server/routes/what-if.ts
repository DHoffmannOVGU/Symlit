import type { Express, Request, Response } from "express";
import { z } from "zod";
import { api } from "@shared/routes";
import type { WhatIf } from "@shared/what-if";
import { whatIfOf } from "../services/what-if";
import { storage } from "../storage";

/**
 * The variants desk (an experiment): a model's rules and calculated values
 * with other values for some numbers. The model is read, never written.
 */
export function registerWhatIfRoutes(app: Express) {
  /** The model's what-if, or null after answering why there is none. */
  const load = async (req: Request, res: Response): Promise<WhatIf | null> => {
    const project = await storage.getProject(Number(req.params.id));
    if (!project) {
      res.status(404).json({ message: "Project not found" });
      return null;
    }
    if (project.projectType !== "instance") {
      res.status(400).json({ message: "The variants desk works on a model, not on a metamodel." });
      return null;
    }
    return whatIfOf(project);
  };

  const answer = (handler: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
    try {
      await handler(req, res);
    } catch (err) {
      if (err instanceof z.ZodError) return res.status(400).json({ message: err.errors[0].message });
      console.error("What-if failed:", err);
      res.status(500).json({ message: "The model could not be worked out." });
    }
  };

  app.get(
    api.projects.whatIf.path,
    answer(async (req, res) => {
      const whatIf = await load(req, res);
      if (whatIf) res.json(whatIf.desk());
    }),
  );

  app.post(
    api.projects.whatIfScenarios.path,
    answer(async (req, res) => {
      const input = api.projects.whatIfScenarios.input.parse(req.body);
      const whatIf = await load(req, res);
      if (!whatIf) return;
      res.json({
        checkIds: whatIf.checkIds,
        resultKeys: whatIf.resultKeys,
        scenarios: input.scenarios.map((overrides) => whatIf.evaluate(overrides)),
      });
    }),
  );

  app.post(
    api.projects.whatIfGrid.path,
    answer(async (req, res) => {
      const input = api.projects.whatIfGrid.input.parse(req.body);
      const whatIf = await load(req, res);
      if (whatIf) res.json(whatIf.grid(input.base, input.x, input.y, input.checkIds));
    }),
  );
}
