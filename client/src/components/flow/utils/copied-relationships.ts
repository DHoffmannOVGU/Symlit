import { newEdgeId } from "@/lib/ids";
import type { DiagramEdge, DiagramNode } from "../types";

/** How far beside the original a pasted element is placed, both ways. */
export const PASTE_OFFSET = 40;

type Placed = Pick<DiagramNode, "id" | "parentId" | "position">;

/**
 * How far a paste moves the copied elements: one offset, or as many as it takes until none of
 * them lands exactly on an element that is there, such as the copies of the paste before (#506).
 */
export function pasteShift(copied: Placed[], current: Placed[]): number {
  const copiedIds = new Set(copied.map((node) => node.id));
  // What is inside a copied container goes into the new one, where nothing else is yet.
  const outermost = copied.filter((node) => !node.parentId || !copiedIds.has(node.parentId));
  const place = (parentId: string | undefined, x: number, y: number) => `${parentId ?? ""}:${Math.round(x)}:${Math.round(y)}`;
  const taken = new Set(current.map((node) => place(node.parentId, node.position.x, node.position.y)));
  let shift = PASTE_OFFSET;
  while (outermost.some(({ parentId, position }) => taken.has(place(parentId, position.x + shift, position.y + shift)))) {
    shift += PASTE_OFFSET;
  }
  return shift;
}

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
 * attribute values. A drawn route moves along with its ends, which were pasted
 * `shift` beside the originals.
 */
export function pastedRelationships(
  copied: DiagramEdge[],
  copiedNodes: Array<Pick<DiagramNode, "id" | "parentId">>,
  idMap: ReadonlyMap<string, string>,
  shift = PASTE_OFFSET,
): DiagramEdge[] {
  const parentOf = new Map(copiedNodes.map((node) => [node.id, node.parentId]));
  // What is pasted inside a pasted container moves with it as well.
  const shiftOf = (id: string): number => {
    const parent = parentOf.get(id);
    return parent && parentOf.has(parent) ? PASTE_OFFSET + shiftOf(parent) : shift;
  };
  return copied.map((edge) => {
    // No linked copy of the original's: changing one leaves the other alone.
    const { copyOf: _linked, route, ...data } = structuredClone(edge.data ?? {}) as NonNullable<DiagramEdge["data"]>;
    const moved = shiftOf(edge.source);
    const move = (point: { x: number; y: number }) => ({ ...point, x: point.x + moved, y: point.y + moved });
    const movedRoute =
      route && moved === shiftOf(edge.target)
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
