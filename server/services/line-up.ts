/**
 * Line them up (an experiment, shared/line-up.ts): a saved model as the page
 * calculates with it in the browser. Its graph as rules and Related Formulas
 * see it, how its elements look and where they stand in their diagrams, and
 * the rules with the elements they look at. Nothing is written.
 */
import { packGraph, type LineUpModel, type Look, type RuleScope } from "@shared/line-up";
import { modelRuleSchema, type ModelRule, type Project } from "@shared/schema";
import { storage } from "../storage";
import { projectRuleGraph, resolveMetamodel } from "./model-validation";

type Style = Pick<Look, "icon" | "color">;
const text = (value: unknown) => (typeof value === "string" && value !== "" ? value : undefined);
const styleOf = (data: unknown): Style => {
  const { icon, color } = (data ?? {}) as Record<string, unknown>;
  return { icon: text(icon), color: text(color) };
};

/** The looks of the metamodels' types, by their id in a model (`mm:<metamodel>:<element>`). */
async function typeStyles(typeIds: string[]): Promise<Map<string, Style>> {
  const metamodels = new Set(typeIds.flatMap((id) => /^mm:(\d+):/.exec(id)?.[1] ?? []).map(Number));
  const styles = new Map<string, Style>();
  for (const metamodelId of Array.from(metamodels)) {
    const views = await storage.getViews(metamodelId);
    const flows = await storage.getFlows(views.map(({ id }) => id));
    flows.forEach(({ nodes }) => nodes.forEach((node) => styles.set(`mm:${metamodelId}:${node.id}`, styleOf(node.data))));
  }
  return styles;
}

export async function lineUpModelOf(project: Project): Promise<LineUpModel> {
  const [graph, metamodel, allViews] = await Promise.all([projectRuleGraph(project), resolveMetamodel(project), storage.getViews(project.id)]);
  // A pattern's elements are templates, not elements of the model.
  const views = allViews.filter((view) => view.viewType !== "pattern");
  const flows = await storage.getFlows(views.map((view) => view.id));
  const styles = await typeStyles(graph.elements.map(({ typeId }) => typeId ?? ""));

  const looks: Record<string, Look> = {};
  // An element that several diagrams show is taken from the one that shows most.
  const bySize = [...views].sort((a, b) => (flows.get(b.id)?.nodes.length ?? 0) - (flows.get(a.id)?.nodes.length ?? 0));
  for (const view of bySize) {
    const nodes = new Map((flows.get(view.id)?.nodes ?? []).map((node) => [node.id, node]));
    nodes.forEach((node) => {
      if (looks[node.id]) return;
      let { x, y } = node.position;
      const above = new Set([node.id]);
      for (let parent = nodes.get(node.parentId ?? ""); parent && !above.has(parent.id); parent = nodes.get(parent.parentId ?? "")) {
        above.add(parent.id);
        x += parent.position.x;
        y += parent.position.y;
      }
      const own = styleOf(node.data);
      const type = styles.get((node.data as { typeId?: string } | null)?.typeId ?? "");
      looks[node.id] = { icon: own.icon ?? type?.icon, color: own.color ?? type?.color, viewId: view.id, x, y };
    });
  }

  const scopes: RuleScope[] = views.map((view) => {
    const own: ModelRule[] = (Array.isArray(view.modelRules) ? view.modelRules : []).flatMap((candidate) => {
      const parsed = modelRuleSchema.safeParse(candidate);
      return parsed.success ? [parsed.data] : [];
    });
    return { rules: [...metamodel.modelRules, ...own], elementIds: (flows.get(view.id)?.nodes ?? []).map((node) => node.id) };
  });
  const elements = graph.elements.filter(({ id }) => looks[id]);
  return { graph: packGraph({ ...graph, elements }), looks, views: views.map(({ id, name }) => ({ id, name })), scopes };
}
