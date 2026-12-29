/**
 * The elements talk (an experiment, shared/elements-talk.ts): a saved model as
 * the page calculates with it in the browser. Its graph as rules and Related
 * Formulas see it, how its elements look, its diagrams, and the rules with the
 * elements they look at. Nothing is written.
 */
import { packGraph, type RuleScope, type TalkModel } from "@shared/elements-talk";
import { modelRuleSchema, type ModelRule, type Project } from "@shared/schema";
import { storage } from "../storage";
import { projectRuleGraph, resolveMetamodel } from "./model-validation";

type Look = TalkModel["looks"][string];
const text = (value: unknown) => (typeof value === "string" && value !== "" ? value : undefined);
const lookOf = (data: unknown): Look => {
  const { icon, color } = (data ?? {}) as Record<string, unknown>;
  return { icon: text(icon), color: text(color) };
};

/** The looks of the metamodels' types, by their id in a model (`mm:<metamodel>:<element>`). */
async function typeLooks(typeIds: string[]): Promise<Map<string, Look>> {
  const metamodels = new Set(typeIds.flatMap((id) => /^mm:(\d+):/.exec(id)?.[1] ?? []).map(Number));
  const looks = new Map<string, Look>();
  for (const metamodelId of Array.from(metamodels)) {
    const views = await storage.getViews(metamodelId);
    const flows = await storage.getFlows(views.map(({ id }) => id));
    flows.forEach(({ nodes }) => nodes.forEach((node) => looks.set(`mm:${metamodelId}:${node.id}`, lookOf(node.data))));
  }
  return looks;
}

export async function talkModelOf(project: Project): Promise<TalkModel> {
  const [graph, metamodel, allViews] = await Promise.all([projectRuleGraph(project), resolveMetamodel(project), storage.getViews(project.id)]);
  // A pattern's elements are templates, not elements of the model.
  const views = allViews.filter((view) => view.viewType !== "pattern");
  const flows = await storage.getFlows(views.map((view) => view.id));
  const types = await typeLooks(graph.elements.map(({ typeId }) => typeId ?? ""));

  const looks: TalkModel["looks"] = {};
  const diagrams: TalkModel["diagrams"] = [];
  const scopes: RuleScope[] = [];
  for (const view of views) {
    const nodes = flows.get(view.id)?.nodes ?? [];
    const elementIds = nodes.map((node) => node.id);
    for (const node of nodes) {
      if (looks[node.id]) continue;
      const own = lookOf(node.data);
      const type = types.get((node.data as { typeId?: string } | null)?.typeId ?? "");
      looks[node.id] = { icon: own.icon ?? type?.icon, color: own.color ?? type?.color };
    }
    const own: ModelRule[] = (Array.isArray(view.modelRules) ? view.modelRules : []).flatMap((candidate) => {
      const parsed = modelRuleSchema.safeParse(candidate);
      return parsed.success ? [parsed.data] : [];
    });
    scopes.push({ rules: [...metamodel.modelRules, ...own], elementIds });
    diagrams.push({ id: view.id, name: view.name, elementIds });
  }
  const elements = graph.elements.filter(({ id }) => looks[id]);
  return { graph: packGraph({ ...graph, elements }), looks, diagrams, scopes };
}
