import {
  aiCurrentMetamodelLimits as limits,
  aiKindForNodeType,
  aiMetamodelNodeKindEnum,
  type AiCurrentMetamodel,
  type AiMetamodelNodeKind,
} from "@shared/ai-metamodel";
import type { CustomEdgeData, DiagramEdge, DiagramNode, NodeData } from "../types";

const kindNames = new Set<string>(aiMetamodelNodeKindEnum);

/** The AI element kind of a canvas element: by its node type, else by its type name, else "object". */
export function aiKindForNode(node: DiagramNode): AiMetamodelNodeKind {
  const typeName = ((node.data as NodeData | undefined)?.type ?? "").toLocaleLowerCase();
  return (
    aiKindForNodeType(node.type) ??
    (kindNames.has(typeName) ? (typeName as AiMetamodelNodeKind) : "object")
  );
}

const clip = (value: unknown, max: number) => String(value ?? "").slice(0, max);

/**
 * The current metamodel as the AI request carries it, cut to the request's
 * limits: long texts are shortened, and elements, attributes and relationships
 * beyond the limits are left out (a relationship also when one of its ends was
 * left out). Without the cut, one type with 21 attributes made every request fail.
 */
export function describeMetamodelForAi(
  nodes: readonly DiagramNode[],
  edges: readonly DiagramEdge[],
): AiCurrentMetamodel {
  const described = nodes
    .filter((node) => node.id.length <= limits.id)
    .slice(0, limits.nodes);
  const describedIds = new Set(described.map((node) => node.id));
  return {
    nodes: described.map((node) => {
      const data = node.data as NodeData | undefined;
      return {
        id: node.id,
        name: clip(data?.label ?? node.id, limits.name),
        kind: aiKindForNode(node),
        description: clip(data?.description, limits.description),
        attributes: (data?.attributes ?? [])
          .slice(0, limits.attributesPerNode)
          .map((attribute) => ({
            name: clip(attribute.name, limits.attributeName),
            type: clip(attribute.type, limits.attributeType),
            unit: clip(attribute.unit, limits.unit),
          })),
      };
    }),
    edges: edges
      .filter((edge) => describedIds.has(edge.source) && describedIds.has(edge.target))
      .slice(0, limits.edges)
      .map((edge) => {
        const data = edge.data as CustomEdgeData | undefined;
        return {
          source: edge.source,
          target: edge.target,
          relation: clip(data?.edgeType ?? edge.type ?? "association", limits.relation),
          label: clip(data?.label, limits.label),
        };
      }),
  };
}
