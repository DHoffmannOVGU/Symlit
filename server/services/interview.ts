/*
 * Experiment: the server side of "the model asks you" (shared/interview.ts).
 * It gathers what the metamodels allow and what the model holds, works out
 * the model as it would be with the answers (nothing is written for that),
 * and, when told to, keeps the answers as a new diagram.
 */
import { readBalanceSpaces } from "@shared/balance-spaces";
import type { FlowEdgeInput, SyncFlowNodeInput } from "@shared/flow-inputs";
import {
  applyAnswers,
  kindTest,
  questionsFor,
  valueKey,
  WORTH_ASKING,
  type Applied,
  type InterviewAnswer,
  type InterviewAttribute,
  type InterviewMetamodel,
  type InterviewModel,
  type InterviewQuestion,
} from "@shared/interview";
import { isMagicNodeType, isTypeLevelRelationType } from "@shared/metamodel-setup";
import { evaluateModelRuleResults } from "@shared/model-rules";
import { parseRelationshipMultiplicity } from "@shared/multiplicity";
import { graphFromFlows, isCalculatedAttribute, linkRelationships, RelatedCalculator, type FlowLike } from "@shared/related-formula";
import { modelRuleSchema, type ModelRule, type Project } from "@shared/schema";
import { storage } from "../storage";
import { resolveMetamodel } from "./model-validation";
import { metamodelKnowledge } from "./relationship-links";
import { layoutDiagram, layoutView } from "./view-layout";

type Raw = Record<string, unknown>;
type StoredNode = FlowLike["nodes"][number] & { projectId?: number | null };
const recordOf = (value: unknown): Raw => (value && typeof value === "object" && !Array.isArray(value) ? (value as Raw) : {});
const textOf = (value: unknown) => (typeof value === "string" ? value : "");
const lower = (text: string) => text.trim().toLowerCase();
const rawAttributes = (data: unknown): Raw[] => {
  const attributes = recordOf(data).attributes;
  return Array.isArray(attributes) ? attributes.filter((entry): entry is Raw => !!entry && typeof entry === "object") : [];
};
const asked = (attribute: Raw): InterviewAttribute => ({
  ...(typeof attribute.id === "string" ? { id: attribute.id } : {}),
  name: textOf(attribute.name),
  ...(typeof attribute.type === "string" ? { type: attribute.type } : {}),
  ...(typeof attribute.unit === "string" && attribute.unit ? { unit: attribute.unit } : {}),
  ...(attribute.value != null ? { value: attribute.value } : {}),
  ...(Array.isArray(attribute.options) ? { options: attribute.options.map(String) } : {}),
  ...(typeof attribute.per === "string" && attribute.per ? { per: attribute.per } : {}),
});

/** The settings of an element's look that an element takes from its type (client/src/lib/element-style.ts). */
const STYLE_KEYS = ["icon", "color", "borderWidth", "borderStyle", "shape", "fill", "showTypeLabel", "descriptionOnCard"];
/** Trying what an empty value is needed for stops after this many values, or this long. */
const MOST_TRIED = 60;
const TRY_FOR_MS = 500;
/** Neighbours of the element in question that the picture shows. */
const MOST_NEIGHBOURS = 5;
/** Elements to choose from that are sent with a question. */
const MOST_CANDIDATES = 200;
export const GAP_ID = "the-gap";

interface Context {
  project: Project;
  metamodel: InterviewMetamodel;
  model: InterviewModel;
  /** A type's look and its attributes as stored (with those it inherits), by type id. */
  typeData: Map<string, { style: Raw; attributes: Raw[] }>;
  relationAttributes: Map<string, Raw[]>;
  stored: Map<string, StoredNode>;
  diagrams: FlowLike[];
  metamodelRules: ModelRule[];
  diagramRules: ModelRule[];
  link: (diagrams: FlowLike[]) => ReturnType<typeof linkRelationships>;
}

