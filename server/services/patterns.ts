import { randomUUID } from "node:crypto";
import { normalizeRelationship } from "@shared/relationships";
import { movedTo } from "@shared/placement";
import type { PatternEdgeInput, PatternNodeInput } from "@shared/flow-inputs";
import type { FlowEdge, FlowNodeWithPosition, Project } from "@shared/schema";
import { type PatternListing } from "@shared/routes";
import { eq } from "drizzle-orm";
import {
  configurationProblems,
  blanksOf,
  configurePattern,
  fillsFrom,
  type Fills,
  defaultConfiguration,
  featureModelOf,
  PresenceSyntaxError,
  withoutFeatureModel,
} from "@shared/variability";
import { db } from "../db";
import { edges, nodes, nodeViews, views } from "@shared/schema";
import { storage } from "../storage";
import { resolveMetamodel } from "./model-validation";
import { readNodes } from "./read-steps";
import { isMagicNodeType } from "@shared/metamodel-setup";
import { typeParentMap } from "@shared/metamodel-inheritance";
import { fittingTypes } from "@shared/same-as";
import {
  companionsOf,
  fillEmptyValues,
  fitsSlot,
  isSharedElement,
  summarizeSlot,
  type CompanionListing,
  type PatternSlotSummary,
} from "@shared/patterns";
import {
  elementBase,
  fillName,
  planPatternUpdate,
  relationshipBase,
  type FirstCopyOrigins,
  type PatternOrigin,
  type PlanEdge,
  type PlanNode,
} from "@shared/pattern-updates";

export type { PatternOrigin };

/*
 * Patterns: reusable snippets of instance-level elements and the
 * relationships between them. Rules are in docs/decisions/patterns.md.
 *
 * - A pattern is a hidden diagram (`viewType: "pattern"`) of an instance
 *   project or a metamodel. Its elements are never part of the model.
 * - Clone and own: saving copies the selection, instantiating copies the
 *   pattern again. Copies record where they came from (`data.pattern`) so a
 *   pattern can later be re-applied, but stay independent.
 * - A project can use its own patterns and those of every metamodel it
 *   references, directly or through other metamodels.
 * - Every type a pattern uses must be known where it is saved and where it
 *   is inserted.
 * - A metamodel's patterns are drawn in the metamodel itself, as a model of
 *   it: an empty pattern is created first, then edited like a diagram.
 * - Element names, descriptions and values may contain `{name}`, filled in on
 *   insert, and so may other blanks such as `{level}`, also as a count.
 * - Slots: elements marked `data.slot` can be bound to existing elements of
 *   the diagram on insert. A bound slot is not copied; relationships to it
 *   end at the bound element, whose empty attribute values it fills.
 * - Update from pattern: copies remember the content they were made from
 *   (a fingerprint), so the pattern's later changes can be offered
 *   (shared/pattern-updates.ts).
 * - Shared elements (`data.shared`) are copied by the first insert into a
 *   model only; later inserts link to that element (catalog content).
 * - Companions: a metamodel type names patterns its elements bring along
 *   (`data.companions`), added on demand, into a named concern diagram.
 */

export interface CreatePatternInput {
  name: string;
  description?: string;
  /** The `{name}` of the elements it is saved from. */
  copyName?: string;
  nodes: PatternNodeInput[];
  edges: PatternEdgeInput[];
}

function withoutOrigin(data: unknown) {
  if (typeof data !== "object" || data === null) return data;
  // A pattern's relationships are new ones, never copies of those they came from (#130).
  const { pattern: _origin, copyOf: _copyOf, ...rest } = data as Record<string, unknown>;
  return rest;
}

function withoutSlot(data: unknown): Record<string, unknown> {
  const { slot: _slot, shared: _shared, presence: _presence, ...rest } = (data ?? {}) as Record<string, unknown>;
  return rest;
}

function withoutPresence(data: unknown): Record<string, unknown> {
  const { presence: _presence, copyOf: _copyOf, ...rest } = (data ?? {}) as Record<string, unknown>;
  return rest;
}

/**
 * The pattern as one configuration of its options (V2, V3): without its
 * feature model, and without what the chosen options leave out. Without
 * options, the pattern as it is. Refuses configurations the feature model
 * does not allow.
 */
