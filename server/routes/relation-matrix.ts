/**
 * EXPERIMENT (creative experiment 7): who relates to whom, as a matrix.
 * Read only. The route starts with /api/projects/:id, so it is checked for
 * ownership like every project route (server/auth.ts). The matrix itself is
 * worked out in the browser (shared/relation-matrix.ts), so that changing its
 * order asks nothing of the server.
 */
import type { Express } from "express";
import { graphFromFlows } from "@shared/related-formula";
import { storage } from "../storage";

export function registerRelationMatrixRoutes(app: Express) {
  /** A project's elements (with the diagrams each is drawn in), its relationships and its diagrams. */
  app.get("/api/projects/:id/matrix", async (req, res) => {
    try {
      const data = await storage.getProjectExportData(Number(req.params.id));
      // A pattern's elements are a template, not part of the model.
      const views = data.views.filter((view) => view.viewType !== "pattern");
      const graph = graphFromFlows(views);
      const drawnIn = new Map<string, number[]>();
      for (const view of views) for (const node of view.nodes) drawnIn.set(node.id, [...(drawnIn.get(node.id) ?? []), view.id]);
      res.json({
        elements: graph.elements.map((element) => ({ id: element.id, name: element.name, type: element.type, views: drawnIn.get(element.id) ?? [] })),
        relationships: graph.relationships.map((relationship) => ({ source: relationship.source, target: relationship.target, name: relationship.name })),
        views: views.map((view) => ({ id: view.id, name: view.name })),
      });
    } catch (err) {
      if (err instanceof Error && err.message === "Project not found") return res.status(404).json({ message: "Project not found" });
      console.error("Failed to read the project for its matrix:", err);
      res.status(500).json({ message: "The project could not be read." });
    }
  });
}
