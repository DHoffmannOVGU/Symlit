import { useCallback } from "react";
import { interfacesOfType } from "@shared/interfaces";
import { attributesFromRelation } from "@/lib/type-attributes";
import { newEdgeId, newNodeId } from "@/lib/ids";
import { useDiagramModel } from "../state/DiagramModelProvider";
import type { DiagramEdge, DiagramNode } from "../types";
import { newRelationshipEdge } from "../utils/relationship-defaults";
import { startOfType } from "./useAddElement";

/** More than this is a number of connections, not of interfaces to draw one by one. */
const MOST_OF_A_KIND = 50;

/**
 * The interfaces new elements have from the start, with the relationships to
 * them: as many of each type as the metamodel says an element of that type
 * must have. They are folded into it.
 */
export function useNewInterfaces() {
  const { projectType, availablePartDefNodes, relationEdges, parentMap, fitMap, interfaceTypes, partDefStyleById } = useDiagramModel();
  return useCallback(
    (parts: DiagramNode[]): { nodes: DiagramNode[]; edges: DiagramEdge[] } => {
      const nodes: DiagramNode[] = [];
      const edges: DiagramEdge[] = [];
      if (projectType !== "instance") return { nodes, edges };
      const types = new Map(availablePartDefNodes.map((type) => [type.id, type]));
      const add = (part: DiagramNode, above: string[]) => {
        const typeId = part.data.typeId;
        if (!typeId || above.includes(typeId)) return;
        for (const { relation, typeId: interfaceType, range } of interfacesOfType(typeId, { relations: relationEdges, parentMap, fitMap, interfaceTypes })) {
          const type = types.get(interfaceType)?.data as { label?: string; abstract?: boolean } | undefined;
          // Which of its subtypes it is has to be chosen.
          if (!type || type.abstract || range.min > MOST_OF_A_KIND) continue;
          const name = type.label?.trim() || "Interface";
          for (let index = 1; index <= range.min; index += 1) {
            const node: DiagramNode = {
              id: newNodeId(),
              type: "part",
              position: { ...part.position },
              ...(part.parentId ? { parentId: part.parentId, extent: part.extent } : {}),
              data: startOfType({ label: range.min > 1 ? `${name} ${index}` : name, type: name, typeId: interfaceType }, interfaceType, { availablePartDefNodes, parentMap, partDefStyleById }),
            };
            nodes.push(node);
            edges.push(
              newRelationshipEdge({
                id: newEdgeId(),
                source: part.id,
                target: node.id,
                sourceHandle: "bottom",
                targetHandle: "top",
                edgeType: relation.edgeType,
                label: relation.label,
                relationId: relation.id,
                attributes: attributesFromRelation(relation),
              }),
            );
            add(node, [...above, typeId]);
          }
        }
      };
      for (const part of parts) add(part, []);
      return { nodes, edges };
    },
    [availablePartDefNodes, fitMap, interfaceTypes, parentMap, partDefStyleById, projectType, relationEdges],
  );
}