function configured<N extends { id: string; parentId?: string | null; data?: unknown }, E extends { source: string; target: string; data?: unknown }>(
  flow: { nodes: N[]; edges: E[] },
  requested: string[] | undefined,
  fills: Fills,
): { flow: { nodes: N[]; edges: E[] }; configuration: string[] | null } {
  const model = featureModelOf(flow);
  const content = withoutFeatureModel(flow);
  const configuration = model ? (requested ?? defaultConfiguration(model)) : null;
  if (model) {
    const problems = configurationProblems(model, configuration!);
    if (problems.length > 0) throw new PatternError(`This choice of options is not allowed: ${problems.join("; ")}`, 400);
  }
  try {
    return { flow: configurePattern(content, configuration ?? [], fills), configuration };
  } catch (error) {
    if (error instanceof PresenceSyntaxError) throw new PatternError(error.message, 400);
    throw error;
  }
}

/** The pattern in a configuration, also when the feature model changed since and no longer allows it. */
function configuredLeniently<N extends { id: string; parentId?: string | null; data?: unknown }, E extends { source: string; target: string; data?: unknown }>(
  flow: { nodes: N[]; edges: E[] },
  configuration: string[] | undefined,
  fills: Fills,
) {
  const model = featureModelOf(flow);
  const content = withoutFeatureModel(flow);
  try {
    return configurePattern(content, configuration ?? (model ? defaultConfiguration(model) : []), fills);
  } catch (error) {
    if (error instanceof PresenceSyntaxError) throw new PatternError(error.message, 400);
    throw error;
  }
}

const originIn = (data: unknown) => (data as { pattern?: PatternOrigin } | null)?.pattern;

/** The model's elements copied from a pattern. */
async function copiesInProject(projectId: number, patternId: number) {
  const rows = await readNodes(db, eq(nodes.projectId, projectId));
  return rows.filter((row) => originIn(row.data)?.patternId === patternId);
}

class PatternError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** The metamodels a project references, directly or through other metamodels, nearest first. */
async function referencedMetamodels(referenced: number[] | null | undefined): Promise<Project[]> {
  const chain: Project[] = [];
  const queue = [...(referenced ?? [])];
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (chain.some((project) => project.id === id)) continue;
    const project = await storage.getProject(id);
    if (!project) continue;
    chain.push(project);
    queue.push(...(project.referencedMetamodels ?? []));
  }
  return chain;
}

/** Ids of the metamodels a project references, directly or through other metamodels. */
export async function referencedMetamodelChain(referenced: number[] | null | undefined) {
  return (await referencedMetamodels(referenced)).map((project) => project.id);
}

/**
 * The type ids elements may use in a project's patterns and diagrams. A
 * metamodel's patterns are used by the projects referencing it, so they see
 * its types the way those projects do.
 */
async function typesOf(project: Project) {
  const resolved =
    project.projectType === "metamodel"
      ? await resolveMetamodel({
          id: null,
          projectType: "instance",
          referencedMetamodels: [project.id],
        })
      : await resolveMetamodel(project);
  const parentMap = typeParentMap(resolved.relationEdges, resolved.typeParents);
  return { known: new Set(resolved.typeNodes.map((type) => type.id)), parentMap, fitMap: fittingTypes(resolved.relationEdges, parentMap) };
}

async function knownTypeIds(project: Project) {
  return (await typesOf(project)).known;
}

function assertTypesKnown(
  elements: { type?: string | null; data?: unknown }[],
  known: Set<string>,
  where: string,
) {
  for (const element of elements) {
    if (isMagicNodeType(element.type)) {
      throw new PatternError("Patterns contain model elements, not type definitions", 400);
    }
    const data = (element.data ?? {}) as { typeId?: unknown; label?: unknown };
    if (typeof data.typeId === "string" && !known.has(data.typeId)) {
      const label = typeof data.label === "string" ? `"${data.label}" ` : "";
      throw new PatternError(`Element ${label}uses a type that is not known ${where}`, 400);
    }
  }
}

/**
 * Saves elements as a pattern. Answers with the origin each of them would
 * have as a copy of it, so that the editor can make them its first copy (F1).
 */
