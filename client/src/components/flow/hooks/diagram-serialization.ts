import { matchesTypeStyle, withoutElementStyle } from "@shared/element-style";
import { currentKindLabel } from "@shared/metamodel-setup";
import { withoutCalculatedValues } from "@shared/related-formula";
import type { FlowData } from "@/components/layout/sidebar-parts/types";
import type { InsertFlowEdge, InsertFlowNode } from "@/hooks/use-flow";
import type { ProjectType } from "@shared/schema";
import { isMagicRelationType } from "@shared/metamodel-setup";
import { normalizeHandleId, normalizeRelationship } from "@shared/relationships";
import { movedTo, type Placement } from "@shared/placement";
import type { DiagramEdge, DiagramNode, NodeAttribute } from "../types";
import { recalculateDerivedAttributes } from "../utils/attribute-formula";
import { getEdgeMarkers, type CustomEdgeData } from "../edges/CustomEdges";

/*
 * Converting diagrams between the stored form (API) and the canvas form
 * (React Flow nodes/edges), and the signature used to detect unsaved changes.
 * Pure functions, tested in diagram-serialization.test.ts.
 */

type SerializableNode = {
  id: string;
  type?: string | null;
  position: Placement;
  /** Its interfaces are unfolded: on the canvas beside the position, stored in it. */
  unfolded?: boolean;
  data?: unknown;
  parentId?: string | null;
  /** Set by React Flow when the element is resized by hand. */
  width?: number;
  height?: number;
  style?: unknown;
};

type SerializableEdge = {
  id: string;
  source: string;
  target: string;
  edgeType?: unknown;
  type?: unknown;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  data?: unknown;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Object keys in a fixed order. The database (jsonb) returns keys in its own
 * order, not the one they were saved in, so the copy fetched after a save
 * would otherwise never compare equal to what was sent.
 */
const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonical);
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, canonical(value[key])]),
  );
};

/** A node's data as the signature compares it (calculated values and a copied type style left out). */
const comparedNodeData = (node: SerializableNode, type: string) => {
  // Calculated values follow from the rest, and a Related Formula's from
  // other elements: recalculating one is not an edit.
  const storedData = withoutCalculatedValues(node.data);
  // The size is compared on its own (see elementSize): data._nodeStyle is
  // only where it is stored, and is out of date on the canvas after a resize.
  const { _nodeStyle: _size, ...rawData } = isRecord(storedData) ? storedData : {};
  // An instance element that matches its type shows the type's style, which
  // the canvas copies onto it after loading. That copy is not an edit, so
  // the style is left out when comparing; matching or not still counts.
  const data =
    type === "part" && matchesTypeStyle(rawData)
      ? { ...withoutElementStyle(rawData), inheritStyle: true }
      : rawData;
  return {
    ...data,
    ...(currentKindLabel(data.type, { nodeType: node.type, typeId: data.typeId }) !== undefined
      ? { type: currentKindLabel(data.type, { nodeType: node.type, typeId: data.typeId }) }
      : {}),
  };
};

/*
 * The signature is taken on every change of the diagram, also on every step
 * of a drag. An element's data object stays the same while it is only moved,
 * so its part of the signature is kept per data object; so is a
 * relationship's, per relationship object.
 */
const nodeDataJson = new WeakMap<object, { nodeType: string | null | undefined; type: string; json: string }>();
const edgeJson = new WeakMap<object, string>();

const comparedNodeDataJson = (node: SerializableNode, type: string) => {
  const key = isRecord(node.data) ? node.data : null;
  const known = key ? nodeDataJson.get(key) : undefined;
  if (known && known.nodeType === node.type && known.type === type) return known.json;
  const json = JSON.stringify(canonical(comparedNodeData(node, type)));
  if (key) nodeDataJson.set(key, { nodeType: node.type, type, json });
  return json;
};

const comparedEdgeJson = (edge: SerializableEdge) => {
  const known = edgeJson.get(edge);
  if (known !== undefined) return known;
  const uncalculated = withoutCalculatedValues(edge.data);
  const data = isRecord(uncalculated) ? uncalculated : {};
  const edgeType = normalizeEdgeType(edge.edgeType ?? edge.type ?? data.edgeType);
  const json = JSON.stringify(
    canonical({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      edgeType,
      sourceHandle: normalizeHandleId("source", edge.sourceHandle),
      targetHandle: normalizeHandleId("target", edge.targetHandle),
      data: { ...data, edgeType },
    }),
  );
  edgeJson.set(edge, json);
  return json;
};

const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id);

/**
 * The diagram as a string that is equal exactly when two diagrams are the
 * same to the user: keys in a fixed order, elements and relationships sorted
 * by id. (The same as JSON of the canonical form, built from cached parts.)
 */
export const normalizeFlow = (
  nodes: SerializableNode[],
  edges: SerializableEdge[],
  projectType: ProjectType,
) => {
  const defaultType =
    projectType === "metamodel"
      ? "partdef"
      : "part";
  const nodeParts = [...nodes].sort(byId).map((node) => {
    const type = node.type || defaultType;
    const size = elementSize(node);
    // Keys in sorted order: data, id, parentId, position, size (only when set), type.
    return `{"data":${comparedNodeDataJson(node, type)},"id":${JSON.stringify(node.id)},"parentId":${JSON.stringify(node.parentId ?? null)},"position":${JSON.stringify(movedTo({ unfolded: node.unfolded || node.position.unfolded }, node.position))}${size ? `,"size":${JSON.stringify(size)}` : ""},"type":${JSON.stringify(type)}}`;
  });
  const edgeParts = [...edges].sort(byId).map(comparedEdgeJson);
  return `{"edges":[${edgeParts.join(",")}],"nodes":[${nodeParts.join(",")}]}`;
};

