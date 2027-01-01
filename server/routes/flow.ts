import type { Express } from "express";
import { refreshFollowedProjects } from "../services/type-formula-follow";
import { z } from "zod";
import { api } from "@shared/routes";
import { storage } from "../storage";
import { sendError } from "../http-guards";
import { currentRevision, flowRevision } from "../services/flow-mutations";
import { renamedRelationships } from "../services/metamodel-changes";
import { recordRelationshipLinks } from "../services/relationship-links";
import { hiddenRelationshipsOf } from "../services/flow-mutations";
import { diagramIssueCounts, validateProject, validateView } from "../services/model-validation";
import { modelRuleDestinations, moveModelRule, updateModelRules } from "../services/model-rule-store";
import { layoutView } from "../services/view-layout";

export function registerFlowRoutes(app: Express) {
  // Flow
  app.get(api.flow.get.path, async (req, res) => {
    const viewId = Number(req.params.viewId);
    const view = await storage.getView(viewId);
    if (!view) return res.status(404).json({ message: "Diagram not found" });
    try {
      const flow = await storage.getFlow(viewId);
      res.json({ ...flow, revision: flowRevision(flow) });
    } catch (err) {
      if (err instanceof z.ZodError) {
        console.error("Saved flow failed validation:", err.issues[0]?.message);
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
    if (!recovery) return res.status(404).json({ message: "Diagram not found" });
    res.json(recovery);
  });

  app.post(api.projects.validate.path, async (req, res) => {
    const issues = await validateProject(Number(req.params.id));
    if (issues === null) return res.status(404).json({ message: "Project not found" });
    res.json({ issues });
  });

  app.get(api.projects.diagramIssues.path, async (req, res) => {
    const counts = await diagramIssueCounts(Number(req.params.id));
    if (counts === null) return res.status(404).json({ message: "Project not found" });
    res.json(counts);
  });

  app.patch(api.projects.updateModelRules.path, async (req, res) => {
    try {
      res.json(await updateModelRules(Number(req.params.id), api.projects.updateModelRules.input.parse(req.body)));
    } catch (err) {
      sendError(res, err, "The model rules could not be saved.");
    }
  });

  app.get(api.projects.modelRuleDestinations.path, async (req, res) => {
    try {
      res.json(await modelRuleDestinations(Number(req.params.id), String(req.params.ruleId)));
    } catch (err) {
      sendError(res, err, "The metamodels could not be read.");
    }
  });

  app.post(api.projects.moveModelRule.path, async (req, res) => {
    try {
      const { metamodelId } = api.projects.moveModelRule.input.parse(req.body);
      res.json(await moveModelRule(Number(req.params.id), String(req.params.ruleId), metamodelId));
    } catch (err) {
      sendError(res, err, "The rule could not be moved.");
    }
  });

  app.post(api.flow.validate.path, async (req, res) => {
    const viewId = Number(req.params.viewId);
    const issues = await validateView(viewId);
    if (issues === null) return res.status(404).json({ message: "Diagram not found" });
    res.json({ issues });
  });

  app.post(api.flow.sync.path, async (req, res) => {
    try {
      const viewId = Number(req.params.viewId);
      const view = await storage.getView(viewId);
      if (!view) return res.status(404).json({ message: "Diagram not found" });
      const input = api.flow.sync.input.parse(req.body);
      // Renaming a metamodel relationship renames the model relationships made from it. Those
      // that do not record it yet (imported since the server started) are linked first, while
      // the old name still fits them.
      const project = await storage.getProject(view.projectId);
      if (project?.projectType === "metamodel") {
        const stored = await storage.getFlow(viewId);
        if (renamedRelationships(stored.edges, input.edges).size > 0) await recordRelationshipLinks(project.userId);
      }
      const { revision, relabeled, followed } = await storage.syncFlow(viewId, input.nodes, input.edges, {
        baseRevision: input.baseRevision,
      });
      // Elements that took over a type's changed formula or unit get their values recalculated (#280).
      const followedTypeChanges = followed.size > 0 ? await refreshFollowedProjects(followed) : 0;
      res.json({ success: true, revision, relabeled, followedTypeChanges });
    } catch (err) {
      sendError(res, err, "The diagram could not be saved. Nothing was changed.");
    }
  });

  app.post(api.flow.layout.path, async (req, res) => {
    try {
      const input = api.flow.layout.input.parse(req.body ?? {});
      const result = await layoutView(Number(req.params.viewId), input);
      if (!result) return res.status(404).json({ message: "Diagram not found" });
      res.json(result);
    } catch (err) {
      if (err instanceof z.ZodError) {
        // Layout options are nested, so the message says which one is wrong.
        const issue = err.issues[0];
        return res.status(400).json({ message: issue.path.length > 0 ? `${issue.path.join(".")}: ${issue.message}` : issue.message });
      }
      sendError(res, err, "The diagram could not be laid out. Nothing was changed.");
    }
  });

  app.get(api.flow.hiddenRelationships.path, async (req, res) => {
    const nodeId = typeof req.query.nodeId === "string" && req.query.nodeId ? req.query.nodeId : undefined;
    const relationships = await hiddenRelationshipsOf(Number(req.params.viewId), nodeId);
    if (!relationships) return res.status(404).json({ message: "Diagram not found" });
    res.json({ relationships });
  });

  app.post(api.flow.insertNode.path, async (req, res) => {
    try {
      const viewId = Number(req.params.viewId);
      const nodeId = String(req.params.nodeId);
      const input = api.flow.insertNode.input.parse(req.body);
      const revisionBefore = await currentRevision(viewId);
      const along = await storage.insertNodeIntoView(viewId, nodeId, input.position);
      res.json({ success: true, revisionBefore, revision: await currentRevision(viewId), ...along });
    } catch (err) {
      sendError(res, err);
    }
  });
}