export async function createPattern(projectId: number, pattern: CreatePatternInput): Promise<FirstCopyOrigins> {
  const project = await storage.getProject(projectId);
  if (!project) throw new PatternError("Project not found", 404);
  if (pattern.nodes.length === 0) {
    throw new PatternError("A pattern needs at least one element", 400);
  }
  const ids = new Set(pattern.nodes.map((node) => node.nodeId));
  if (ids.size !== pattern.nodes.length) {
    throw new PatternError("Pattern elements must have distinct ids", 400);
  }
  for (const edge of pattern.edges) {
    if (!ids.has(edge.source) || !ids.has(edge.target)) {
      throw new PatternError("A pattern relationship must connect two elements of the pattern", 400);
    }
  }
  for (const node of pattern.nodes) {
    if (node.parentId && !ids.has(node.parentId)) {
      throw new PatternError("A pattern element can only be nested in an element of the pattern", 400);
    }
  }
  assertTypesKnown(pattern.nodes, await knownTypeIds(project), "in this project");

  return db.transaction(async (tx) => {
    const [created] = await tx
      .insert(views)
      .values({
        projectId,
        name: pattern.name,
        description: pattern.description ?? null,
        viewType: "pattern",
      })
      .returning();
    if (!created) throw new Error("Failed to create pattern");

    const idMap = new Map(pattern.nodes.map((node) => [node.nodeId, `node_${randomUUID()}`]));
    const edgeRows = pattern.edges.map(({ id: sourceId, ...edge }) => ({
      sourceId,
      row: {
        ...normalizeRelationship({ ...edge, data: withoutOrigin(edge.data) }),
        id: `edge_${randomUUID()}`,
        viewId: created.id,
        source: idMap.get(edge.source)!,
        target: idMap.get(edge.target)!,
      },
    }));
    const insertionId = randomUUID();
    const copyName = pattern.copyName?.trim() || undefined;
    const members = [...idMap.values(), ...edgeRows.map(({ row }) => row.id)];
    const origin = (elementId: string, base: Pick<PatternOrigin, "fingerprint" | "parts">): PatternOrigin => ({
      patternId: created.id,
      projectId,
      elementId,
      insertionId,
      ...(copyName ? { name: copyName } : {}),
      ...base,
      members,
    });
    const origins: FirstCopyOrigins = { nodes: {}, edges: {} };
    for (const node of pattern.nodes) {
      const id = idMap.get(node.nodeId)!;
      // A pattern made from inserted copies is a new pattern, not a copy.
      const data = (withoutOrigin(node.data) ?? {}) as Record<string, unknown>;
      await tx.insert(nodes).values({ id, projectId, type: node.type, data });
      origins.nodes[node.nodeId] = origin(id, elementBase(node.type, fillName(data, copyName)));
      await tx.insert(nodeViews).values({
        nodeId: id,
        viewId: created.id,
        position: node.position,
        parentId: node.parentId ? idMap.get(node.parentId)! : null,
      });
    }
    if (edgeRows.length > 0) await tx.insert(edges).values(edgeRows.map(({ row }) => row));
    for (const { sourceId, row } of edgeRows) {
      if (sourceId) origins.edges[sourceId] = origin(row.id, relationshipBase(row.edgeType, row.data));
    }
    return origins;
  });
}

/** An empty pattern of a project or metamodel, to be drawn in its own diagram. */
export async function createEmptyPattern(
  projectId: number,
  pattern: { name: string; description?: string },
) {
  const project = await storage.getProject(projectId);
  if (!project) throw new PatternError("Project not found", 404);
  const [created] = await db
    .insert(views)
    .values({
      projectId,
      name: pattern.name.trim(),
      description: pattern.description?.trim() || null,
      viewType: "pattern",
    })
    .returning();
  if (!created) throw new Error("Failed to create pattern");
  return created;
}

const textOf = (data: unknown, key: "label" | "description") => {
  const value = (data as Record<string, unknown> | null)?.[key];
  return typeof value === "string" ? value : "";
};

/** What the pattern list shows of a pattern: its elements' names and what inserting it asks for. */
function summarize(flow: { nodes: FlowNodeWithPosition[]; edges: FlowEdge[] }) {
  const labels = flow.nodes.map((node) => textOf(node.data, "label").trim()).filter(Boolean);
  const slots = flow.nodes
    .map((node) => summarizeSlot(node))
    .filter((slot): slot is PatternSlotSummary => slot !== null);
  return { elementCount: flow.nodes.length, elementLabels: labels, ...blanksOf(flow.nodes), slots, featureModel: featureModelOf(flow) };
}

/**
 * The project's own patterns, then those of its referenced metamodels. Every
 * pattern's content is loaded at once (two queries), not pattern by pattern.
 */