async function readMetamodels(project: Project) {
  const types = new Map<string, { id: string; label: string; abstract: boolean; own: Raw[]; style: Raw }>();
  const parents = new Map<string, Set<string>>();
  const addParent = (child: string, parent: string) => {
    if (child !== parent) parents.set(child, (parents.get(child) ?? new Set()).add(parent));
  };
  const relations = new Map<string, InterviewMetamodel["relations"][number]>();
  const relationAttributes = new Map<string, Raw[]>();
  const queue = [...((project.referencedMetamodels as number[] | null) ?? [])];
  const seenMetamodels = new Set<number>();
  while (queue.length > 0) {
    const metamodelId = queue.shift()!;
    if (seenMetamodels.has(metamodelId)) continue;
    seenMetamodels.add(metamodelId);
    const metamodel = await storage.getProject(metamodelId);
    if (!metamodel) continue;
    queue.push(...((metamodel.referencedMetamodels as number[] | null) ?? []));
    const views = (await storage.getViews(metamodelId)).filter((view) => view.viewType !== "pattern");
    const flows = await storage.getFlows(views.map((view) => view.id));
    for (const view of views) {
      const flow = flows.get(view.id)!;
      const idOf = new Map<string, string>();
      for (const node of flow.nodes) {
        if (!isMagicNodeType(node.type)) continue;
        // A type shown from a metamodel this one builds on belongs to that one.
        const owner = typeof node.projectId === "number" ? node.projectId : metamodelId;
        const id = `mm:${owner}:${node.id}`;
        idOf.set(node.id, id);
        const data = recordOf(node.data);
        const label = textOf(data.label).trim();
        if (!label) continue;
        if (typeof data.typeId === "string" && data.typeId) addParent(id, `mm:${owner}:${data.typeId}`);
        if (types.has(id)) continue;
        types.set(id, {
          id,
          label,
          abstract: data.abstract === true,
          own: rawAttributes(data),
          style: Object.fromEntries(STYLE_KEYS.filter((key) => data[key] !== undefined).map((key) => [key, data[key]])),
        });
      }
      for (const edge of flow.edges) {
        const source = idOf.get(edge.source);
        const target = idOf.get(edge.target);
        if (!source || !target) continue;
        const kind = edge.edgeType || "association";
        if (kind === "generalization") addParent(source, target);
        if (isTypeLevelRelationType(kind) || relations.has(edge.id)) continue;
        const data = recordOf(edge.data);
        const multiplicity = parseRelationshipMultiplicity(textOf(data.multiplicity));
        relationAttributes.set(edge.id, rawAttributes(data));
        relations.set(edge.id, {
          id: edge.id,
          label: textOf(data.label).trim(),
          edgeType: kind,
          sourceTypeId: source,
          targetTypeId: target,
          attributes: rawAttributes(data).map(asked),
          ...(multiplicity.target ? { targets: multiplicity.target } : {}),
          ...(multiplicity.source ? { sources: multiplicity.source } : {}),
        });
      }
    }
  }

  // A type's attributes: its own, then those of the types it specializes, nearest first.
  const typeData: Context["typeData"] = new Map();
  for (const type of Array.from(types.values())) {
    const collected: Raw[] = [];
    const names = new Set<string>();
    const seen = new Set<string>();
    const walk = [type.id];
    while (walk.length > 0) {
      const current = walk.shift()!;
      if (seen.has(current)) continue;
      seen.add(current);
      for (const attribute of types.get(current)?.own ?? []) {
        const name = lower(textOf(attribute.name));
        if (typeof attribute.id !== "string" || !name || names.has(name)) continue;
        names.add(name);
        collected.push({ value: "", unit: "", ...attribute, inheritedFrom: { nodeId: current, attrId: attribute.id } });
      }
      walk.push(...Array.from(parents.get(current) ?? []));
    }
    typeData.set(type.id, { style: type.style, attributes: collected });
  }
  const metamodel: InterviewMetamodel = {
    types: Array.from(types.values()).map((type) => ({
      id: type.id,
      label: type.label,
      ...(type.abstract ? { abstract: true } : {}),
      ...(typeof type.style.color === "string" ? { color: type.style.color } : {}),
      attributes: typeData.get(type.id)!.attributes.map(asked),
    })),
    relations: Array.from(relations.values()),
    parents: Object.fromEntries(Array.from(parents).map(([child, set]) => [child, Array.from(set)])),
  };
  return { metamodel, typeData, relationAttributes };
}

