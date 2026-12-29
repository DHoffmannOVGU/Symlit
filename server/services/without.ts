/**
 * "Take it away" (an experiment, shared/without.ts) over a saved model: all
 * its diagrams, its own rules and those of its metamodels. Nothing is written.
 */
import { readBalanceSpaces } from "@shared/balance-spaces";
import { graphFromFlows, linkRelationships } from "@shared/related-formula";
import { modelRuleSchema, type ModelRule, type Project } from "@shared/schema";
import { fallWithout, tryEach, type WithoutModel } from "@shared/without";
import { storage } from "../storage";
import { resolveMetamodel } from "./model-validation";
import { metamodelKnowledge } from "./relationship-links";

/** Trying every element stops after this long. */
const TRY_FOR_MS = 12_000;

export async function modelWithout(project: Project, out: string[]) {
  const [knowledge, metamodel, data] = await Promise.all([
    metamodelKnowledge((project.referencedMetamodels as number[] | null) ?? []),
    resolveMetamodel(project),
    storage.getProjectExportData(project.id),
  ]);
  // A pattern's elements are a template, not part of the model.
  const views = data.views.filter((view) => view.viewType !== "pattern");
  const rulesOf = (modelRules: unknown): ModelRule[] => [
    ...metamodel.modelRules,
    ...(Array.isArray(modelRules) ? modelRules : []).flatMap((candidate) => {
      const parsed = modelRuleSchema.safeParse(candidate);
      return parsed.success ? [parsed.data] : [];
    }),
  ];
  const spaces = readBalanceSpaces(project.balanceSpaces);
  const model: WithoutModel = {
    graph: linkRelationships({ ...graphFromFlows(views), spaces }, knowledge.relations, knowledge.parentMap, knowledge.typeNames, knowledge.sameAs, knowledge.lists),
    diagrams: views.map((view) => ({ id: view.id, nodes: view.nodes, edges: view.edges, rules: rulesOf(view.modelRules) })),
  };
  const known = new Set(model.graph.elements.map((element) => element.id));
  const gone = new Set(out.filter((id) => known.has(id)));
  return {
    elements: model.graph.elements.map((element) => ({ id: element.id, name: element.name.trim() || "(no name)", type: element.type })),
    diagrams: views.map((view) => ({ id: view.id, name: view.name, elementIds: view.nodes.map((node) => node.id) })),
    fall: gone.size > 0 ? fallWithout(model, gone) : null,
    ...tryEach(model, gone, TRY_FOR_MS),
  };
}
export type ModelWithout = Awaited<ReturnType<typeof modelWithout>>;
