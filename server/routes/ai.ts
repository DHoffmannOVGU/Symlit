import type { Express } from "express";
import { api } from "@shared/routes";
import { storage } from "../storage";
import { sendError } from "../http-guards";
import { DEFAULT_AI_REQUESTS_PER_HOUR, isHosted, type AppConfig } from "../config";
import { hourlyLimit } from "../hourly-limit";
import { GeminiMetamodelError, proposeMetamodel } from "../services/gemini-metamodel";

export function registerAiRoutes(app: Express, config: AppConfig) {
  // In a hosted edition everybody uses the key of whoever runs the server.
  const mayAsk = isHosted(config) ? hourlyLimit(config.aiRequestsPerHour ?? DEFAULT_AI_REQUESTS_PER_HOUR) : () => true;
  app.post(api.ai.proposeMetamodel.path, async (req, res) => {
    try {
      const projectId = Number(req.params.projectId);
      const viewId = Number(req.params.viewId);
      const [project, view] = await Promise.all([storage.getProject(projectId), storage.getView(viewId)]);
      if (!project || !view || view.projectId !== projectId) return res.status(404).json({ message: "Metamodel diagram not found" });
      if (!config.features.ai) return res.status(503).json({ message: "AI modeling is not configured. Set GEMINI_API_KEY on the server." });
      if (project.projectType !== "metamodel") return res.status(400).json({ message: "AI metamodeling is currently available only in metamodel projects" });
      const input = api.ai.proposeMetamodel.input.parse(req.body);
      if (!mayAsk(req.ip)) return res.status(429).json({ message: "Too many requests to the AI assistant from this address. Please try again in an hour." });
      res.json(await proposeMetamodel(input));
    } catch (error) {
      // Gemini's own failures keep their 5xx status and message: they say what to fix.
      if (error instanceof GeminiMetamodelError) return res.status(error.status).json({ message: error.message });
      sendError(res, error, "Failed to create an AI metamodel proposal");
    }
  });
}
