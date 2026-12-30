import type { Express } from "express";
import { api } from "@shared/routes";
import { sendError } from "../http-guards";
import {
  createEmptyPattern,
  createPattern,
  instantiatePattern,
  listPatterns,
  addCompanion,
  listCompanions,
  reviewPatternUpdate,
} from "../services/patterns";

export function registerPatternRoutes(app: Express) {
  app.get(api.patterns.list.path, async (req, res) => {
    res.json(await listPatterns(Number(req.params.projectId)));
  });

  app.post(api.patterns.create.path, async (req, res) => {
    try {
      const input = api.patterns.create.input.parse(req.body);
      const origins = await createPattern(Number(req.params.projectId), input);
      res.status(201).json({ success: true, origins });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post(api.patterns.createEmpty.path, async (req, res) => {
    try {
      const input = api.patterns.createEmpty.input.parse(req.body);
      res.status(201).json(await createEmptyPattern(Number(req.params.projectId), input));
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post(api.flow.instantiatePattern.path, async (req, res) => {
    try {
      const input = api.flow.instantiatePattern.input.parse(req.body);
      res.json(
        await instantiatePattern(
          Number(req.params.viewId),
          Number(req.params.patternId),
          input.position,
          input.name,
          { bindings: input.bindings, anchor: input.anchor, configuration: input.configuration, values: input.values },
        ),
      );
    } catch (err) {
      sendError(res, err);
    }
  });

  app.get(api.patterns.companions.path, async (req, res) => {
    try {
      res.json(await listCompanions(Number(req.params.projectId)));
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post(api.patterns.addCompanion.path, async (req, res) => {
    try {
      const input = api.patterns.addCompanion.input.parse(req.body);
      res.status(201).json(await addCompanion(String(req.params.nodeId), Number(req.params.patternId), input.diagram));
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post(api.flow.reviewPatternUpdate.path, async (req, res) => {
    try {
      const input = api.flow.reviewPatternUpdate.input.parse(req.body);
      res.json(await reviewPatternUpdate(Number(req.params.viewId), Number(req.params.patternId), input));
    } catch (err) {
      sendError(res, err);
    }
  });
}