async function contextOf(project: Project): Promise<Context> {
  const [{ metamodel, typeData, relationAttributes }, knowledge, resolved, data] = await Promise.all([
    readMetamodels(project),
    metamodelKnowledge((project.referencedMetamodels as number[] | null) ?? []),
    resolveMetamodel(project),
    storage.getProjectExportData(project.id),
  ]);
  // A pattern's elements are a template, not part of the model.
  const views = data.views.filter((view) => view.viewType !== "pattern");
  const spaces = readBalanceSpaces(project.balanceSpaces);
  const link: Context["link"] = (diagrams) =>
    linkRelationships({ ...graphFromFlows(diagrams), spaces }, knowledge.relations, knowledge.parentMap, knowledge.typeNames, knowledge.sameAs, knowledge.lists);
  const diagrams: FlowLike[] = views.map((view) => ({ nodes: view.nodes, edges: view.edges }));
  const stored = new Map<string, StoredNode>();
  for (const view of views) for (const node of view.nodes) if (!stored.has(node.id)) stored.set(node.id, node);
  const known = new Set(metamodel.types.map((type) => type.id));
  const elements = Array.from(stored.values())
    // Only the model's own elements: a type shown from a metamodel is not one.
    .filter((node) => typeof node.projectId !== "number" || node.projectId === project.id)
    .flatMap((node) => {
      const nodeData = recordOf(node.data);
      const typeId = textOf(nodeData.typeId);
      return known.has(typeId) ? [{ id: node.id, name: textOf(nodeData.label), typeId, attributes: rawAttributes(nodeData).map(asked) }] : [];
    });
  return {
    project,
    metamodel,
    model: {
      elements,
      links: link(diagrams).relationships.flatMap(({ source, target, relationId, attributes }) =>
        relationId
          ? [{ source, target, relationId, values: Object.fromEntries((attributes ?? []).flatMap((attribute) => (attribute.value != null && String(attribute.value) !== "" ? [[lower(attribute.name), String(attribute.value)]] : []))) }]
          : [],
      ),
    },
    typeData,
    relationAttributes,
    stored,
    diagrams,
    metamodelRules: resolved.modelRules,
    diagramRules: views.flatMap((view) =>
      (Array.isArray(view.modelRules) ? view.modelRules : []).flatMap((candidate) => {
        const parsed = modelRuleSchema.safeParse(candidate);
        return parsed.success ? [parsed.data] : [];
      }),
    ),
    link,
  };
}

/** Stored attributes with values filled in; one of the type that the element was never given is added. */
function withValues(attributes: Raw[], values: Array<{ name: string; value: string }>, ofType: Raw[]): Raw[] {
  const given = new Map(values.map((entry) => [lower(entry.name), entry.value]));
  const own = new Set(attributes.map((attribute) => lower(textOf(attribute.name))));
  return [...attributes, ...ofType.filter((attribute) => given.has(lower(textOf(attribute.name))) && !own.has(lower(textOf(attribute.name))))].map((attribute) => {
    const value = given.get(lower(textOf(attribute.name)));
    return value === undefined ? attribute : { ...attribute, value };
  });
}

/** What the answers add, as a diagram: every element they are about and every relationship they state. */
function diagramOf(context: Context, applied: Applied): { nodes: SyncFlowNodeInput[]; edges: FlowEdgeInput[] } {
  const typeLabel = new Map(context.metamodel.types.map((type) => [type.id, type.label]));
  const relations = new Map(context.metamodel.relations.map((relation) => [relation.id, relation]));
  const nodes = applied.elements
    .filter((element) => applied.touched.has(element.id))
    .map((element): SyncFlowNodeInput => {
      const values = applied.values.get(element.id) ?? [];
      const type = context.typeData.get(element.typeId);
      const known = context.stored.get(element.id);
      const data = known
        ? { ...recordOf(known.data), attributes: withValues(rawAttributes(known.data), values, type?.attributes ?? []) }
        : {
            label: element.name,
            type: typeLabel.get(element.typeId) ?? "",
            typeId: element.typeId,
            ...(type?.style ?? {}),
            inheritStyle: true,
            attributes: withValues(type?.attributes ?? [], values, []),
          };
      return { id: element.id, type: known?.type ?? "part", position: { x: 0, y: 0 }, data };
    });
  const edges = applied.added.map((link): FlowEdgeInput => {
    const relation = relations.get(link.relationId)!;
    const edgeType = relation.edgeType as NonNullable<FlowEdgeInput["edgeType"]>;
    const attributes = withValues(context.relationAttributes.get(relation.id) ?? [], Object.entries(link.values ?? {}).map(([name, value]) => ({ name, value })), []);
    return {
      // The same every time it is worked out, and no other relationship's.
      id: `edge_${relation.id}_${link.source}_${link.target}`.slice(0, 400),
      source: link.source,
      target: link.target,
      edgeType,
      data: {
        edgeType,
        label: relation.label,
        relationId: relation.id,
        ...(attributes.length > 0 ? { attributes: attributes as NonNullable<NonNullable<FlowEdgeInput["data"]>["attributes"]> } : {}),
      },
    };
  });
  return { nodes, edges };
}