export async function listPatterns(projectId: number): Promise<PatternListing[]> {
  const project = await storage.getProject(projectId);
  if (!project) return [];
  const owners = [project, ...(await referencedMetamodels(project.referencedMetamodels))];
  const patternsByOwner = await Promise.all(owners.map((owner) => storage.getPatterns(owner.id)));
  const flows = await storage.getFlows(patternsByOwner.flat().map((pattern) => pattern.id));
  return owners.flatMap((owner, index) =>
    patternsByOwner[index].map((pattern) => ({
      ...pattern,
      ...summarize(flows.get(pattern.id)!),
      projectName: owner.name,
      ownedByProject: owner.id === projectId,
    })),
  );
}

/** An existing element of the open diagram that takes a slot's place. */
export interface SlotBinding {
  slotId: string;
  nodeId: string;
  type: string;
  data?: unknown;
}

/**
 * Builds a fresh copy of a pattern for a diagram, centred on `position`. The
 * copy is not saved: the editor adds it to the open diagram (keeping unsaved
 * edits and undo history) and it is stored with the next save.
 */
export async function instantiatePattern(
  viewId: number,
  patternId: number,
  position: { x: number; y: number },
  name?: string,
  options: { bindings?: SlotBinding[]; anchor?: string; configuration?: string[]; values?: Record<string, string> } = {},
): Promise<{
  nodes: FlowNodeWithPosition[];
  edges: FlowEdge[];
  bound: { slotId: string; nodeId: string }[];
  filled: { id: string; data: unknown }[];
  reused: string[];
}> {
  const view = await storage.getView(viewId);
  if (!view || view.viewType !== "view") throw new PatternError("Diagram not found", 404);
  const pattern = await storage.getView(patternId);
  if (!pattern || pattern.viewType !== "pattern") throw new PatternError("Pattern not found", 404);
  const project = await storage.getProject(view.projectId);
  if (!project) throw new PatternError("Project not found", 404);
  if (project.projectType !== "instance") {
    throw new PatternError("Patterns can only be inserted into models", 400);
  }
  const usable = [project.id, ...(await referencedMetamodelChain(project.referencedMetamodels))];
  if (!usable.includes(pattern.projectId)) {
    throw new PatternError("Pattern is not available in this project", 400);
  }

  const stored = await storage.getFlow(pattern.id);
  const types = await typesOf(project);
  assertTypesKnown(stored.nodes, types.known, "in this project");
  const copyName = name?.trim() || undefined;
  const { flow, configuration } = configured(stored, options.configuration, fillsFrom(options.values, copyName));
  // Only what the pattern asks for is remembered.
  const given = fillsFrom(options.values);
  const values = Object.fromEntries(
    blanksOf(stored.nodes).blanks.flatMap((blank) => {
      const value = given.get(blank.name.toLowerCase());
      return value === undefined ? [] : [[blank.name, value]];
    }),
  );

  // Bound slots are not copied: their place is taken by an existing element.
  const boundTo = new Map<string, string>();
  const filled: { id: string; data: unknown }[] = [];
  for (const binding of options.bindings ?? []) {
    // A slot the chosen options leave out takes no element.
    if (!flow.nodes.some((node) => node.id === binding.slotId) && stored.nodes.some((node) => node.id === binding.slotId)) continue;
    const slotElement = flow.nodes.find((node) => node.id === binding.slotId);
    const slot = slotElement ? summarizeSlot(slotElement) : null;
    if (!slotElement || !slot) throw new PatternError("Only slots of the pattern can be bound", 400);
    if (boundTo.has(binding.slotId)) throw new PatternError(`Slot "${slot.label}" is bound twice`, 400);
    if ([...boundTo.values()].includes(binding.nodeId)) {
      throw new PatternError("One element can take the place of one slot only", 400);
    }
    if (!fitsSlot(slot, binding, types.fitMap)) {
      const label = (binding.data as { label?: unknown } | null)?.label;
      throw new PatternError(
        `${typeof label === "string" ? `"${label}"` : "The element"} does not fit slot "${slot.label}"` +
          (slot.typeLabel ? ` (needs a ${slot.typeLabel})` : ""),
        400,
      );
    }
    boundTo.set(binding.slotId, binding.nodeId);
    const data = fillEmptyValues(binding.data, slotElement.data);
    if (data) filled.push({ id: binding.nodeId, data });
  }
  if (options.anchor && !boundTo.has(options.anchor)) {
    throw new PatternError("The anchor must be a bound slot", 400);
  }

  // Shared elements the model already has are linked to, not copied again.
  const reusedFrom = new Map<string, { id: string; data: unknown }>();
  if (flow.nodes.some((node) => isSharedElement(node.data) && !boundTo.has(node.id))) {
    for (const row of await copiesInProject(project.id, pattern.id)) {
      const origin = originIn(row.data)!;
      if (origin.shared && !reusedFrom.has(origin.elementId)) reusedFrom.set(origin.elementId, row);
    }
  }

  const insertionId = randomUUID();
  const members = [...flow.nodes.map((node) => node.id), ...flow.edges.map((edge) => edge.id)];
  const origin = (elementId: string, base: Pick<PatternOrigin, "fingerprint" | "parts">): PatternOrigin => ({
    patternId: pattern.id,
    projectId: pattern.projectId,
    elementId,
    insertionId,
    ...(copyName ? { name: copyName } : {}),
    ...(Object.keys(values).length > 0 ? { values } : {}),
    ...base,
    members,
    ...(boundTo.size > 0 ? { bound: Object.fromEntries(boundTo) } : {}),
    ...(configuration ? { configuration } : {}),
  });
  const idMap = new Map(
    flow.nodes.map((node) => [
      node.id,
      boundTo.get(node.id) ?? reusedFrom.get(node.id)?.id ?? `node_${randomUUID()}`,
    ]),
  );
  const topLevel = flow.nodes.filter((node) => !node.parentId || !idMap.has(node.parentId));
  const xs = topLevel.map((node) => node.position.x);
  const ys = topLevel.map((node) => node.position.y);
  const anchorElement = options.anchor ? flow.nodes.find((node) => node.id === options.anchor) : undefined;
  // The pattern point that lands on `position`: its centre, or the anchor slot.
  const center = anchorElement
    ? anchorElement.position
    : {
        x: (Math.min(...xs) + Math.max(...xs)) / 2,
        y: (Math.min(...ys) + Math.max(...ys)) / 2,
      };

  const copiedNodes = flow.nodes.filter((node) => !boundTo.has(node.id)).map((node) => {
    const parentId = node.parentId ? idMap.get(node.parentId) : undefined;
    const data = fillName(withoutSlot(node.data), copyName);
    const shared = isSharedElement(node.data);
    const reused = reusedFrom.get(node.id);
    return {
      ...node,
      id: idMap.get(node.id)!,
      projectId: view.projectId,
      // Nested elements are positioned relative to their parent.
      position: parentId
        ? node.position
        : movedTo(node.position, {
            x: Math.round(position.x + node.position.x - center.x),
            y: Math.round(position.y + node.position.y - center.y),
          }),
      parentId: parentId ?? null,
      // A copy is a model element; only the pattern's element is a slot.
      // A shared element the model has already keeps its data (and origin).
      data: reused
        ? reused.data
        : {
            ...data,
            pattern: { ...origin(node.id, elementBase(node.type, data)), ...(shared ? { shared: true } : {}) },
          },
    };
  });
  const copiedEdges = flow.edges.map((edge) => ({
    ...edge,
    id: `edge_${randomUUID()}`,
    viewId,
    source: idMap.get(edge.source)!,
    target: idMap.get(edge.target)!,
    data: {
      ...withoutPresence(edge.data),
      pattern: origin(edge.id, relationshipBase(edge.edgeType, edge.data)),
    },
  }));
  const bound = [...boundTo].map(([slotId, nodeId]) => ({ slotId, nodeId }));
  return {
    nodes: copiedNodes,
    edges: copiedEdges,
    bound,
    filled,
    reused: [...reusedFrom.values()].map((node) => node.id),
  };
}

