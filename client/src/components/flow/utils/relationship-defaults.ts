import { getTypeAncestors } from "@shared/metamodel-inheritance";
import { metaRelationIdOf } from "@shared/related-formula";
import { BUILT_IN_TYPE_IDS } from "@shared/model-validation";
import type { HandleSide } from "@shared/relationships";
import { getEdgeMarkers, type CustomEdgeData } from "../edges/CustomEdges";
import type { MetaRelationOption } from "../edges/EdgeRelationConfirmation";
import type { PartDefEdge } from "../hooks/useMetamodelParts";
import type { DiagramEdge, DiagramNode, NodeAttribute, NodeData } from "../types";

/*
 * Choosing what a newly drawn relationship is. Pure functions, tested in
 * relationship-defaults.test.ts.
 */

type ParentMap = Parameters<typeof getTypeAncestors>[1];

/** The metamodel type an element is (instances: its typeId; types: itself). */
export function typeIdOf(node: DiagramNode | undefined, typeMetaById: Map<string, unknown>) {
  if (!node) return undefined;
  const typeId = (node.data as NodeData | undefined)?.typeId;
  if (typeId) return typeId;
  return typeMetaById.has(node.id) ? node.id : undefined;
}

/** Relationships the metamodel defines between these types, or the types they fit (`parentMap`: supertypes and Same as). */
export function allowedRelations(
  sourceTypeId: string | undefined,
  targetTypeId: string | undefined,
  parentMap: ParentMap,
  relations: PartDefEdge[],
): PartDefEdge[] {
  if (!sourceTypeId || !targetTypeId) return [];
  const sourceAncestors = getTypeAncestors(sourceTypeId, parentMap);
  const targetAncestors = getTypeAncestors(targetTypeId, parentMap);
  return relations.filter(
    (relation) => sourceAncestors.has(relation.sourceTypeId) && targetAncestors.has(relation.targetTypeId),
  );
}

/** The relationship to suggest: a named one if there is any. */
export const defaultRelation = (relations: PartDefEdge[]) =>
  relations.find((relation) => (relation.label ?? "").trim().length > 0) ?? relations[0];

/**
 * What drawing from an element of one type to one of another makes: the
 * relationships the metamodel allows, and `turned` when it allows them only
 * the other way round, so that the line is drawn that way (#500). `refused`:
 * it allows none in either direction.
 */
export function relationsToDraw(
  sourceTypeId: string | undefined,
  targetTypeId: string | undefined,
  parentMap: ParentMap,
  relations: PartDefEdge[],
): { matches: PartDefEdge[]; turned: boolean; refused: boolean } {
  const matches = allowedRelations(sourceTypeId, targetTypeId, parentMap, relations);
  if (matches.length > 0) return { matches, turned: false, refused: false };
  const otherWay = allowedRelations(targetTypeId, sourceTypeId, parentMap, relations);
  if (otherWay.length > 0) return { matches: otherWay, turned: true, refused: false };
  // No metamodel says how the built-in kinds relate: anything goes between them, as in Validate.
  const known = !!sourceTypeId && !!targetTypeId && !(BUILT_IN_TYPE_IDS.has(sourceTypeId) && BUILT_IN_TYPE_IDS.has(targetTypeId));
  return { matches: [], turned: false, refused: known };
}

/**
 * What a relationship of a model can be (#565): `free` when no metamodel says
 * (its kind is chosen), else one of the metamodel's `relations` between its two
 * elements, which may be none. `otherWay`: the names of those that lead the
 * other way round, when there are none in its own direction.
 */
export type RelationChoice = { free: true } | { free: false; relations: PartDefEdge[]; otherWay: string[] };

export function relationChoice(
  sourceTypeId: string | undefined,
  targetTypeId: string | undefined,
  parentMap: ParentMap,
  relations: PartDefEdge[],
): RelationChoice {
  const { matches, turned, refused } = relationsToDraw(sourceTypeId, targetTypeId, parentMap, relations);
  if (matches.length === 0 && !refused) return { free: true };
  if (!turned) return { free: false, relations: matches, otherWay: [] };
  return { free: false, relations: [], otherWay: Array.from(new Set(matches.map((relation) => relation.label?.trim() || relation.edgeType))) };
}

/**
 * The relations as a list to choose from: one shown in several diagrams of the
 * metamodel stands there once, and two of the same name say between which types.
 */
export function distinctRelations(
  relations: PartDefEdge[],
  typeMetaById: Map<string, { label: string }>,
): Array<{ name: string; relations: PartDefEdge[] }> {
  const groups = new Map<string, PartDefEdge[]>();
  for (const relation of relations) {
    const key = JSON.stringify([relation.edgeType, (relation.label ?? "").trim(), relation.sourceTypeId, relation.targetTypeId]);
    groups.set(key, [...(groups.get(key) ?? []), relation]);
  }
  const nameOf = (relation: PartDefEdge) => relation.label?.trim() || `${relation.edgeType}, without a name`;
  const typeOf = (id: string) => typeMetaById.get(id)?.label || id;
  const all = Array.from(groups.values());
  return all.map((group) => {
    const name = nameOf(group[0]);
    const alone = all.every((other) => other === group || nameOf(other[0]) !== name);
    return { name: alone ? name : `${name} (${typeOf(group[0].sourceTypeId)} → ${typeOf(group[0].targetTypeId)}, ${group[0].edgeType})`, relations: group };
  });
}

