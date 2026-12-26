import { and, eq, inArray } from "drizzle-orm";
import { isMagicNodeType, isTypeLevelRelationType, magicNodeTypeCatalog } from "@shared/metamodel-setup";
import { metamodelTypeRef, placedModelRules, type PlacedModelRule } from "@shared/model-rules";
import { graphElementOf, graphRelationshipOf, metaRelationIdOf } from "@shared/related-formula";
import { namesInRule, printRuleCondition, remapRuleIds, ruleFromModelCondition } from "@shared/rule-text";
import type { ModelRuleDestination } from "@shared/routes";
import { projects, views, type ModelRule, type Project, type View } from "@shared/schema";
import { db } from "../db";
import { NotFoundError } from "../errors";
import { storage } from "../storage";
import { linkedProjectIds } from "./link-group";

/*
 * The rules of a model (#530). A rule is stored with the diagram it was
 * written in and applies to all diagrams of the model. It can be moved to a
 * metamodel, whose rules apply to every model that uses it. Linked projects
 * are one model, so a rule written in one of them applies in all of them.
 */

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

class ModelRuleError extends Error {
  readonly status = 400;
}

const NOT_A_MODEL = "Only a model has rules for all its diagrams. A metamodel's rules are saved with their diagram.";

async function requireModel(projectId: number): Promise<Project> {
  const project = await storage.getProject(projectId);
  if (!project) throw new NotFoundError("Project not found");
  if (project.projectType !== "instance") throw new ModelRuleError(NOT_A_MODEL);
  return project;
}

/** The diagrams a model's rules are stored with, in the order they were made: its own and those of the projects linked to it. */
export async function modelDiagrams(projectId: number): Promise<View[]> {
  const own = await storage.getViews(projectId);
  const linked = await Promise.all((await linkedProjectIds(db, projectId)).map((id) => storage.getViews(id)));
  return linked.length === 0 ? own : [...own, ...linked.flat()].sort((a, b) => a.id - b.id);
}

/** Diagrams of projects (patterns are not among them), kept from changing until the transaction ends. */
const lockDiagrams = (tx: Transaction, projectIds: number[]): Promise<View[]> =>
  tx.select().from(views).where(and(inArray(views.projectId, projectIds), eq(views.viewType, "view"))).orderBy(views.id).for("update");

/** The same diagrams as `modelDiagrams`, kept from changing. */
const lockModelDiagrams = async (tx: Transaction, projectId: number) => lockDiagrams(tx, [projectId, ...(await linkedProjectIds(tx, projectId))]);

const saveRules = (tx: Transaction, viewId: number, modelRules: ModelRule[]) =>
  tx.update(views).set({ modelRules }).where(eq(views.id, viewId));

const touch = (tx: Transaction, projectIds: number[]) =>
  tx.update(projects).set({ updatedAt: new Date() }).where(inArray(projects.id, projectIds));

/**
 * Writes the rules of a model's diagrams with some of them replaced or (null)
 * taken out. A rule stored in several diagrams is kept in the first only.
 * Returns the projects whose diagrams changed.
 */
async function rewriteRules(tx: Transaction, diagrams: View[], changes: Map<PlacedModelRule, ModelRule | null>, added?: { viewId: number; rules: ModelRule[] }): Promise<number[]> {
  const lists = new Map<number, Array<ModelRule | null>>(diagrams.map((diagram) => [diagram.id, [...(diagram.modelRules ?? [])]]));
  const changed = new Set<number>();
  for (const [{ places }, rule] of Array.from(changes)) {
    places.forEach(({ viewId, index }, copy) => {
      lists.get(viewId)![index] = copy === 0 ? rule : null;
      changed.add(viewId);
    });
  }
  if (added && added.rules.length > 0) {
    lists.get(added.viewId)!.push(...added.rules);
    changed.add(added.viewId);
  }
  for (const viewId of Array.from(changed)) {
    await saveRules(tx, viewId, lists.get(viewId)!.filter((rule): rule is ModelRule => rule !== null));
  }
  return diagrams.filter((diagram) => changed.has(diagram.id)).map((diagram) => diagram.projectId);
}

