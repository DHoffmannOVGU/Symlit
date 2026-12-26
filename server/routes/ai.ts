import type { Express } from "express";
import { api } from "@shared/routes";
import { storage } from "../storage";
import { sendError } from "../http-guards";
import type { AppConfig } from "../config";
import { GeminiMetamodelError, proposeMetamodel } from "../services/gemini-metamodel";

export function registerAiRoutes(app: Express, config: AppConfig) {
  app.post(api.ai.proposeMetamodel.path, async (req, res) => {
    try {
      const projectId = Number(req.params.projectId);
      const viewId = Number(req.params.viewId);
      const [project, view] = await Promise.all([storage.getProject(projectId), storage.getView(viewId)]);
      if (!project || !view || view.projectId !== projectId) return res.status(404).json({ message: "Metamodel diagram not found" });
      if (!config.features.ai) return res.status(503).json({ message: "AI modeling is not configured. Set GEMINI_API_KEY on the server." });
      if (project.projectType !== "metamodel") return res.status(400).json({ message: "AI metamodeling is currently available only in metamodel projects" });
      const input = api.ai.proposeMetamodel.input.parse(req.body);
      res.json(await proposeMetamodel(input));
    } catch (error) {
      // Gemini's own failures keep their 5xx status and message: they say what to fix.
      if (error instanceof GeminiMetamodelError) return res.status(error.status).json({ message: error.message });
      sendError(res, error, "Failed to create an AI metamodel proposal");
    }
  });
}
