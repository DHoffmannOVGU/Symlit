/*
 * Experiment: the server side of a model written as sentences
 * (shared/written-model.ts). It gathers the words of a model's metamodels and
 * what the model already holds, and it adds what a text says to a diagram.
 */
import { randomUUID } from "node:crypto";
import { isTypeLevelRelationType } from "@shared/metamodel-setup";
import type { FlowEdgeInput, SyncFlowNodeInput } from "@shared/flow-inputs";
import { readText, type Reading, type Vocabulary, type WrittenAttribute } from "@shared/written-model";
import { storage } from "../storage";
import { METAMODEL_NODE_TYPES } from "./model-validation";
import { layoutView } from "./view-layout";

type Raw = Record<string, unknown>;
const recordOf = (value: unknown): Raw => (value && typeof value === "object" && !Array.isArray(value) ? (value as Raw) : {});
const textOf = (value: unknown) => (typeof value === "string" ? value : "");
const rawAttributes = (data: unknown): Raw[] => {
  const attributes = recordOf(data).attributes;
  return Array.isArray(attributes) ? attributes.filter((entry): entry is Raw => !!entry && typeof entry === "object") : [];
};
const writtenAttribute = (attribute: Raw): WrittenAttribute => ({
  ...(typeof attribute.id === "string" ? { id: attribute.id } : {}),
  name: textOf(attribute.name),
  ...(typeof attribute.type === "string" ? { type: attribute.type } : {}),
  ...(typeof attribute.unit === "string" && attribute.unit ? { unit: attribute.unit } : {}),
  ...(attribute.value != null && String(attribute.value) !== "" ? { value: String(attribute.value) } : {}),
  ...(Array.isArray(attribute.options) && attribute.options.length > 0 ? { options: attribute.options.map(String) } : {}),
});

/** The settings of an element's look that an element takes from its type (client/src/lib/element-style.ts). */
const STYLE_KEYS = ["icon", "color", "borderWidth", "borderStyle", "shape", "fill", "showTypeLabel", "descriptionOnCard"];

export interface WrittenContext {
  vocabulary: Vocabulary;
  /** A type's look and its attributes as stored (with those of the types it specializes), by type id. */
  typeData: Map<string, { style: Raw; attributes: Raw[] }>;
  /** A metamodel relationship's attributes as stored, by its id. */
  relationAttributes: Map<string, Raw[]>;
  /** The model's elements as stored, by id. */
  elementData: Map<string, { type: string; data: Raw }>;
  views: { id: number; name: string; elementIds: string[] }[];
}