/** Adds, changes and takes out rules of a model; those not named stay as they are. Returns the model's rules. */
export async function updateModelRules(
  projectId: number,
  input: { viewId?: number; rules: ModelRule[]; removed: string[] },
): Promise<ModelRule[]> {
  await requireModel(projectId);
  return db.transaction(async (tx) => {
    const diagrams = await lockModelDiagrams(tx, projectId);
    const own = diagrams.filter((diagram) => diagram.projectId === projectId);
    const home = own.find((diagram) => diagram.id === input.viewId) ?? own[0];
    if (!home) throw new ModelRuleError("The model has no diagram to keep its rules with.");
    const known = new Map(placedModelRules(diagrams).map((placed) => [placed.rule.id, placed]));
    const changes = new Map<PlacedModelRule, ModelRule | null>();
    for (const id of input.removed) {
      const placed = known.get(id);
      if (placed) changes.set(placed, null);
    }
    const added = new Map<string, ModelRule>();
    for (const rule of input.rules) {
      const placed = known.get(rule.id);
      if (placed) changes.set(placed, rule);
      else added.set(rule.id, rule);
    }
    const changed = await rewriteRules(tx, diagrams, changes, { viewId: home.id, rules: Array.from(added.values()) });
    await touch(tx, [projectId, ...changed]);
    return placedModelRules(await lockModelDiagrams(tx, projectId)).map(({ rule }) => rule);
  });
}

/**
 * Before diagrams of a model are deleted: gives the rules written in them to
 * the first diagram that stays (one of a linked project if none does here),
 * since they apply to the whole model. False when none stays, or for a
 * metamodel, whose rules go with their diagram.
 */
export async function keepModelRulesOf(tx: Transaction, projectId: number, leavingIds: number[]): Promise<boolean> {
  if (leavingIds.length === 0) return false;
  const [project] = await tx.select({ projectType: projects.projectType }).from(projects).where(eq(projects.id, projectId));
  if (project?.projectType !== "instance") return false;
  const diagrams = await lockModelDiagrams(tx, projectId);
  const leaving = new Set(leavingIds);
  const staying = diagrams.filter((diagram) => !leaving.has(diagram.id));
  const home = staying.find((diagram) => diagram.projectId === projectId) ?? staying[0];
  if (!home) return false;
  const orphans = placedModelRules(diagrams).filter(({ places }) => places.every(({ viewId }) => leaving.has(viewId)));
  if (orphans.length > 0) await saveRules(tx, home.id, [...(home.modelRules ?? []), ...orphans.map(({ rule }) => rule)]);
  return true;
}

// --- Moving a rule to a metamodel ----------------------------------------

/** A project and the metamodels it builds on, directly or through others. */
function withMetamodels(start: Project, byId: Map<number, Project>): Project[] {
  const found = new Map<number, Project>();
  const queue = [start];
  while (queue.length > 0) {
    const project = queue.shift()!;
    if (found.has(project.id)) continue;
    found.set(project.id, project);
    for (const id of project.referencedMetamodels ?? []) {
      const metamodel = byId.get(id);
      if (metamodel) queue.push(metamodel);
    }
  }
  return Array.from(found.values());
}

/** What the diagrams of one metamodel define. */
interface MetamodelContent {
  /** Per diagram, the types it shows: their id and the project they belong to. */
  diagrams: Array<{ viewId: number; types: Map<string, { projectId: number; name: string }> }>;
  attributes: Array<{ id: string; name: string }>;
  relationships: Array<{ id: string; name: string }>;
}

