/**
 * How sure is this number (an experiment, shared/how-sure.ts) over a saved
 * model: its graph as rules and Related Formulas see it, the metamodels' rules
 * for every diagram's elements and each diagram's own rules for its own.
 * Nothing is written.
 */
import { HowSure, type HowSureInput, type SureScope } from "@shared/how-sure";
import { modelRuleSchema, type ModelRule, type Project } from "@shared/schema";
import { storage } from "../storage";
import { projectRuleGraph, resolveMetamodel } from "./model-validation";

export async function howSureOf(project: Project, input: HowSureInput): Promise<{ howSure: HowSure; viewOf: Record<string, number> }> {
  const [graph, metamodel, views] = await Promise.all([projectRuleGraph(project), resolveMetamodel(project), storage.getViews(project.id)]);
  const diagrams = views.filter((view) => view.viewType !== "pattern");
  const flows = await storage.getFlows(diagrams.map((view) => view.id));
  const viewOf: Record<string, number> = {};
  const scopes: SureScope[] = diagrams.map((view) => {
    const own: ModelRule[] = (Array.isArray(view.modelRules) ? view.modelRules : []).flatMap((candidate) => {
      const parsed = modelRuleSchema.safeParse(candidate);
      return parsed.success ? [parsed.data] : [];
    });
    const elementIds = (flows.get(view.id)?.nodes ?? []).map((node) => node.id);
    for (const id of elementIds) viewOf[id] ??= view.id;
    return { rules: [...metamodel.modelRules, ...own], elementIds };
  });
  return { howSure: new HowSure(graph, scopes, input), viewOf };
}
