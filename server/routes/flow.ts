import type { Express } from "express";
import { z } from "zod";
import { api } from "@shared/routes";
import { storage } from "../storage";
import {
  currentRevision,
  FlowConflictError,
  flowRevision,
  RelationshipIdTakenError,
  renamedRelationships,
} from "../services/flow-mutations";
import { recordRelationshipLinks } from "../services/relationship-links";
import { hiddenRelationshipsOf } from "../services/flow-mutations";
import { validateProject, validateView } from "../services/model-validation";
import { layoutView } from "../services/view-layout";

export function registerFlowRoutes(app: Express) {
  // Flow
  app.get(api.flow.get.path, async (req, res) => {
    const viewId = Number(req.params.viewId);
    const view = await storage.getView(viewId);
    if (!view) return res.status(404).json({ message: "View not found" });
    try {
      const flow = await storage.getFlow(viewId);
      res.json({ ...flow, revision: flowRevision(flow) });
    } catch (err) {
      if (err instanceof z.ZodError) {
        console.error("Saved flow failed validation:", err.errors[0]?.message);
        return res.status(422).json({
          message:
            "This diagram contains invalid saved data and cannot be shown as it is.",
        });
      }
      throw err;
    }
  });

  app.get(api.flow.recovery.path, async (req, res) => {
    const viewId = Number(req.params.viewId);
    const recovery = await storage.getFlowRecovery(viewId);
    if (!recovery) return res.status(404).json({ message: "View not found" });
    res.json(recovery);
  });

  app.post(api.projects.validate.path, async (req, res) => {
    const issues = await validateProject(Number(req.params.id));
    if (issues === null) return res.status(404).json({ message: "Project not found" });
    res.json({ issues });
  });

  app.post(api.flow.validate.path, async (req, res) => {
    const viewId = Number(req.params.viewId);
    const issues = await validateView(viewId);
    if (issues === null) return res.status(404).json({ message: "View not found" });
    res.json({ issues });
  });

  app.post(api.flow.sync.path, async (req, res) => {
    try {
      const viewId = Number(req.params.viewId);
      const view = await storage.getView(viewId);
      if (!view) return res.status(404).json({ message: "View not found" });
      const input = api.flow.sync.input.parse(req.body);
      // Renaming a metamodel relationship renames the model relationships made from it. Those
      // that do not record it yet (imported since the server started) are linked first, while
      // the old name still fits them.
      const project = await storage.getProject(view.projectId);
      if (project?.projectType === "metamodel") {
        const stored = await storage.getFlow(viewId);
        if (renamedRelationships(stored.edges, input.edges).size > 0) await recordRelationshipLinks();
      }
      const { revision, relabeled } = await storage.syncFlow(viewId, input.nodes, input.edges, {
        baseRevision: input.baseRevision,
      });
      res.json({ success: true, revision, relabeled });
    } catch (err) {
      if (err instanceof z.ZodError) {
        res.status(400).json({ message: err.errors[0].message });
      } else if (err instanceof FlowConflictError) {
        res.status(409).json({ message: err.message });
      } else if (err instanceof RelationshipIdTakenError) {
        res.status(400).json({ message: err.message });
      } else if (err instanceof Error && err.message === "Referenced node does not belong to an allowed metamodel") {
        res.status(400).json({
          message: "The diagram contains an element of a project this one does not reference.",
        });
      } else {
        // Details (constraint and table names) stay in the server log.
        console.error("Flow sync error:", err);
        res.status(500).json({ message: "The diagram could not be saved. Nothing was changed." });
      }
    }
  });

  app.post(api.flow.layout.path, async (req, res) => {
    try {
      const input = api.flow.layout.input.parse(req.body ?? {});
      const result = await layoutView(Number(req.params.viewId), input);
      if (!result) return res.status(404).json({ message: "View not found" });
      res.json(result);
    } catch (err) {
      if (err instanceof z.ZodError) {
        const issue = err.errors[0];
        res.status(400).json({ message: issue.path.length > 0 ? `${issue.path.join(".")}: ${issue.message}` : issue.message });
      } else if (err instanceof FlowConflictError) {
        res.status(409).json({ message: err.message });
      } else {
        console.error("Layout error:", err);
        res.status(500).json({ message: "The diagram could not be laid out. Nothing was changed." });
      }
    }
  });

  app.get(api.flow.hiddenRelationships.path, async (req, res) => {
    const nodeId = typeof req.query.nodeId === "string" && req.query.nodeId ? req.query.nodeId : undefined;
    const relationships = await hiddenRelationshipsOf(Number(req.params.viewId), nodeId);
    if (!relationships) return res.status(404).json({ message: "View not found" });
    res.json({ relationships });
  });

  app.post(api.flow.insertNode.path, async (req, res) => {
    try {
      const viewId = Number(req.params.viewId);
      const nodeId = String(req.params.nodeId);
      const input = api.flow.insertNode.input.parse(req.body);
      const revisionBefore = await currentRevision(viewId);
      await storage.insertNodeIntoView(viewId, nodeId, input.position);
      res.json({ success: true, revisionBefore, revision: await currentRevision(viewId) });
    } catch (err) {
      if (err instanceof z.ZodError) {
        res.status(400).json({ message: err.errors[0].message });
      } else if (err instanceof Error && err.message.includes("not found")) {
        res.status(404).json({ message: err.message });
      } else if (err instanceof Error && err.message.includes("referenced metamodel")) {
        res.status(400).json({ message: err.message });
      } else {
        throw err;
      }
    }
  });


}
