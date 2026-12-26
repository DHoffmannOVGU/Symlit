/**
 * Guess first (an experiment, shared/guess-first.ts) over a saved model: its
 * graph as rules and Related Formulas see it, the metamodels' rules for every
 * diagram's elements and each diagram's own rules for its own. Nothing is
 * written.
 */
import { GuessFirst, type GuessScope } from "@shared/guess-first";
import { modelRuleSchema, type ModelRule, type Project } from "@shared/schema";
import { storage } from "../storage";
import { projectRuleGraph, resolveMetamodel } from "./model-validation";

export interface GuessDiagram {
  id: number;
  name: string;
  elementIds: string[];
}

export async function guessFirstOf(project: Project): Promise<{ guessFirst: GuessFirst; diagrams: GuessDiagram[] }> {
  const [graph, metamodel, views] = await Promise.all([projectRuleGraph(project), resolveMetamodel(project), storage.getViews(project.id)]);
  const shown = views.filter((view) => view.viewType !== "pattern");
  const flows = await storage.getFlows(shown.map((view) => view.id));
  const diagrams = shown.map((view) => ({ id: view.id, name: view.name, elementIds: (flows.get(view.id)?.nodes ?? []).map((node) => node.id) }));
  const scopes: GuessScope[] = shown.map((view, index) => {
    const own: ModelRule[] = (Array.isArray(view.modelRules) ? view.modelRules : []).flatMap((candidate) => {
      const parsed = modelRuleSchema.safeParse(candidate);
      return parsed.success ? [parsed.data] : [];
    });
    return { rules: [...metamodel.modelRules, ...own], elementIds: diagrams[index].elementIds };
  });
  return { guessFirst: new GuessFirst(graph, scopes), diagrams };
}
