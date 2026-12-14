/*
 * Magic layout for a diagram: turns a diagram's elements and relationships
 * into the input of the layout engine (magic-layout.ts) and its result into
 * positions, sides and routes the editor and the store understand.
 */
import type { z } from "zod";
import type { EdgeRoute } from "@shared/edge-route";
import { normalizeHandleId, quantityLabel, relationshipQuantity, type HandleSide } from "@shared/relationships";
import { flowSyncInputSchema, type layoutInputSchema, type layoutResponseSchema } from "@shared/routes";
import { storage } from "../storage";
import { magicLayout, type LayoutDirection, type LayoutEdgeInput, type LayoutNodeInput } from "./magic-layout";

type LayoutInput = z.infer<typeof layoutInputSchema>;
type LayoutResponse = z.infer<typeof layoutResponseSchema>;
type Size = { width: number; height: number };

const recordOf = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/**
 * The size the editor draws an element at, as well as the server can tell
 * without drawing it: the size it was resized to, else the card's usual size
 * for its name (cards grow with long names, up to a limit). The editor sends
 * the real sizes instead; small differences are absorbed when routes are drawn.
 */
export function estimateElementSize(data: unknown): Size {
  const record = recordOf(data);
  const style = recordOf(record._nodeStyle);
  if (typeof style.width === "number" && typeof style.height === "number") {
    return { width: style.width, height: style.height };
  }
  const label = typeof record.label === "string" ? record.label : "";
  const width = label.length <= 18 ? 184 : Math.min(304, Math.round(label.length * 9.6 + 50));
  // A model element can carry tags from rules, which the server does not know:
  // room for one row of them. A line that ends a little short is drawn to fit.
  const tags = typeof record.typeId === "string" ? 29 : 0;
  return { width, height: (label.length > 28 ? 122 : 119) + tags };
}

/** Whether a type element of a metamodel is a Behavior or an Event. */
const isActiveType = (node: { type?: string | null; data?: unknown }) => {
  const kind = recordOf(node.data).type;
  return node.type === "actiondef" || node.type === "eventdef" || kind === "Behavior" || kind === "Action" || kind === "Event";
};

/**
 * The element types (`mm:<project>:<element>`) of a model's metamodels, and of
 * the metamodels they build on, that are Behaviors or Events: the elements of
 * these types are the ones a flow runs through.
 */
export async function activeTypeIds(projectId: number): Promise<Set<string>> {
  const active = new Set<string>();
  const project = await storage.getProject(projectId);
  const queue = [...(((project?.referencedMetamodels as number[] | null) ?? []))];
  const seen = new Set<number>();
  while (queue.length > 0) {
    const metamodelId = queue.shift()!;
    if (seen.has(metamodelId)) continue;
    seen.add(metamodelId);
    const metamodel = await storage.getProject(metamodelId);
    if (!metamodel) continue;
    queue.push(...(((metamodel.referencedMetamodels as number[] | null) ?? [])));
    for (const view of await storage.getViews(metamodelId)) {
      const flow = await storage.getFlow(view.id);
      for (const node of flow.nodes) {
        if (!isActiveType(node)) continue;
        const owner = (node as { projectId?: number | null }).projectId ?? metamodelId;
        active.add(`mm:${owner}:${node.id}`);
      }
    }
  }
  return active;
}

/** Supertypes and realized types sit above the types that point at them. */
const POINTS_UP = new Set(["generalization", "realization"]);

const labelOf = (data: Record<string, unknown>) => {
  const label = typeof data.label === "string" ? data.label.trim() : "";
  const multiplicity = typeof data.multiplicity === "string" && data.multiplicity.trim() ? `[${data.multiplicity.trim()}]` : "";
  const quantity = relationshipQuantity(data);
  // A decision's outcome is written on the line too (#219).
  const outcome = typeof data.outcome === "string" ? data.outcome.trim() : "";
  return [label, multiplicity, quantity === undefined ? "" : quantityLabel(quantity), outcome].filter(Boolean).join(" · ") || undefined;
};

type DiagramNode = { id: string; data?: unknown; position?: { x: number; y: number }; parentId?: string | null; type?: string };
type DiagramEdge = { id: string; source: string; target: string; edgeType?: string | null; data?: unknown };