/** How many elements and relationships a review of a pattern's copies may compare, all inserts together. */
const MAX_COMPARED = 200_000;

/**
 * What changed in a pattern since the diagram's copies of it were inserted or
 * last updated, per insert. Nothing is changed: the editor shows the changes
 * for review and applies the ticked ones to the open diagram.
 */
export async function reviewPatternUpdate(
  viewId: number,
  patternId: number,
  diagram: { nodes: PlanNode[]; edges: PlanEdge[]; insertionIds?: string[] },
) {
  const view = await storage.getView(viewId);
  if (!view || view.viewType !== "view") throw new PatternError("Diagram not found", 404);
  const pattern = await storage.getView(patternId);
  if (!pattern || pattern.viewType !== "pattern") throw new PatternError("Pattern not found", 404);
  const project = await storage.getProject(view.projectId);
  if (!project) throw new PatternError("Project not found", 404);
  const usable = [project.id, ...(await referencedMetamodelChain(project.referencedMetamodels))];
  if (!usable.includes(pattern.projectId)) {
    throw new PatternError("Pattern is not available in this project", 400);
  }
  const flow = await storage.getFlow(pattern.id);
  assertTypesKnown(flow.nodes, await knownTypeIds(project), "in this project");
  // Each insert is compared with the pattern as configured, and filled in, when it was inserted (V5, V8).
  const keyOf = (origin: PatternOrigin) => JSON.stringify([origin.configuration ?? null, origin.values ?? null, origin.name ?? null]);
  const groups = new Map<string, { origin: PatternOrigin; reviewed: Set<string>; nodes: PlanNode[]; edges: PlanEdge[] }>();
  // What belongs to no insert of this pattern, and shared elements, help placing whatever insert is reviewed.
  // Shared elements must not make their insert look like one of another configuration (#378).
  const others: { nodes: PlanNode[]; edges: PlanEdge[] } = { nodes: [], edges: [] };
  const sort = <T extends PlanNode | PlanEdge>(items: T[], kind: "nodes" | "edges") => {
    for (const item of items) {
      const origin = originIn(item.data);
      if (!origin || origin.patternId !== pattern.id) {
        (others[kind] as T[]).push(item);
        continue;
      }
      const groupKey = keyOf(origin);
      const group = groups.get(groupKey) ?? { origin, reviewed: new Set<string>(), nodes: [], edges: [] };
      groups.set(groupKey, group);
      (group[kind] as T[]).push(item);
      if (!diagram.insertionIds || diagram.insertionIds.includes(origin.insertionId)) group.reviewed.add(origin.insertionId);
    }
  };
  sort(diagram.nodes, "nodes");
  sort(diagram.edges, "edges");
  const sharedCopies = diagram.nodes.filter((node) => {
    const origin = originIn(node.data);
    return origin?.patternId === pattern.id && origin.shared;
  });
  const insertions = [];
  let compared = 0;
  for (const { origin, reviewed, nodes, edges } of groups.values()) {
    if (reviewed.size === 0) continue;
    // Each insert is compared with the whole pattern, and placed among the elements around it.
    compared += reviewed.size * (flow.nodes.length + flow.edges.length) + (others.nodes.length + others.edges.length + sharedCopies.length) / 10;
    if (compared > MAX_COMPARED) throw new PatternError("These are too many copies of the pattern to compare at once. Update them in several steps.", 400);
    const asConfigured = configuredLeniently(flow, origin.configuration, fillsFrom(origin.values, origin.name));
    const own = new Set(nodes);
    insertions.push(
      ...planPatternUpdate(
        {
          id: pattern.id,
          nodes: asConfigured.nodes.map((node) => ({ ...node, parentId: node.parentId ?? null })),
          edges: asConfigured.edges,
        },
        {
          nodes: [...others.nodes, ...sharedCopies.filter((node) => !own.has(node)), ...nodes],
          edges: [...others.edges, ...edges],
          insertionIds: [...reviewed],
        },
        (kind) => `${kind}_${randomUUID()}`,
      ),
    );
  }
  return { patternName: pattern.name, insertions };
}