/** Everything a text is read with, for one model. Null when the project does not exist. */
export async function writtenContext(projectId: number): Promise<WrittenContext | null> {
  const project = await storage.getProject(projectId);
  if (!project) return null;

  const metamodelIds: number[] = [];
  const queue = [...((project.referencedMetamodels as number[] | null) ?? [])];
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (metamodelIds.includes(id)) continue;
    const metamodel = await storage.getProject(id);
    if (!metamodel) continue;
    metamodelIds.push(id);
    queue.push(...((metamodel.referencedMetamodels as number[] | null) ?? []));
  }

  const types = new Map<string, { id: string; label: string; abstract: boolean; own: Raw[]; style: Raw }>();
  const parents = new Map<string, Set<string>>();
  const addParent = (child: string, parent: string) => {
    if (child === parent) return;
    parents.set(child, (parents.get(child) ?? new Set()).add(parent));
  };
  const relations = new Map<string, Vocabulary["relations"][number]>();
  const relationAttributes = new Map<string, Raw[]>();

  for (const metamodelId of project.projectType === "instance" ? metamodelIds : []) {
    const views = await storage.getViews(metamodelId);
    const flows = await storage.getFlows(views.map((view) => view.id));
    for (const view of views) {
      const flow = flows.get(view.id)!;
      const idOf = new Map<string, string>();
      for (const node of flow.nodes) {
        if (!METAMODEL_NODE_TYPES.has(node.type)) continue;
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
        const attributes = rawAttributes(data);
        relationAttributes.set(edge.id, attributes);
        relations.set(edge.id, {
          id: edge.id,
          label: textOf(data.label).trim(),
          edgeType: kind,
          sourceTypeId: source,
          targetTypeId: target,
          ...(attributes.length > 0 ? { attributes: attributes.map(writtenAttribute) } : {}),
        });
      }
    }
  }

  // A type's attributes: its own, then those of the types it specializes, nearest first.
  const typeData: WrittenContext["typeData"] = new Map();
  for (const type of Array.from(types.values())) {
    const collected: Raw[] = [];
    const ids = new Set<unknown>();
    const names = new Set<string>();
    const seen = new Set<string>();
    const walk = [type.id];
    while (walk.length > 0) {
      const current = walk.shift()!;
      if (seen.has(current)) continue;
      seen.add(current);
      for (const attribute of types.get(current)?.own ?? []) {
        const name = textOf(attribute.name).trim().toLowerCase();
        if (typeof attribute.id !== "string" || !name || ids.has(attribute.id) || names.has(name)) continue;
        ids.add(attribute.id);
        names.add(name);
        collected.push({
          ...attribute,
          value: typeof attribute.value === "string" ? attribute.value : "",
          unit: typeof attribute.unit === "string" ? attribute.unit : "",
          inheritedFrom: { nodeId: current, attrId: attribute.id },
        });
      }
      walk.push(...Array.from(parents.get(current) ?? []));
    }
    typeData.set(type.id, { style: type.style, attributes: collected });
  }

  const own = await storage.getProjectExportData(projectId);
  const elementData: WrittenContext["elementData"] = new Map();
  const relationships: Vocabulary["relationships"] = [];
  const views: WrittenContext["views"] = [];
  for (const view of own.views) {
    views.push({ id: view.id, name: view.name, elementIds: view.nodes.map((node) => node.id) });
    for (const node of view.nodes) {
      // Only the model's own elements: a type shown from a metamodel is not one.
      if (typeof node.projectId === "number" && node.projectId !== projectId) continue;
      if (!elementData.has(node.id)) elementData.set(node.id, { type: node.type, data: recordOf(node.data) });
    }
    for (const edge of view.edges) {
      const data = recordOf(edge.data);
      relationships.push({
        source: edge.source,
        target: edge.target,
        label: textOf(data.label).trim(),
        ...(typeof data.relationId === "string" && data.relationId ? { relationId: data.relationId } : {}),
        ...(rawAttributes(data).length > 0 ? { attributes: rawAttributes(data).map(writtenAttribute) } : {}),
      });
    }
  }

  return {
    vocabulary: {
      types: Array.from(types.values()).map((type) => ({
        id: type.id,
        label: type.label,
        ...(type.abstract ? { abstract: true } : {}),
        ...(typeof type.style.color === "string" ? { color: type.style.color } : {}),
        attributes: (typeData.get(type.id)?.attributes ?? []).map(writtenAttribute),
      })),
      relations: Array.from(relations.values()).filter((relation) => relation.label),
      parents: Object.fromEntries(Array.from(parents).map(([child, set]) => [child, Array.from(set)])),
      elements: Array.from(elementData).map(([id, element]) => ({
        id,
        name: textOf(element.data.label),
        ...(typeof element.data.typeId === "string" ? { typeId: element.data.typeId } : {}),
        attributes: rawAttributes(element.data).map(writtenAttribute),
      })),
      relationships,
    },
    typeData,
    relationAttributes,
    elementData,
    views,
  };
}

export interface WrittenResult {
  viewId: number;
  viewName: string;
  created: { elements: number; relationships: number; values: number };
  reading: Reading;
}

type WrittenValue = { id?: string; name: string; value: string };
const isValueOf = (attribute: Raw) => (value: WrittenValue) =>
  (!!value.id && value.id === attribute.id) || value.name.trim().toLowerCase() === textOf(attribute.name).trim().toLowerCase();

/** The attributes with the written values; `ofType` supplies an attribute of the type that the element was never given. */
const withValues = (attributes: Raw[], values: WrittenValue[], ofType: Raw[] = []): Raw[] => [
  ...attributes.map((attribute) => {
    const hit = values.find(isValueOf(attribute));
    return hit ? { ...attribute, value: hit.value } : attribute;
  }),
  ...ofType
    .filter((attribute) => !attributes.some((own) => isValueOf(own)({ id: textOf(attribute.id), name: textOf(attribute.name), value: "" })))
    .flatMap((attribute) => {
      const hit = values.find(isValueOf(attribute));
      return hit ? [{ ...attribute, value: hit.value }] : [];
    }),
];

/**
 * Adds what a text says to the model: into a new diagram, which is then laid
 * out, or into an existing one, where the new elements are set beside what is
 * there. Lines that could not be read are left out.
 */