/**
 * Data with its Derived Formulas calculated. The stored values may be outdated
 * or missing in a file a script wrote, and the editor otherwise calculates
 * them only when an input is edited (#525).
 */
const withDerivedValues = (data: Record<string, unknown>): Record<string, unknown> => {
  if (!Array.isArray(data.attributes) || !data.attributes.every(isRecord)) return data;
  const attributes = data.attributes as unknown as NodeAttribute[];
  const calculated = recalculateDerivedAttributes(attributes);
  return calculated === attributes ? data : { ...data, attributes: calculated };
};

/** Stored diagram -> canvas: calculates Derived Formulas, restores sizes, canonical type labels, relationship styles and side handles. */
export function toCanvasGraph(flow: FlowData): { nodes: DiagramNode[]; edges: DiagramEdge[] } {
  const nodes: DiagramNode[] = flow.nodes.map((n) => {
    const { unfolded, ...position } = n.position as Placement;
    const nodeData = withDerivedValues(isRecord(n.data) ? n.data : {});
    const savedStyle = readSavedNodeStyle(nodeData._nodeStyle);
    return {
      id: n.id,
      type: n.type,
      position,
      ...(unfolded ? { unfolded } : {}),
      data: {
        ...nodeData,
        ...(currentKindLabel(nodeData.type, { nodeType: n.type, typeId: nodeData.typeId }) !== undefined
          ? { type: currentKindLabel(nodeData.type, { nodeType: n.type, typeId: nodeData.typeId }) }
          : {}),
      },
      ...(n.parentId ? { parentId: n.parentId, extent: "parent" as const } : {}),
      // Restore the size an element was resized to (saved as data._nodeStyle).
      ...(savedStyle ? { style: savedStyle } : {}),
    };
  });

  const edges: DiagramEdge[] = flow.edges.map((e) => {
    const edgeData = withDerivedValues(isRecord(e.data) ? e.data : {});
    const edgeType = normalizeEdgeType(e.edgeType);
    const { data, markerStart, markerEnd } = getEdgeMarkers({ ...edgeData, edgeType });
    return {
      id: e.id,
      source: e.source,
      target: e.target,
      sourceHandle: normalizeHandleId("source", e.sourceHandle),
      targetHandle: normalizeHandleId("target", e.targetHandle),
      type: edgeType,
      data,
      markerStart,
      markerEnd,
    };
  });
  return { nodes, edges };
}

/** Canvas -> what the save endpoint takes. Element sizes are kept in data._nodeStyle. */
export function toSavePayload(
  nodes: DiagramNode[],
  edges: DiagramEdge[],
  projectType: ProjectType,
): { nodes: InsertFlowNode[]; edges: InsertFlowEdge[] } {
  return {
    nodes: nodes.map((n) => {
      const size = elementSize(n);
      return {
        id: n.id,
        type: n.type || (projectType === "metamodel" ? "partdef" : "part"),
        position: movedTo(n, n.position),
        data: {
          ...n.data,
          ...(size ? { _nodeStyle: size } : {}),
        },
        parentId: n.parentId ?? null,
      };
    }) as InsertFlowNode[],
    // The server stores relationships in this canonical form (known type,
    // side handles, type mirrored in data); see shared/relationships.ts.
    edges: edges.map((e) =>
      normalizeRelationship({
        id: e.id,
        source: e.source,
        target: e.target,
        edgeType: e.type || e.data?.edgeType,
        sourceHandle: e.sourceHandle,
        targetHandle: e.targetHandle,
        data: e.data,
      }),
    ) as InsertFlowEdge[],
  };
}

/** Signature of a diagram's content, for "unsaved changes" (ignores selection and order). */
export const diagramSignature = (
  nodes: SerializableNode[] | DiagramNode[] | InsertFlowNode[],
  edges: SerializableEdge[] | DiagramEdge[] | InsertFlowEdge[],
  projectType: ProjectType,
) => normalizeFlow(nodes as SerializableNode[], edges as SerializableEdge[], projectType);

const normalizeEdgeType = (
  value: unknown,
): CustomEdgeData["edgeType"] =>
  isMagicRelationType(value)
    ? value
    : "association";

const numberOrUndefined = (...values: unknown[]) =>
  values.find((value): value is number => typeof value === "number");

/**
 * The size an element was given by hand, if any. Resizing it on the canvas
 * sets `width`/`height` (React Flow); a loaded diagram has it as `style`
 * (from data._nodeStyle); the save payload only in data._nodeStyle. Each
 * dimension is taken from the first of these that has it.
 */
export const elementSize = (node: SerializableNode): { width?: number; height?: number } | undefined => {
  const style = isRecord(node.style) ? node.style : {};
  const saved = isRecord(node.data) && isRecord(node.data._nodeStyle) ? node.data._nodeStyle : {};
  const width = numberOrUndefined(node.width, style.width, saved.width);
  const height = numberOrUndefined(node.height, style.height, saved.height);
  return width === undefined && height === undefined ? undefined : { width, height };
};

const readSavedNodeStyle = (
  value: unknown,
): { width?: number; height?: number } | undefined => {
  if (!isRecord(value)) return undefined;
  const width = typeof value.width === "number" ? value.width : undefined;
  const height = typeof value.height === "number" ? value.height : undefined;
  return width === undefined && height === undefined
    ? undefined
    : { width, height };
};