/** The model's calculated numbers and the issues its rules report, with the answers in it. */
class State {
  readonly applied: Applied;
  readonly diagrams: FlowLike[];
  constructor(
    private readonly context: Context,
    answers: InterviewAnswer[],
  ) {
    this.applied = applyAnswers(context.metamodel, context.model, answers);
    const drawn = diagramOf(context, this.applied);
    const changed = new Map(drawn.nodes.map((node) => [node.id, node.data]));
    this.diagrams = [
      ...context.diagrams.map((diagram) => ({ ...diagram, nodes: diagram.nodes.map((node) => (changed.has(node.id) ? { ...node, data: changed.get(node.id) } : node)) })),
      drawn,
    ];
  }

  numbers(diagrams: FlowLike[] = this.diagrams) {
    const graph = this.context.link(diagrams);
    const calculator = new RelatedCalculator(graph);
    const found = new Map<string, { element: string; attribute: string; unit: string; value: number | null }>();
    for (const element of graph.elements) {
      for (const attribute of element.attributes) {
        if (!isCalculatedAttribute(attribute)) continue;
        let value: unknown = null;
        try {
          value = calculator.value(element.id, attribute.id);
        } catch {
          // A loop: no number.
        }
        found.set(`${element.id}\u0000${attribute.id}`, {
          element: element.name.trim() || "(no name)",
          attribute: attribute.name,
          unit: attribute.unit?.trim() ?? "",
          value: typeof value === "number" && Number.isFinite(value) ? value : null,
        });
      }
    }
    return found;
  }

  issues() {
    const nodes = new Map(this.diagrams.flatMap((diagram) => diagram.nodes.map((node) => [node.id, node] as const)));
    const edges = this.diagrams.flatMap((diagram) => diagram.edges);
    const rules = [...this.context.metamodelRules, ...this.context.diagramRules];
    const results = evaluateModelRuleResults(rules, Array.from(nodes.values()), edges, this.context.link(this.diagrams));
    return new Map(results.filter((result) => result.outcome.kind === "issue").map((result) => [`${result.ruleId}\u0000${result.nodeId}`, `${result.ruleName} (${result.nodeLabel})`]));
  }
}

/**
 * Which calculated numbers an empty number is needed for, found by trying: all
 * empty numbers get a stand-in (a product needs both its sides before either
 * shows), then one after the other gets another one.
 */
function waitingFor(context: Context, state: State, questions: InterviewQuestion[]) {
  const waiting = new Map<string, string[]>();
  const until = Date.now() + TRY_FOR_MS;
  const typeOf = new Map(state.applied.elements.map((element) => [element.id, element.typeId]));
  const empty = questions.filter((candidate) => candidate.kind === "value" && !candidate.linkTo && candidate.input === "number").slice(0, MOST_TRIED);
  const tried = (other?: InterviewQuestion) => {
    const values = new Map<string, Array<{ name: string; value: string }>>();
    for (const question of empty) {
      values.set(question.elementId!, [...(values.get(question.elementId!) ?? []), { name: question.attribute!, value: question === other ? "9.1" : "7.3" }]);
    }
    return state.numbers(
      state.diagrams.map((diagram) => ({
        ...diagram,
        nodes: diagram.nodes.map((node) => {
          const filled = values.get(node.id);
          if (!filled) return node;
          const ofType = context.typeData.get(typeOf.get(node.id) ?? "")?.attributes ?? [];
          return { ...node, data: { ...recordOf(node.data), attributes: withValues(rawAttributes(node.data), filled, ofType) } };
        }),
      })),
    );
  };
  const base = tried();
  if (base.size === 0) return waiting;
  for (const question of empty) {
    if (Date.now() > until) break;
    const moved: string[] = [];
    tried(question).forEach((entry, key) => {
      if (entry.value !== (base.get(key)?.value ?? null)) moved.push(`“${entry.attribute}” of ${entry.element}`);
    });
    if (moved.length > 0) waiting.set(valueKey(question.elementId!, question.attribute!), moved);
  }
  return waiting;
}

const same = (a: number, b: number | null) => b !== null && Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b));