export async function addWrittenText(
  projectId: number,
  text: string,
  target: { viewId?: number; viewName?: string },
): Promise<WrittenResult | { error: string } | null> {
  const context = await writtenContext(projectId);
  if (!context) return null;
  const reading = readText(text, context.vocabulary);
  const { counts } = reading;
  if (counts.newElements + counts.newRelationships + counts.newValues === 0) {
    return { error: "The text says nothing that the model does not have yet." };
  }
  const typeLabel = new Map(context.vocabulary.types.map((type) => [type.id, type.label]));
  const valuesOf = (key: string) =>
    reading.values.filter((value) => value.elementKey === key && !value.exists).map((value) => ({ id: value.attribute.id, name: value.attribute.name, value: value.value }));

  const idOf = new Map<string, string>();
  const created: SyncFlowNodeInput[] = [];
  const touched = new Map<string, SyncFlowNodeInput>();
  for (const element of reading.elements) {
    if (element.existingId) {
      idOf.set(element.key, element.existingId);
      continue;
    }
    if (!element.typeId) continue;
    const id = `node_${randomUUID()}`;
    idOf.set(element.key, id);
    const type = context.typeData.get(element.typeId);
    created.push({
      id,
      type: "part",
      position: { x: 0, y: 0 },
      data: {
        label: element.name,
        type: typeLabel.get(element.typeId) ?? "",
        typeId: element.typeId,
        ...(type?.style ?? {}),
        inheritStyle: true,
        attributes: withValues(type?.attributes ?? [], valuesOf(element.key)),
      },
    });
  }

  const edges: FlowEdgeInput[] = [];
  const used = new Set<string>();
  for (const relationship of reading.relationships) {
    const source = idOf.get(relationship.sourceKey);
    const targetId = idOf.get(relationship.targetKey);
    if (relationship.exists || !source || !targetId) continue;
    used.add(source).add(targetId);
    const attributes = withValues(context.relationAttributes.get(relationship.relation.id) ?? [], relationship.attributes);
    const edgeType = relationship.relation.edgeType as NonNullable<FlowEdgeInput["edgeType"]>;
    edges.push({
      id: `edge_${randomUUID()}`,
      source,
      target: targetId,
      edgeType,
      data: {
        edgeType,
        label: relationship.relation.label,
        relationId: relationship.relation.id,
        ...(attributes.length > 0 ? { attributes: attributes as NonNullable<NonNullable<FlowEdgeInput["data"]>["attributes"]> } : {}),
      },
    });
  }

  // Elements of the model that the text gives a value, or that a new relationship ends at.
  for (const element of reading.elements) {
    if (!element.existingId) continue;
    const stored = context.elementData.get(element.existingId);
    if (!stored) continue;
    const values = valuesOf(element.key);
    if (values.length === 0 && !used.has(element.existingId)) continue;
    touched.set(element.existingId, {
      id: element.existingId,
      type: stored.type,
      position: { x: 0, y: 0 },
      data: {
        ...stored.data,
        attributes: withValues(rawAttributes(stored.data), values, element.typeId ? context.typeData.get(element.typeId)?.attributes : []),
      },
    });
  }

  let viewId = target.viewId;
  let viewName = "";
  let nodes: SyncFlowNodeInput[];
  let allEdges: FlowEdgeInput[];
  if (viewId !== undefined) {
    const view = await storage.getView(viewId);
    if (!view || view.projectId !== projectId) return { error: "The diagram is not one of this model." };
    viewName = view.name;
    const flow = await storage.getFlow(viewId);
    const placed = new Set(flow.nodes.map((node) => node.id));
    const right = flow.nodes.reduce((most, node) => Math.max(most, node.position.x + 220), 0);
    const top = flow.nodes.reduce((least, node) => Math.min(least, node.position.y), flow.nodes.length > 0 ? Infinity : 0);
    const fresh = [...created, ...Array.from(touched.values()).filter((node) => !placed.has(node.id))];
    fresh.forEach((node, index) => {
      node.position = { x: right + 80 + (index % 3) * 240, y: top + Math.floor(index / 3) * 170 };
    });
    nodes = [
      ...flow.nodes.map((node) => ({
        id: node.id,
        type: node.type,
        position: node.position,
        data: (touched.get(node.id)?.data ?? node.data) as SyncFlowNodeInput["data"],
        parentId: node.parentId ?? null,
      })),
      ...fresh,
    ];
    allEdges = [...(flow.edges as unknown as FlowEdgeInput[]), ...edges];
    await storage.syncFlow(viewId, nodes, allEdges);
  } else {
    viewName = (target.viewName ?? "").trim() || "Written model";
    const view = await storage.createView({ projectId, name: viewName, description: "Added from a text" });
    viewId = view.id;
    nodes = [...created, ...Array.from(touched.values())];
    await storage.syncFlow(viewId, nodes, edges);
    await layoutView(viewId, {});
  }

  return {
    viewId,
    viewName,
    created: { elements: created.length, relationships: edges.length, values: counts.newValues },
    reading,
  };
}
