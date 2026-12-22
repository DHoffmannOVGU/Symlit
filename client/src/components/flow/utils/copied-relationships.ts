import { newEdgeId } from "@/lib/ids";
import type { DiagramEdge, DiagramNode } from "../types";

/** How far beside the original a pasted element is placed, both ways. */
export const PASTE_OFFSET = 40;

/** The relationships between copied elements, and how many lead from them to others (those are not copied). */
export function relationshipsBetween(edges: DiagramEdge[], copiedIds: ReadonlySet<string>) {
  const between: DiagramEdge[] = [];
  let leadingOut = 0;
  for (const edge of edges) {
    const ends = Number(copiedIds.has(edge.source)) + Number(copiedIds.has(edge.target));
    if (ends === 2) between.push(structuredClone(edge));
    else if (ends === 1) leadingOut += 1;
  }
  return { between, leadingOut };
}

/**
 * Copied relationships as pasted: relationships of their own between the
 * pasted elements (`idMap`: copied id → pasted id), with their own copy of the
 * attribute values. A drawn route moves along with its ends.
 */
export function pastedRelationships(
  copied: DiagramEdge[],
  copiedNodes: Array<Pick<DiagramNode, "id" | "parentId">>,
  idMap: ReadonlyMap<string, string>,
): DiagramEdge[] {
  const parentOf = new Map(copiedNodes.map((node) => [node.id, node.parentId]));
  // What is pasted inside a pasted container moves with it as well.
  const shiftOf = (id: string): number => {
    const parent = parentOf.get(id);
    return PASTE_OFFSET + (parent && parentOf.has(parent) ? shiftOf(parent) : 0);
  };
  return copied.map((edge) => {
    // No linked copy of the original's: changing one leaves the other alone.
    const { copyOf: _linked, route, ...data } = structuredClone(edge.data ?? {}) as NonNullable<DiagramEdge["data"]>;
    const shift = shiftOf(edge.source);
    const move = (point: { x: number; y: number }) => ({ ...point, x: point.x + shift, y: point.y + shift });
    const movedRoute =
      route && shift === shiftOf(edge.target)
        ? { ...route, points: route.points.map(move), ...(route.label ? { label: move(route.label) } : {}) }
        : undefined;
    return {
      ...edge,
      id: newEdgeId(),
      source: idMap.get(edge.source)!,
      target: idMap.get(edge.target)!,
      selected: false,
      data: { ...data, ...(movedRoute ? { route: movedRoute } : {}) } as DiagramEdge["data"],
    };
  });
}