/** What the last answer did: numbers that moved, issues that came and went. */
function effectOf(saved: ReturnType<State["numbers"]>, before: State, beforeNumbers: ReturnType<State["numbers"]>, now: State, nowNumbers: ReturnType<State["numbers"]>) {
  const moved = Array.from(nowNumbers.entries()).flatMap(([key, entry]) => {
    const earlier = beforeNumbers.get(key)?.value ?? null;
    // A new element's own "0" is no news.
    if (entry.value === earlier || (!beforeNumbers.has(key) && !entry.value)) return [];
    // A number that was lost for a few answers and is back is compared with the saved model's.
    return [{ ...entry, elementId: key.split("\u0000")[0], before: earlier ?? saved.get(key)?.value ?? null, isNew: now.applied.created.has(key.split("\u0000")[0]) }];
  });
  // What the model had before is the news, not what a new element brings along; numbers that got lost come last.
  const lost = moved.filter((entry) => entry.value === null);
  const told = moved.filter((entry) => entry.value !== null && !same(entry.value, entry.before)).sort((a, b) => Number(a.isNew) - Number(b.isNew));
  const [earlierIssues, issues] = [before.issues(), now.issues()];
  // An element named just now lacks everything still: what rules say about that is no news.
  const justNamed = new Set(Array.from(now.applied.created).filter((id) => !before.applied.created.has(id)));
  // A rule that cannot be worked out any more has not been solved.
  const unsure = new Set(lost.map((entry) => entry.elementId));
  return {
    moved: told.slice(0, 3),
    moreMoved: Math.max(0, told.length - 3),
    /** Calculated before, and waiting for more now. */
    lost: lost.map((entry) => `“${entry.attribute}” of ${entry.element}`),
    came: Array.from(issues).flatMap(([key, text]) => (earlierIssues.has(key) || justNamed.has(key.split("\u0000")[1]) ? [] : [text])).slice(0, 3),
    went: Array.from(earlierIssues).flatMap(([key, text]) => (issues.has(key) || unsure.has(key.split("\u0000")[1]) ? [] : [text])).slice(0, 3),
  };
}

const boxWidth = (name: string, type: string) => Math.max(150, Math.min(300, Math.max(name.length * 8.2, type.length * 6.6) + 34));

/** The picture beside the question: what was said, what is asked about, and the gap itself. */
async function pictureOf(context: Context, applied: Applied, question: InterviewQuestion | undefined) {
  const elements = new Map(applied.elements.map((element) => [element.id, element]));
  const types = new Map(context.metamodel.types.map((type) => [type.id, type]));
  const relations = new Map(context.metamodel.relations.map((relation) => [relation.id, relation]));
  const shown = new Set(applied.touched);
  const subject = question?.elementId;
  if (subject) {
    shown.add(subject);
    const near = new Set(applied.links.filter((link) => link.source === subject || link.target === subject).map((link) => (link.source === subject ? link.target : link.source)));
    Array.from(near).slice(0, MOST_NEIGHBOURS).forEach((id) => shown.add(id));
  }
  const boxes = Array.from(shown).flatMap((id) => {
    const element = elements.get(id);
    if (!element) return [];
    const type = types.get(element.typeId);
    const name = element.name.trim() || "(no name)";
    const values = (applied.values.get(id) ?? []).map((entry) => {
      const attribute = element.attributes.find((candidate) => lower(candidate.name) === lower(entry.name));
      const value = entry.value === "true" ? "yes" : entry.value === "false" ? "no" : entry.value;
      return `${entry.name} ${value}${attribute?.unit ? ` ${attribute.unit}` : ""}`;
    });
    if (question?.kind === "value" && !question.linkTo && id === subject) values.push(`${question.attribute} ?`);
    const longest = values.reduce((most, text) => (text.length > most.length ? text : most), type?.label ?? "");
    return [{ id, name, type: type?.label ?? "", color: type?.color, values, state: applied.created.has(id) ? "new" : "known", asked: id === subject, width: boxWidth(name, longest), height: 54 + values.length * 15 }];
  });
  const seen = new Set<string>();
  const lines = applied.links.flatMap((link) => {
    const id = `${link.relationId} ${link.source} ${link.target}`;
    if (!shown.has(link.source) || !shown.has(link.target) || seen.has(id)) return [];
    seen.add(id);
    const relation = relations.get(link.relationId);
    const isAsked = !!question?.linkTo && link.relationId === question.relationId && link.source === question.elementId && link.target === question.linkTo;
    const isNew = applied.added.includes(link);
    const said = isNew ? Object.entries(link.values ?? {}).map(([name, value]) => `${value} ${relation?.attributes?.find((attribute) => lower(attribute.name) === name)?.unit ?? ""}`.trim()) : [];
    const label = [relation?.label ?? "", ...said, ...(isAsked ? [`${question.attribute} ?`] : [])].join(" · ");
    return [{ id, source: link.source, target: link.target, label, state: isAsked ? "gap" : isNew ? "new" : "known" }];
  });
  if (question && question.kind !== "value") {
    boxes.push({ id: GAP_ID, name: "?", type: question.typeName, color: undefined, values: [], state: "gap", asked: true, width: boxWidth("?", question.typeName), height: 54 });
    if (subject) {
      const [source, target] = question.direction === "in" ? [GAP_ID, subject] : [subject, GAP_ID];
      lines.push({ id: GAP_ID, source, target, label: relations.get(question.relationId!)?.label ?? "", state: "gap" });
    }
  }
  if (boxes.length === 0) return { boxes: [], lines: [] };
  const placed = await layoutDiagram(
    boxes.map((box) => ({ id: box.id, type: "part", data: { label: box.name } })),
    lines.map((line) => ({ id: line.id, source: line.source, target: line.target, data: { label: line.label } })),
    { sizes: Object.fromEntries(boxes.map((box) => [box.id, { width: box.width, height: box.height }])) },
  );
  const positions = new Map(placed.nodes.map((node) => [node.id, node.position]));
  const routes = new Map(placed.edges.map((edge) => [edge.id, edge.route]));
  return {
    boxes: boxes.flatMap((box) => (positions.has(box.id) ? [{ ...box, ...positions.get(box.id)! }] : [])),
    lines: lines.flatMap((line) => {
      const route = routes.get(line.id);
      return route ? [{ ...line, points: route.points, ...(route.label ? { at: route.label } : {}) }] : [];
    }),
  };
}