/** Lays out the given elements and relationships; nothing is read from or written to the store. */
export async function layoutDiagram(
  nodes: DiagramNode[],
  edges: DiagramEdge[],
  options: {
    direction?: LayoutDirection;
    sizes?: Record<string, Size>;
    /** Element types that are Behaviors or Events (see activeTypeIds): their elements carry the flow. */
    activeTypes?: Set<string>;
  } = {},
): Promise<Omit<LayoutResponse, "saved" | "revision">> {
  // Elements inside another element move with it; they and their relationships are left as they are.
  const top = nodes.filter((node) => !node.parentId);
  const layoutNodes: LayoutNodeInput[] = top.map((node) => {
    const data = recordOf(node.data);
    const size = options.sizes?.[node.id] ?? estimateElementSize(data);
    return {
      id: node.id,
      width: Math.max(20, size.width),
      height: Math.max(20, size.height),
      group: typeof data.typeId === "string" ? data.typeId : (node.type ?? ""),
      label: typeof data.label === "string" ? data.label : undefined,
      active: typeof data.typeId === "string" && (options.activeTypes?.has(data.typeId) ?? false),
    };
  });
  const layoutEdges: LayoutEdgeInput[] = edges.map((edge) => {
    const data = recordOf(edge.data);
    const kind = typeof data.edgeType === "string" ? data.edgeType : (edge.edgeType ?? "");
    return { id: edge.id, source: edge.source, target: edge.target, reversed: POINTS_UP.has(kind), label: labelOf(data) };
  });
  // The picture stays where it was: its top-left corner does not move.
  const placed = top.filter((node) => node.position);
  const origin =
    placed.length > 0
      ? { x: Math.min(...placed.map((node) => node.position!.x)), y: Math.min(...placed.map((node) => node.position!.y)) }
      : { x: 0, y: 0 };
  const result = await magicLayout(layoutNodes, layoutEdges, { direction: options.direction, origin });
  return {
    direction: result.direction,
    grids: result.grids,
    nodes: Array.from(result.positions, ([id, position]) => ({ id, position })),
    edges: Array.from(result.edges, ([id, edge]) => ({
      id,
      sourceHandle: edge.sourceSide,
      targetHandle: edge.targetSide,
      sourceAnchor: { side: edge.sourceSide, offset: edge.sourceOffset },
      targetAnchor: { side: edge.targetSide, offset: edge.targetOffset },
      route: edge.route,
    })),
  };
}

/** Applies a layout to relationship data: the new sides and route, and no route where the layout gave none. */
export function applyEdgeLayout<T extends { id: string; sourceHandle?: string | null; targetHandle?: string | null; data?: unknown }>(
  edge: T,
  layout: { sourceHandle: HandleSide; targetHandle: HandleSide; sourceAnchor: unknown; targetAnchor: unknown; route: EdgeRoute } | undefined,
): T {
  const { route: _route, ...data } = recordOf(edge.data);
  if (!layout) return edge.data && "route" in recordOf(edge.data) ? { ...edge, data } : edge;
  return {
    ...edge,
    sourceHandle: layout.sourceHandle,
    targetHandle: layout.targetHandle,
    // Right-angled also once an element is moved and the route no longer applies.
    data: { ...data, pathType: "smoothstep", sourceAnchor: layout.sourceAnchor, targetAnchor: layout.targetAnchor, route: layout.route },
  };
}

/**
 * Lays out a stored diagram and saves the result, or, with `preview`, lays out
 * the diagram as given and saves nothing (the editor applies it itself, so it
 * can be undone there). Returns null when the diagram does not exist.
 */
export async function layoutView(viewId: number, input: LayoutInput): Promise<LayoutResponse | null> {
  const view = await storage.getView(viewId);
  if (!view) return null;
  const activeTypes = await activeTypeIds(view.projectId);
  if (input.preview) {
    const result = await layoutDiagram(
      input.preview.nodes.map((node) => ({ id: node.id, parentId: node.parentId, position: node.position, type: node.type, data: node.data })),
      input.preview.edges,
      { direction: input.direction, activeTypes, sizes: Object.fromEntries(input.preview.nodes.filter((node) => node.width && node.height).map((node) => [node.id, { width: node.width!, height: node.height! }])) },
    );
    return { ...result, saved: false };
  }
  const flow = await storage.getFlow(viewId);
  const result = await layoutDiagram(flow.nodes, flow.edges, { direction: input.direction, sizes: input.sizes, activeTypes });
  const positions = new Map(result.nodes.map((node) => [node.id, node.position]));
  const routed = new Map(result.edges.map((edge) => [edge.id, edge]));
  const payload = flowSyncInputSchema.parse({
    nodes: flow.nodes.map((node) => ({
      id: node.id,
      type: node.type,
      position: positions.get(node.id) ?? node.position,
      data: recordOf(node.data),
      parentId: node.parentId ?? null,
    })),
    edges: flow.edges.map((edge) => {
      const next = applyEdgeLayout(edge, routed.get(edge.id));
      return {
        id: next.id,
        source: next.source,
        target: next.target,
        ...(next.edgeType ? { edgeType: next.edgeType } : {}),
        sourceHandle: normalizeHandleId("source", next.sourceHandle),
        targetHandle: normalizeHandleId("target", next.targetHandle),
        data: next.data ?? null,
      };
    }),
    ...(input.baseRevision !== undefined ? { baseRevision: input.baseRevision } : {}),
  });
  const { revision } = await storage.syncFlow(viewId, payload.nodes, payload.edges, { baseRevision: payload.baseRevision });
  return { ...result, saved: true, revision };
}