async function metamodelContent(projectId: number): Promise<MetamodelContent> {
  const diagrams = await storage.getViews(projectId);
  const flows = await storage.getFlows(diagrams.map((diagram) => diagram.id));
  const content: MetamodelContent = { diagrams: [], attributes: [], relationships: [] };
  for (const { id: viewId } of diagrams) {
    const flow = flows.get(viewId)!;
    const types = flow.nodes.filter((node) => isMagicNodeType(node.type)).map((node) => ({ owner: node.projectId ?? projectId, element: graphElementOf(node) }));
    content.diagrams.push({ viewId, types: new Map(types.map(({ owner, element }) => [element.id, { projectId: owner, name: element.name }])) });
    content.attributes.push(...types.flatMap(({ element }) => element.attributes.map(({ id, name }) => ({ id, name }))));
    for (const edge of flow.edges) {
      const relationship = graphRelationshipOf(edge);
      content.attributes.push(...(relationship.attributes ?? []).map(({ id, name }) => ({ id, name })));
      if (!isTypeLevelRelationType(relationship.kind ?? "")) content.relationships.push({ id: metaRelationIdOf(edge.id), name: relationship.name });
    }
  }
  return content;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The rule as it is stored in a metamodel, and the diagram it goes with; or
 * why it cannot be there: a rule that reads what only this model has would
 * check nothing, or the wrong thing, in the others.
 */
function ruleInMetamodel(
  rule: ModelRule,
  metamodel: Project,
  known: MetamodelContent,
  own: MetamodelContent,
  modelAttributeName: (id: string) => string | undefined,
): { rule: ModelRule; viewId: number } | { problem: string } {
  const firstView = own.diagrams[0]?.viewId;
  if (firstView === undefined) return { problem: `${metamodel.name} has no diagram to keep the rule with.` };

  const typeExists = (ref: { projectId: number; typeId: string }) =>
    known.diagrams.some(({ types }) => types.get(ref.typeId)?.projectId === ref.projectId);

  // The type the rule is for has to stand in one of the metamodel's diagrams.
  let viewId = firstView;
  let targetType = rule.targetType;
  if (targetType !== "all") {
    const ref = metamodelTypeRef(targetType);
    const shown = own.diagrams.flatMap(({ viewId, types }) =>
      Array.from(types, ([typeId, type]) => ({ viewId, typeId, ...type })).filter((type) =>
        ref ? type.typeId === ref.typeId && type.projectId === ref.projectId : same(type.name, targetType),
      ),
    );
    const distinct = new Set(shown.map((type) => type.typeId));
    const kind = magicNodeTypeCatalog.some(({ id, label, builtInTypeId }) => [id, label, builtInTypeId].includes(targetType));
    if (distinct.size === 1) {
      viewId = shown[0].viewId;
      targetType = `node:${shown[0].typeId}`;
    } else if (ref || !kind || distinct.size > 1) {
      return { problem: `The type the rule is for is not in ${metamodel.name}.` };
    }
  }
  if (rule.check) return { rule: { ...rule, targetType }, viewId };

  const expression = rule.expression ?? (rule.condition ? printRuleCondition(ruleFromModelCondition(rule.condition)) : "");
  let names: ReturnType<typeof namesInRule>;
  try {
    names = namesInRule(expression);
  } catch (error) {
    return { problem: `The rule's condition cannot be read: ${(error as Error).message}` };
  }

  for (const type of names.types) {
    if (!type.startsWith("type:") || type === "type:all") continue;
    const ref = metamodelTypeRef(type.slice("type:".length));
    if (!ref || !typeExists(ref)) return { problem: `The rule names a type that is not in ${metamodel.name}.` };
  }
  for (const name of names.relationships) {
    const id = name.startsWith("rel:") ? name.slice("rel:".length) : null;
    if (!known.relationships.some((relationship) => (id ? relationship.id === id : same(relationship.name, name)))) {
      return { problem: `The rule follows ${id ? "a relationship" : `the relationship “${name}”`} that is not in ${metamodel.name}.` };
    }
  }
  // An attribute by the id it has in this model only is written by its name.
  const byName = new Map<string, string>();
  for (const reference of names.attributes) {
    const id = reference.startsWith("attr:") ? reference.slice("attr:".length) : null;
    if (id && known.attributes.some((attribute) => attribute.id === id)) continue;
    const name = id ? modelAttributeName(id) : reference;
    if (name === undefined || !known.attributes.some((attribute) => same(attribute.name, name))) {
      return { problem: `The rule reads [${name ?? id}], which no type in ${metamodel.name} has. Add the attribute to the type first.` };
    }
    if (id) byName.set(id, name);
  }

  const shownHere = own.diagrams.find((diagram) => diagram.viewId === viewId)!.types;
  return {
    viewId,
    rule: {
      ...rule,
      targetType,
      condition: undefined,
      expression: remapRuleIds(expression, {
        // The metamodel's own types, and those its diagram shows, by their id there; others as models name them.
        type: (target) => {
          const ref = metamodelTypeRef(target);
          if (!ref) return target;
          const here = ref.projectId === metamodel.id || shownHere.get(ref.typeId)?.projectId === ref.projectId;
          return here ? `node:${ref.typeId}` : `mm:${ref.projectId}:${ref.typeId}`;
        },
        attributeName: (id) => byName.get(id),
      }),
    },
  };
}

/** The metamodels a model uses, with the rule as each of them would store it. */
async function destinationsOf(model: Project, ruleId: string) {
  const diagrams = await modelDiagrams(model.id);
  const partIds = new Set([model.id, ...diagrams.map((diagram) => diagram.projectId)]);
  const placed = placedModelRules(diagrams).find(({ rule }) => rule.id === ruleId);
  if (!placed) throw new NotFoundError("The rule is not there any more.");
  const workspace = await storage.getProjectsByUser(model.userId);
  const byId = new Map(workspace.map((project) => [project.id, project]));
  const metamodels = withMetamodels(model, byId).filter((project) => project.id !== model.id && project.projectType === "metamodel");
  const contents = new Map<number, MetamodelContent>();
  for (const { id } of metamodels) contents.set(id, await metamodelContent(id));

  const flows = await storage.getFlows(diagrams.map((view) => view.id));
  const modelAttributes = new Map(
    Array.from(flows.values()).flatMap((flow) => [
      ...flow.nodes.flatMap((node) => graphElementOf(node).attributes),
      ...flow.edges.flatMap((edge) => graphRelationshipOf(edge).attributes ?? []),
    ]).map(({ id, name }) => [id, name] as const),
  );

  const destinations = metamodels.map((metamodel) => {
    const base = withMetamodels(metamodel, byId).flatMap((project) => contents.get(project.id) ?? []);
    const known: MetamodelContent = {
      diagrams: base.flatMap((content) => content.diagrams),
      attributes: base.flatMap((content) => content.attributes),
      relationships: base.flatMap((content) => content.relationships),
    };
    return {
      metamodel,
      otherModels: workspace
        .filter((project) => project.projectType === "instance" && !partIds.has(project.id) && withMetamodels(project, byId).includes(metamodel))
        .map((project) => project.name),
      stored: ruleInMetamodel(placed.rule, metamodel, known, contents.get(metamodel.id)!, (id) => modelAttributes.get(id)),
    };
  });
  return { placed, destinations };
}

export async function modelRuleDestinations(projectId: number, ruleId: string): Promise<ModelRuleDestination[]> {
  const { destinations } = await destinationsOf(await requireModel(projectId), ruleId);
  return destinations.map(({ metamodel, otherModels, stored }) => ({
    id: metamodel.id,
    name: metamodel.name,
    otherModels,
    ...("problem" in stored ? { problem: stored.problem } : {}),
  }));
}

/** Moves a rule to a metamodel; the model has it from there. Returns the metamodel's diagram it went to. */
export async function moveModelRule(projectId: number, ruleId: string, metamodelId: number) {
  const { placed, destinations } = await destinationsOf(await requireModel(projectId), ruleId);
  const destination = destinations.find(({ metamodel }) => metamodel.id === metamodelId);
  if (!destination) throw new ModelRuleError("The model does not use this metamodel.");
  const { stored } = destination;
  if ("problem" in stored) throw new ModelRuleError(stored.problem);
  return db.transaction(async (tx) => {
    const diagrams = await lockModelDiagrams(tx, projectId);
    const current = placedModelRules(diagrams).find(({ rule }) => rule.id === ruleId);
    if (!current || JSON.stringify(current.rule) !== JSON.stringify(placed.rule)) {
      throw new ModelRuleError("The rule was changed somewhere else just now. Try again.");
    }
    const target = (await lockDiagrams(tx, [metamodelId])).find((diagram) => diagram.id === stored.viewId);
    if (!target) throw new ModelRuleError("The metamodel was changed just now. Try again.");
    const rules = target.modelRules ?? [];
    let id = stored.rule.id;
    for (let copy = 2; rules.some((rule) => rule.id === id); copy += 1) id = `${stored.rule.id}-${copy}`;
    const { rule } = stored;
    // The same rule may be there already, moved from another model.
    if (placedModelRules([target, { id: 0, modelRules: [rule] }]).length > placedModelRules([target]).length) {
      await saveRules(tx, target.id, [...rules, { ...rule, id }]);
    }
    const changed = await rewriteRules(tx, diagrams, new Map([[current, null]]));
    await touch(tx, [projectId, metamodelId, ...changed]);
    return { metamodelId, viewId: target.id };
  });
}