/** One turn of the talk: the next question, what the last answer did, and the picture so far. */
export async function interviewTurn(project: Project, answers: InterviewAnswer[], about?: string) {
  const context = await contextOf(project);
  const state = new State(context, answers);
  const numbers = state.numbers();
  const first = questionsFor(context.metamodel, context.model, answers, { about });
  const questions = questionsFor(context.metamodel, context.model, answers, { about, waiting: waitingFor(context, state, first) });
  const question = questions[0];
  let effect: ReturnType<typeof effectOf> | null = null;
  if (answers.length > 0 && answers[answers.length - 1].reply === "given") {
    const before = new State(context, answers.slice(0, -1));
    effect = effectOf(new State(context, []).numbers(), before, before.numbers(), state, numbers);
  }
  const isKind = kindTest(context.metamodel.parents);
  const { applied } = state;
  return {
    question: question ? { ...question, candidates: question.candidates.slice(0, MOST_CANDIDATES) } : null,
    worthAsking: questions.filter((candidate) => candidate.score >= WORTH_ASKING).length,
    open: questions.length,
    effect,
    picture: await pictureOf(context, applied, question),
    counts: { elements: applied.created.size, relationships: applied.added.length, values: Array.from(applied.values.values()).reduce((sum, values) => sum + values.length, 0) + applied.added.reduce((sum, link) => sum + Object.keys(link.values ?? {}).length, 0) },
    /** What the talk can be about. */
    subjects: {
      types: context.metamodel.types.map((type) => ({ id: type.id, label: type.label, elements: applied.elements.filter((element) => isKind(element.typeId, type.id)).length })),
      elements: applied.elements.map((element) => ({ id: element.id, name: element.name.trim() || "(no name)" })),
    },
  };
}
export type InterviewTurn = Awaited<ReturnType<typeof interviewTurn>>;

/** Writes the answers into the model, as a diagram of their own, which is then laid out. */
export async function keepInterview(project: Project, answers: InterviewAnswer[], viewName: string) {
  const context = await contextOf(project);
  const { nodes, edges } = diagramOf(context, applyAnswers(context.metamodel, context.model, answers));
  if (nodes.length === 0) return null;
  const view = await storage.createView({ projectId: project.id, name: viewName, description: "What was said in an interview" });
  await storage.syncFlow(view.id, nodes, edges);
  await layoutView(view.id, {});
  return { viewId: view.id, viewName: view.name };
}
