/**
 * What-if (an experiment, shared/what-if.ts) over a saved model: its graph as
 * rules and Related Formulas see it, the metamodels' rules for every diagram's
 * elements and each diagram's own rules for its own. Nothing is written.
 */
import { modelRuleSchema, type ModelRule, type Project } from "@shared/schema";
import { WhatIf, type RuleScope } from "@shared/what-if";
import { storage } from "../storage";
import { projectRuleGraph, resolveMetamodel } from "./model-validation";

export async function whatIfOf(project: Project): Promise<WhatIf> {
  const [graph, metamodel, views] = await Promise.all([
    projectRuleGraph(project),
    resolveMetamodel(project),
    storage.getViews(project.id),
  ]);
  const diagrams = views.filter((view) => view.viewType !== "pattern");
  const flows = await storage.getFlows(diagrams.map((view) => view.id));
  const scopes: RuleScope[] = diagrams.map((view) => {
    const own: ModelRule[] = (Array.isArray(view.modelRules) ? view.modelRules : []).flatMap((candidate) => {
      const parsed = modelRuleSchema.safeParse(candidate);
      return parsed.success ? [parsed.data] : [];
    });
    return {
      rules: [...metamodel.modelRules, ...own],
      elementIds: (flows.get(view.id)?.nodes ?? []).map((node) => node.id),
    };
  });
  return new WhatIf(graph, scopes);
}