/**
 * The companions a project's elements can bring along: for each metamodel
 * type (in the project's metamodels, or in the metamodel itself) that names
 * one, the pattern and the slot the type fits.
 */
export async function listCompanions(projectId: number): Promise<CompanionListing[]> {
  const project = await storage.getProject(projectId);
  if (!project) throw new PatternError("Project not found", 404);
  const metamodels = [
    ...(project.projectType === "metamodel" ? [project.id] : []),
    ...(await referencedMetamodelChain(project.referencedMetamodels)),
  ];
  const { fitMap } = await typesOf(project);
  const patterns = new Map((await listPatterns(projectId)).map((pattern) => [pattern.id, pattern]));
  const result: CompanionListing[] = [];
  // The metamodels' type diagrams, loaded at once.
  const typeViews = (await Promise.all(metamodels.map((id) => storage.getViews(id))))
    .flat()
    .filter((view) => view.viewType !== "pattern");
  const flows = await storage.getFlows(typeViews.map((view) => view.id));
  for (const view of typeViews) {
    for (const node of flows.get(view.id)!.nodes) {
      if (!isMagicNodeType(node.type)) continue;
      const typeId = `mm:${view.projectId}:${node.id}`;
      const typeLabel = textOf(node.data, "label");
      for (const companion of companionsOf(node.data)) {
        const pattern = patterns.get(companion.patternId);
        if (!pattern) continue; // Deleted, or not available here.
        const slot = pattern.slots.find((candidate) =>
          fitsSlot(candidate, { type: candidate.kind, data: { typeId } }, fitMap),
        );
        if (!slot) continue;
        if (result.some((entry) => entry.typeId === typeId && entry.patternId === pattern.id)) continue;
        result.push({
          typeId,
          typeLabel,
          patternId: pattern.id,
          patternName: pattern.name,
          slotId: slot.elementId,
          diagram: companion.diagram?.trim() || null,
        });
      }
    }
  }
  return result;
}

