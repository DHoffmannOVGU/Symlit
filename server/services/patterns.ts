import { randomUUID } from "node:crypto";
import { normalizeRelationship } from "@shared/relationships";
import type { PatternEdgeInput, PatternNodeInput } from "@shared/flow-inputs";
import type { FlowEdge, FlowNodeWithPosition, Project } from "@shared/schema";
import { PATTERN_NAME_PLACEHOLDER, type PatternListing } from "@shared/routes";
import { db } from "../db";
import { edges, nodes, nodeViews, views } from "@shared/schema";
import { storage } from "../storage";
import { METAMODEL_NODE_TYPES, resolveMetamodel } from "./model-validation";
import { buildParentMap, buildParentMapFromNodes, mergeParentMaps } from "@shared/metamodel-inheritance";
import { fillEmptyValues, fitsSlot, summarizeSlot, type PatternSlotSummary } from "@shared/patterns";
import {
  elementFingerprint,
  fillName,
  planPatternUpdate,
  relationshipFingerprint,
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
 * - Element names and descriptions may contain `{name}`, filled in on insert.
 * - Slots: elements marked `data.slot` can be bound to existing elements of
 *   the diagram on insert. A bound slot is not copied; relationships to it
 *   end at the bound element, whose empty attribute values it fills.
 */

export interface CreatePatternInput {
  name: string;
  description?: string;
  nodes: PatternNodeInput[];
  edges: PatternEdgeInput[];
}

function withoutOrigin(data: unknown) {
  if (typeof data !== "object" || data === null) return data;
  const { pattern: _origin, ...rest } = data as Record<string, unknown>;
  return rest;
}

function withoutSlot(data: unknown): Record<string, unknown> {
  const { slot: _slot, ...rest } = (data ?? {}) as Record<string, unknown>;
  return rest;
}

class PatternError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Ids of the metamodels a project references, directly or through other metamodels. */
export async function referencedMetamodelChain(referenced: number[] | null | undefined) {
  const chain: number[] = [];
  const queue = [...(referenced ?? [])];
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (chain.includes(id)) continue;
    const project = await storage.getProject(id);
    if (!project) continue;
    chain.push(id);
    queue.push(...(project.referencedMetamodels ?? []));
  }
  return chain;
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
  const parentMap = mergeParentMaps(
    buildParentMap(
      resolved.relationEdges.map((edge) => ({
        edgeType: edge.edgeType || "association",
        sourceTypeId: edge.sourceTypeId || "",
        targetTypeId: edge.targetTypeId || "",
      })),
    ),
    buildParentMapFromNodes(resolved.typeParents),
  );
  return { known: new Set(resolved.typeNodes.map((type) => type.id)), parentMap };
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
    if (element.type && METAMODEL_NODE_TYPES.has(element.type)) {
      throw new PatternError("Patterns contain model elements, not type definitions", 400);
    }
    const data = (element.data ?? {}) as { typeId?: unknown; label?: unknown };
    if (typeof data.typeId === "string" && !known.has(data.typeId)) {
      const label = typeof data.label === "string" ? `"${data.label}" ` : "";
      throw new PatternError(`Element ${label}uses a type that is not known ${where}`, 400);
    }
  }
}

