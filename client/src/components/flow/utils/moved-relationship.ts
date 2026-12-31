import { attributesForRelationChange } from "@/lib/type-attributes";
import { metaRelationIdOf } from "@shared/related-formula";
import type { PartDefEdge } from "../hooks/useMetamodelParts";
import type { CustomEdgeData, DiagramEdge } from "../types";
import { getEdgeMarkers, getEdgeSemanticDefaults, type NodeRect } from "./edge-utils";
import { chosenRelation, relationAfterReverse, type RelationChoice } from "./relationship-defaults";

/*
 * One end of a relationship moved to another element (#658): dragged there by
 * its handle, it takes its label, values and look along.
 */

type Point = { x: number; y: number };

/**
 * The element a dragged end would go to: the innermost one under the pointer,
 * unless that is the one it is on, the relationship's other end, or a
 * container around the element it is on (its end slides along the edge there).
 * `margin`: the handles stand half outside their card.
 */
export function elementForEnd(point: Point, rects: Iterable<readonly [string, NodeRect | null]>, from: string, otherEnd: string, margin: number): string | null {
  let found: { id: string; rect: NodeRect } | null = null;
  let own: NodeRect | null = null;
  const holds = (rect: NodeRect, { x, y }: Point, by: number) => x >= rect.x - by && x <= rect.x + rect.width + by && y >= rect.y - by && y <= rect.y + rect.height + by;
  for (const [id, rect] of rects) {
    if (!rect) continue;
    if (id === from) own = rect;
    if (holds(rect, point, margin) && (!found || rect.width * rect.height < found.rect.width * found.rect.height)) found = { id, rect };
  }
  if (!found || found.id === from || found.id === otherEnd) return null;
  if (own && holds(found.rect, { x: own.x + own.width / 2, y: own.y + own.height / 2 }, 0)) return null;
  return found.id;
}

/**
 * The relationship between its new two elements, given what the metamodel
 * lets it be there. It stays what it is where that is allowed, becomes the one
 * the metamodel has instead where that is clear, and otherwise keeps its name
 * and is no longer the metamodel's (`allowed: false`, which Validate reports).
 */
export function movedRelationship(edge: DiagramEdge, choice: RelationChoice): { edge: DiagramEdge; allowed: boolean } {
  // Which attributes of two concepts correspond says nothing about another concept.
  const { route: _route, correspondences: _pairs, relationCorrespondences: _relations, ...kept } = edge.data ?? { edgeType: "association" };
  if (choice.free) return { edge: { ...edge, data: kept }, allowed: true };
  const same = chosenRelation(kept, choice.relations);
  const relation = same ?? relationAfterReverse(kept, choice.relations);
  if (!relation) return { edge: { ...edge, data: { ...kept, relationId: undefined } }, allowed: false };
  const relationId = metaRelationIdOf(relation.id);
  if (same && relationId === kept.relationId) return { edge: { ...edge, data: kept }, allowed: true };
  const { data, markerStart, markerEnd } = getEdgeMarkers({
    ...kept,
    ...(relation.edgeType !== kept.edgeType ? getEdgeSemanticDefaults(relation.edgeType) : {}),
    edgeType: relation.edgeType,
    label: relation.label,
    relationId,
    attributes: attributesForRelationChange(kept.attributes, relation),
  } as CustomEdgeData);
  return { edge: { ...edge, type: data.edgeType, data, markerStart, markerEnd }, allowed: true };
}

/** What is said once the end is on its new element. */
export function movedNotice(
  label: { before?: string; after?: string },
  allowed: boolean,
  names: { source: string; target: string; sourceType: string; targetType: string },
  relations: Array<Pick<PartDefEdge, "label" | "edgeType">>,
): { title: string; description: string } {
  const quoted = (name: string | undefined) => (name?.trim() ? `"${name.trim()}"` : "");
  if (!allowed) {
    const others = Array.from(new Set(relations.map((relation) => quoted(relation.label) || relation.edgeType)));
    return {
      title: "The metamodel does not allow this relationship",
      description: `From ${names.sourceType} to ${names.targetType} it has ${others.length > 0 ? others.join(", ") : "none"}. The line stays, and Validate reports it. Undo takes it back.`,
    };
  }
  const renamed = quoted(label.after) !== quoted(label.before) && quoted(label.after);
  return {
    title: `${quoted(label.after) || "The relationship"} now leads from ${names.source} to ${names.target}`,
    description: `${renamed ? `The metamodel has ${renamed} between ${names.sourceType} and ${names.targetType}. ` : ""}Undo takes it back. To draw a second line from the same spot, click beside this one first.`,
  };
}
