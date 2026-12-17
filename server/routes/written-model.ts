/*
 * Experiment: a model written as sentences. Two routes of their own, outside
 * the shared contract: what the page reads a text with, and adding a text.
 * `/api/projects/:id/…` is checked for access like every project route.
 */
import type { Express } from "express";
import { z } from "zod";
import { sendError } from "../http-guards";
import { addWrittenText, writtenContext } from "../services/written-model";

const addInput = z.object({
  text: z.string().max(200_000),
  viewId: z.number().int().positive().optional(),
  viewName: z.string().max(200).optional(),
});

export function registerWrittenModelRoutes(app: Express) {
  app.get("/api/projects/:id/written/vocabulary", async (req, res) => {
    try {
      const context = await writtenContext(Number(req.params.id));
      if (!context) return res.status(404).json({ message: "Project not found" });
      res.json({ vocabulary: context.vocabulary, views: context.views });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post("/api/projects/:id/written", async (req, res) => {
    try {
      const input = addInput.parse(req.body);
      const result = await addWrittenText(Number(req.params.id), input.text, { viewId: input.viewId, viewName: input.viewName });
      if (!result) return res.status(404).json({ message: "Project not found" });
      if ("error" in result) return res.status(400).json({ message: result.error });
      res.json(result);
    } catch (err) {
      sendError(res, err, "The text could not be added. Nothing was changed.");
    }
  });
}
