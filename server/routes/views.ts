import type { Express } from "express";
import { api } from "@shared/routes";
import { storage } from "../storage";
import { sendError } from "../http-guards";
import { findConceptRelationships, findEquivalents } from "../services/equivalents";

export function registerViewRoutes(app: Express) {
  // Views
  app.get(api.views.list.path, async (req, res) => {
    const views = await storage.getViews(Number(req.params.projectId));
    res.json(views);
  });

  app.post(api.views.create.path, async (req, res) => {
    try {
      const input = api.views.create.input.parse(req.body);
      // The body has no projectId: the diagram goes into the project of the path.
      const viewData = { ...input, projectId: Number(req.params.projectId) };
      const view = await storage.createView(viewData);
      res.status(201).json(view);
    } catch (err) {
      sendError(res, err);
    }
  });

  app.get(api.views.get.path, async (req, res) => {
    const view = await storage.getView(Number(req.params.id));
    if (!view) return res.status(404).json({ message: "Diagram not found" });
    res.json(view);
  });

  app.patch(api.views.update.path, async (req, res) => {
    try {
      const id = Number(req.params.id);
      const input = api.views.update.input.parse(req.body);
      const view = await storage.updateView(id, input);
      res.json(view);
    } catch (err) {
      sendError(res, err, "Failed to update diagram");
    }
  });

  app.delete(api.views.delete.path, async (req, res) => {
    const viewId = Number(req.params.id);
    const view = await storage.getView(viewId);
    if (!view) return res.status(404).json({ message: "Diagram not found" });
    await storage.deleteView(viewId);
    res.status(204).send();
  });

  // Nodes
  app.get(api.nodes.get.path, async (req, res) => {
    const nodeId = String(req.params.nodeId);
    const node = await storage.getNodeById(nodeId);
    if (!node) return res.status(404).json({ message: "Element not found" });
    res.json(node);
  });

  app.get(api.nodes.equivalents.path, async (req, res) => {
    // The node's own project was checked by authorizeWorkspaceApi; findEquivalents
    // only looks into projects of the same user.
    res.json(await findEquivalents(String(req.params.nodeId), req.workspaceUser!.id));
  });

  app.get(api.nodes.relationships.path, async (req, res) => {
    res.json(await findConceptRelationships(String(req.params.nodeId), req.workspaceUser!.id));
  });
}
