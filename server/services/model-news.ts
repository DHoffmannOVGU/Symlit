/**
 * The model's front page (an experiment, shared/model-news.ts) over a saved
 * model: as it was after a step of its timeline, and as it is now. Metamodels
 * and balance spaces are taken as they are now for both, since the timeline
 * does not record them. Nothing is written.
 */
import { readBalanceSpaces } from "@shared/balance-spaces";
import { modelNews, type ModelNews, type NewsDiagram } from "@shared/model-news";
import { graphFromFlows, linkRelationships } from "@shared/related-formula";
import { modelRuleSchema, type ModelRule, type Project } from "@shared/schema";
import { storage } from "../storage";
import { resolveMetamodel } from "./model-validation";
import { metamodelKnowledge } from "./relationship-links";
import { timelineFlowsAt } from "./timeline";

export async function modelNewsOf(project: Project, sinceStep: number): Promise<ModelNews> {
  const [knowledge, metamodel, { flows: earlier }, views] = await Promise.all([
    metamodelKnowledge((project.referencedMetamodels as number[] | null) ?? []),
    resolveMetamodel(project),
    timelineFlowsAt(project.id, sinceStep),
    storage.getViews(project.id),
  ]);
  const diagrams = views.filter((view) => view.viewType !== "pattern");
  const flows = await storage.getFlows(diagrams.map((view) => view.id));
  const rulesOf = (modelRules: unknown): ModelRule[] => [
    ...metamodel.modelRules,
    ...(Array.isArray(modelRules) ? modelRules : []).flatMap((candidate) => {
      const parsed = modelRuleSchema.safeParse(candidate);
      return parsed.success ? [parsed.data] : [];
    }),
  ];
  const spaces = readBalanceSpaces(project.balanceSpaces);
  const link = (moment: NewsDiagram[]) =>
    linkRelationships({ ...graphFromFlows(moment), spaces }, knowledge.relations, knowledge.parentMap, knowledge.typeNames, knowledge.sameAs, knowledge.lists);
  return modelNews(
    earlier.map(({ modelRules, ...diagram }) => ({ ...diagram, rules: rulesOf(modelRules) })),
    diagrams.map((view) => ({ id: view.id, name: view.name, nodes: [], edges: [], ...flows.get(view.id), rules: rulesOf(view.modelRules) })),
    link,
  );
}
