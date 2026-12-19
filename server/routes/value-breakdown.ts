/**
 * EXPERIMENT (creative experiment 5): where a calculated number comes from.
 * Read only. Both routes start with /api/projects/:id, so they are checked for
 * ownership like every project route (server/auth.ts).
 */
import type { Express } from "express";
import { graphFromFlows, linkRelationships, RelatedCalculator } from "@shared/related-formula";
import { ValueBreakdown } from "@shared/value-breakdown";
import { metamodelKnowledge } from "../services/relationship-links";
import { storage } from "../storage";

async function breakdownOf(projectId: number) {
  const data = await storage.getProjectExportData(projectId);
  const graph = graphFromFlows(data.views);
  const referenced = (data.project.referencedMetamodels as number[] | null) ?? [];
  const knowledge = data.project.projectType === "instance" ? await metamodelKnowledge(referenced) : null;
  const calculator = new RelatedCalculator(
    knowledge ? linkRelationships(graph, knowledge.relations, knowledge.parentMap, knowledge.typeNames, knowledge.sameAs) : graph,
  );
  // The first diagram an element is drawn in, to open it from the page.
  const viewOf = new Map<string, number>();
  for (const view of data.views) for (const node of view.nodes) if (!viewOf.has(node.id)) viewOf.set(node.id, view.id);
  return { project: data.project, graph, breakdown: new ValueBreakdown(calculator), viewOf };
}

export function registerValueBreakdownRoutes(app: Express) {
  const guarded = (read: (projectId: number, query: Record<string, unknown>) => Promise<unknown>) =>
    async (req: { params: { id: string }; query: Record<string, unknown> }, res: { status: (code: number) => { json: (body: unknown) => void }; json: (body: unknown) => void }) => {
      try {
        res.json(await read(Number(req.params.id), req.query));
      } catch (err) {
        if (err instanceof Error && err.message === "Project not found") return res.status(404).json({ message: "Project not found" });
        console.error("Failed to take a value apart:", err);
        res.status(500).json({ message: "The value could not be taken apart." });
      }
    };

  /** The calculated numbers of a project that rest on at least two entered ones. */
  app.get(
    "/api/projects/:id/breakdowns",
    guarded(async (projectId) => {
      const { project, graph, breakdown } = await breakdownOf(projectId);
      return { project: { id: project.id, name: project.name }, candidates: breakdown.candidates(graph.elements) };
    }),
  );

  /** One calculated number taken apart: ?element=<id>&attribute=<id>. */
  app.get(
    "/api/projects/:id/breakdown",
    guarded(async (projectId, query) => {
      const { breakdown, viewOf } = await breakdownOf(projectId);
      const part = breakdown.of(String(query.element ?? ""), String(query.attribute ?? ""));
      return { part, views: Object.fromEntries(viewOf) };
    }),
  );
}