/**
 * Adds a companion pattern for a saved model element into a concern diagram
 * (found by name, or created), where the element is placed as well. The
 * element takes the pattern's slot; `{name}` is filled with its name. Saved
 * at once: the concern diagram is not the one open in the editor.
 */
export async function addCompanion(nodeId: string, patternId: number, diagram: string) {
  const [element] = await db.select().from(nodes).where(eq(nodes.id, nodeId));
  if (!element) throw new PatternError("Save the diagram first: the element is not stored yet", 404);
  const project = await storage.getProject(element.projectId);
  if (!project || project.projectType !== "instance") {
    throw new PatternError("Companions are added to elements of models", 400);
  }
  const { parentMap } = await typesOf(project);
  const companion = (await listCompanions(project.id)).find(
    (entry) =>
      entry.patternId === patternId &&
      fitsSlot({ typeId: entry.typeId, kind: element.type }, { type: element.type, data: element.data }, parentMap),
  );
  if (!companion) throw new PatternError("This element's type does not bring that pattern along", 400);

  for (const copy of await copiesInProject(project.id, patternId)) {
    if (Object.values(originIn(copy.data)?.bound ?? {}).includes(nodeId)) {
      throw new PatternError(`"${companion.patternName}" was already added for this element`, 409);
    }
  }

  const name = diagram.trim();
  const existing = (await storage.getViews(project.id)).find(
    (view) => view.viewType === "view" && view.name.trim().toLowerCase() === name.toLowerCase(),
  );
  const target = existing ?? (await storage.createView({ projectId: project.id, name }));
  const flow = await storage.getFlow(target.id);
  const placed = flow.nodes.find((node) => node.id === nodeId);
  // Not there yet: the element goes to the right of what the diagram holds.
  const position = placed?.position ?? {
    x: flow.nodes.length > 0 ? Math.max(...flow.nodes.map((node) => node.position.x)) + 400 : 0,
    y: 0,
  };
  const label = textOf(element.data, "label").trim() || undefined;
  const copy = await instantiatePattern(target.id, patternId, position, label, {
    bindings: [{ slotId: companion.slotId, nodeId, type: element.type, data: element.data }],
    anchor: companion.slotId,
  });

  const present = new Set(flow.nodes.map((node) => node.id));
  const toNode = (node: { id: string; type: string; position: unknown; parentId?: string | null; data: unknown }) => ({
    id: node.id,
    type: node.type,
    position: node.position as { x: number; y: number },
    parentId: node.parentId ?? null,
    data: node.data,
  });
  const added = [
    ...(placed ? [] : [{ ...element, position, parentId: null }]),
    ...copy.nodes.filter((node) => !present.has(node.id)),
  ];
  const toEdge = (edge: FlowEdge) =>
    normalizeRelationship({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      edgeType: edge.edgeType,
      sourceHandle: edge.sourceHandle,
      targetHandle: edge.targetHandle,
      data: edge.data,
    });
  await storage.syncFlow(
    target.id,
    [...flow.nodes, ...added].map(toNode) as never,
    [...flow.edges, ...copy.edges].map(toEdge) as never,
  );
  return {
    viewId: target.id,
    viewName: target.name,
    created: copy.nodes.length - copy.reused.length,
    linked: copy.reused.length,
  };
}