/** Which of the relations a relationship is: the one it was made from, else the one of its name and kind, as in Validate. */
export function chosenRelation(
  data: { label?: string; relationId?: string; edgeType?: string } | undefined,
  relations: PartDefEdge[],
): PartDefEdge | undefined {
  const byId = data?.relationId ? relations.find((relation) => metaRelationIdOf(relation.id) === data.relationId && relation.edgeType === data.edgeType) : undefined;
  return byId ?? relations.find((relation) => relation.edgeType === data?.edgeType && (relation.label ?? "").trim() === (data?.label ?? "").trim());
}

/** What to say about a line the metamodel does not allow as it was drawn; null when there is nothing to say. */
export function drawnNotice(
  drawn: { turned: boolean; refused: boolean },
  /** Of the elements, in the direction they were drawn. */
  names: { source: string; target: string; sourceType: string; targetType: string },
  label?: string,
): { title: string; description: string } | null {
  if (drawn.turned) {
    const name = label?.trim();
    return {
      title: `Drawn from ${names.target} to ${names.source}`,
      description: `The metamodel has ${name ? `"${name}"` : "a relationship"} only in this direction, from ${names.targetType} to ${names.sourceType}.`,
    };
  }
  if (drawn.refused) {
    return {
      title: "The metamodel does not allow this relationship",
      description: `It has none between ${names.sourceType} and ${names.targetType}, in either direction. The line stays, and Validate reports it.`,
    };
  }
  return null;
}

/**
 * The metamodel relationship a reversed relationship becomes: the one of its
 * name in the new direction, or the only one there is. A name somebody wrote
 * (it stands for no metamodel relationship) stays.
 */
export function relationAfterReverse(
  data: { label?: string; relationId?: string },
  allowed: PartDefEdge[],
): PartDefEdge | undefined {
  const label = (data.label ?? "").trim();
  const sameName = label ? allowed.find((relation) => (relation.label ?? "").trim() === label) : undefined;
  if (sameName) return sameName;
  return allowed.length === 1 && (!label || data.relationId) ? allowed[0] : undefined;
}

/** Choices offered after drawing, labelled for the confirmation popover. */
export function relationOptions(relations: PartDefEdge[], typeMetaById: Map<string, { label: string }>): MetaRelationOption[] {
  return relations.map((relation) => {
    const sourceLabel = typeMetaById.get(relation.sourceTypeId)?.label || relation.sourceTypeId;
    const targetLabel = typeMetaById.get(relation.targetTypeId)?.label || relation.targetTypeId;
    return {
      id: relation.id,
      edgeType: relation.edgeType,
      label: relation.label,
      attributes: relation.attributes,
      displayLabel: relation.label?.trim() || `${sourceLabel} → ${targetLabel} (${relation.edgeType})`,
    };
  });
}

/** The same where interfaces are folded into the elements: each choice also says between which of them. */
export function wayOptions(
  ways: Array<{ relation: PartDefEdge; source: string; target: string }>,
  nameOf: (id: string) => string,
): MetaRelationOption[] {
  return ways.map(({ relation, source, target }) => ({
    id: `${relation.id}|${source}|${target}`,
    way: { relationId: relation.id, source, target },
    edgeType: relation.edgeType,
    label: relation.label,
    attributes: relation.attributes,
    displayLabel: `${relation.label?.trim() || relation.edgeType}: ${nameOf(source)} → ${nameOf(target)}`,
  }));
}

/** A new relationship on the canvas, with the styling and markers of its type. */
export function newRelationshipEdge(input: {
  id: string;
  source: string;
  target: string;
  sourceHandle: HandleSide;
  targetHandle: HandleSide;
  edgeType: CustomEdgeData["edgeType"];
  label?: string;
  /** The metamodel relationship it is made from (its id as the editor knows it). */
  relationId?: string;
  /** Its attributes, copied from that metamodel relationship. */
  attributes?: NodeAttribute[];
}): DiagramEdge {
  const { data, markerStart, markerEnd } = getEdgeMarkers({
    edgeType: input.edgeType,
    label: input.label,
    ...(input.relationId ? { relationId: metaRelationIdOf(input.relationId) } : {}),
    ...(input.attributes?.length ? { attributes: input.attributes } : {}),
  });
  return {
    id: input.id,
    source: input.source,
    target: input.target,
    sourceHandle: input.sourceHandle,
    targetHandle: input.targetHandle,
    type: data.edgeType,
    data,
    markerStart,
    markerEnd,
  };
}