export async function createPattern(projectId: number, pattern: CreatePatternInput): Promise<void> {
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

  await db.transaction(async (tx) => {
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
    for (const node of pattern.nodes) {
      const id = idMap.get(node.nodeId)!;
      // A pattern made from inserted copies is a new pattern, not a copy.
      const data = (withoutOrigin(node.data) ?? {}) as Record<string, unknown>;
      await tx.insert(nodes).values({ id, projectId, type: node.type, data });
      await tx.insert(nodeViews).values({
        nodeId: id,
        viewId: created.id,
        position: node.position,
        parentId: node.parentId ? idMap.get(node.parentId)! : null,
      });
    }
    if (pattern.edges.length > 0) {
      await tx.insert(edges).values(
        pattern.edges.map((edge) => ({
          ...normalizeRelationship({ ...edge, data: withoutOrigin(edge.data) }),
          id: `edge_${randomUUID()}`,
          viewId: created.id,
          source: idMap.get(edge.source)!,
          target: idMap.get(edge.target)!,
        })),
      );
    }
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

/** What the pattern list shows of a pattern: its elements' names and whether it asks for a name. */
async function summarize(patternId: number) {
  const flow = await storage.getFlow(patternId);
  const labels = flow.nodes.map((node) => textOf(node.data, "label").trim()).filter(Boolean);
  const asksForName = flow.nodes.some(
    (node) =>
      textOf(node.data, "label").includes(PATTERN_NAME_PLACEHOLDER) ||
      textOf(node.data, "description").includes(PATTERN_NAME_PLACEHOLDER),
  );
  const slots = flow.nodes
    .map((node) => summarizeSlot(node))
    .filter((slot): slot is PatternSlotSummary => slot !== null);
  return { elementCount: flow.nodes.length, elementLabels: labels, asksForName, slots };
}

/** The project's own patterns, then those of its referenced metamodels. */
export async function listPatterns(projectId: number): Promise<PatternListing[]> {
  const project = await storage.getProject(projectId);
  if (!project) return [];
  const result: PatternListing[] = [];
  for (const id of [projectId, ...(await referencedMetamodelChain(project.referencedMetamodels))]) {
    const owner = id === projectId ? project : await storage.getProject(id);
    if (!owner) continue;
    for (const pattern of await storage.getPatterns(id)) {
      result.push({
        ...pattern,
        ...(await summarize(pattern.id)),
        projectName: owner.name,
        ownedByProject: id === projectId,
      });
    }
  }
  return result;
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
  options: { bindings?: SlotBinding[]; anchor?: string } = {},
): Promise<{
  nodes: FlowNodeWithPosition[];
  edges: FlowEdge[];
  bound: { slotId: string; nodeId: string }[];
  filled: { id: string; data: unknown }[];
}> {
  const view = await storage.getView(viewId);
  if (!view || view.viewType !== "view") throw new PatternError("View not found", 404);
  const pattern = await storage.getView(patternId);
  if (!pattern || pattern.viewType !== "pattern") throw new PatternError("Pattern not found", 404);
  const project = await storage.getProject(view.projectId);
  if (!project) throw new PatternError("Project not found", 404);
  if (project.projectType !== "instance") {
    throw new PatternError("Patterns can only be inserted into instance models", 400);
  }
  const usable = [project.id, ...(await referencedMetamodelChain(project.referencedMetamodels))];
  if (!usable.includes(pattern.projectId)) {
    throw new PatternError("Pattern is not available in this project", 400);
  }

  const flow = await storage.getFlow(pattern.id);
  const types = await typesOf(project);
  assertTypesKnown(flow.nodes, types.known, "in this project");

  // Bound slots are not copied: their place is taken by an existing element.
  const boundTo = new Map<string, string>();
  const filled: { id: string; data: unknown }[] = [];
  for (const binding of options.bindings ?? []) {
    const slotElement = flow.nodes.find((node) => node.id === binding.slotId);
    const slot = slotElement ? summarizeSlot(slotElement) : null;
    if (!slotElement || !slot) throw new PatternError("Only slots of the pattern can be bound", 400);
    if (boundTo.has(binding.slotId)) throw new PatternError(`Slot "${slot.label}" is bound twice`, 400);
    if ([...boundTo.values()].includes(binding.nodeId)) {
      throw new PatternError("One element can take the place of one slot only", 400);
    }
    if (!fitsSlot(slot, binding, types.parentMap)) {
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

  const insertionId = randomUUID();
  const copyName = name?.trim() || undefined;
  const members = [...flow.nodes.map((node) => node.id), ...flow.edges.map((edge) => edge.id)];
  const origin = (elementId: string, fingerprint: string): PatternOrigin => ({
    patternId: pattern.id,
    projectId: pattern.projectId,
    elementId,
    insertionId,
    ...(copyName ? { name: copyName } : {}),
    fingerprint,
    members,
    ...(boundTo.size > 0 ? { bound: Object.fromEntries(boundTo) } : {}),
  });
  const idMap = new Map(
    flow.nodes.map((node) => [node.id, boundTo.get(node.id) ?? `node_${randomUUID()}`]),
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
    return {
      ...node,
      id: idMap.get(node.id)!,
      projectId: view.projectId,
      // Nested elements are positioned relative to their parent.
      position: parentId
        ? node.position
        : {
            x: Math.round(position.x + node.position.x - center.x),
            y: Math.round(position.y + node.position.y - center.y),
          },
      parentId: parentId ?? null,
      // A copy is a model element; only the pattern's element is a slot.
      data: { ...data, pattern: origin(node.id, elementFingerprint(node.type, data)) },
    };
  });
  const copiedEdges = flow.edges.map((edge) => ({
    ...edge,
    id: `edge_${randomUUID()}`,
    viewId,
    source: idMap.get(edge.source)!,
    target: idMap.get(edge.target)!,
    data: {
      ...((edge.data ?? {}) as Record<string, unknown>),
      pattern: origin(edge.id, relationshipFingerprint(edge.edgeType, edge.data)),
    },
  }));
  const bound = [...boundTo].map(([slotId, nodeId]) => ({ slotId, nodeId }));
  return { nodes: copiedNodes, edges: copiedEdges, bound, filled };
}

/**
 * What changed in a pattern since the diagram's copies of it were inserted or
 * last updated, per insert. Nothing is changed: the editor shows the changes
 * for review and applies the ticked ones to the open diagram.
 */
export async function reviewPatternUpdate(
  viewId: number,
  patternId: number,
  diagram: { nodes: PlanNode[]; edges: PlanEdge[] },
) {
  const view = await storage.getView(viewId);
  if (!view || view.viewType !== "view") throw new PatternError("View not found", 404);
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
  const insertions = planPatternUpdate(
    {
      id: pattern.id,
      nodes: flow.nodes.map((node) => ({ ...node, parentId: node.parentId ?? null })),
      edges: flow.edges,
    },
    diagram,
    (kind) => `${kind}_${randomUUID()}`,
  );
  return { patternName: pattern.name, insertions };
}
