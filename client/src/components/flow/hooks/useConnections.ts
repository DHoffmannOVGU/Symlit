import { useCallback, useMemo } from "react";
import { attributesFromRelation } from "@/lib/type-attributes";
import { newEdgeId } from "@/lib/ids";
import type { InterfaceTypes } from "@shared/interfaces";
import { useDiagramModel } from "../state/DiagramModelProvider";
import { useDiagramStore, useDiagramStoreApi } from "../state/DiagramStoreProvider";
import { useModelInterfaces } from "../state/InterfacesProvider";
import { useNodeContent } from "../state/node-content";
import type { DiagramNode } from "../types";
import { connectionWays, hasFolded, type ConnectionWay } from "../utils/interface-ends";
import { withFacingEnds } from "../utils/interface-layout";
import { newRelationshipEdge, typeIdOf } from "../utils/relationship-defaults";
import type { PartDefEdge } from "./useMetamodelParts";
import { useAddRelationship } from "./useConnectElements";

function useInterfaceTypes(): InterfaceTypes<PartDefEdge> {
  const { relationEdges, parentMap, fitMap, interfaceTypes } = useDiagramModel();
  return useMemo(() => ({ relations: relationEdges, parentMap, fitMap, interfaceTypes }), [fitMap, interfaceTypes, parentMap, relationEdges]);
}

/**
 * The ways a line between two elements can be meant when at least one of them
 * has interfaces folded into it. Null when neither has: the line is between the
 * two elements, as always.
 */
export function useConnectionWays() {
  const { folding, projectType, typeMetaById } = useDiagramModel();
  const types = useInterfaceTypes();
  const model = useModelInterfaces();
  const store = useDiagramStoreApi();
  return useCallback(
    (source: DiagramNode | undefined, target: DiagramNode | undefined) => {
      if (projectType !== "instance" || !source || !target || source.id === target.id) return null;
      if (!hasFolded(source.id, folding) && !hasFolded(target.id, folding)) return null;
      const { nodes } = store.getState();
      return connectionWays(source, target, { nodes, folding, types, typeOf: (node) => typeIdOf(node, typeMetaById), model });
    },
    [folding, model, projectType, store, typeMetaById, types],
  );
}

/**
 * While a line is drawn from an element that is an interface or has some: what
 * it can go to, as a card → what to say on it. Null otherwise, and then
 * nothing is pointed out.
 */
export function useFittingParts(connectingFromNodeId: string | null): ReadonlyMap<string, string> | null {
  const nodes = useNodeContent(useDiagramStore((state) => state.nodes));
  const { folding, interfaceTypes, projectType, typeMetaById } = useDiagramModel();
  const types = useInterfaceTypes();
  const model = useModelInterfaces();
  return useMemo(() => {
    const from = connectingFromNodeId ? nodes.find((node) => node.id === connectingFromNodeId) : undefined;
    if (!from || projectType !== "instance") return null;
    if (!hasFolded(from.id, folding) && !interfaceTypes.has(from.data.typeId ?? "")) return null;
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const result = new Map<string, string>();
    for (const node of nodes) {
      if (node.id === from.id || folding.shownAt.has(node.id)) continue;
      const { ways } = connectionWays(from, node, { nodes, folding, types, typeOf: (each) => typeIdOf(each, typeMetaById), model });
      if (ways.length === 0) continue;
      // The interfaces at the other element, by name; none is named where the line goes to the element itself.
      const ends = new Set(ways.map((way) => (way.turned ? way.source : way.target)).filter((id) => id !== node.id));
      const names = new Set(Array.from(ends, (id) => byId.get(id)?.data.label?.trim() || "Interface"));
      result.set(node.id, names.size === 1 ? `${Array.from(names)[0]} fits` : names.size > 1 ? `${names.size} interfaces fit` : "Fits");
    }
    return result;
  }, [connectingFromNodeId, folding, interfaceTypes, model, nodes, projectType, typeMetaById, types]);
}

/** Connects two elements that fit, each drawn where it is or at the part it is folded into; one undo step. */
export function useConnect() {
  const store = useDiagramStoreApi();
  const { folding } = useDiagramModel();
  const addRelationship = useAddRelationship();
  return useCallback(
    ({ relation, source, target }: Pick<ConnectionWay, "relation" | "source" | "target">) => {
      const before = store.getState();
      const id = newEdgeId();
      const added = addRelationship(
        newRelationshipEdge({
          id,
          source,
          target,
          sourceHandle: "right",
          targetHandle: "left",
          edgeType: relation.edgeType,
          label: relation.label,
          relationId: relation.id,
          attributes: attributesFromRelation(relation),
        }),
      );
      if (!added) return false;
      before.takeSnapshot(before.nodes, before.edges);
      const { nodes, edges, setEdges } = store.getState();
      setEdges(withFacingEnds(edges, nodes, folding, (edge) => edge.id === id));
      return true;
    },
    [addRelationship, folding, store],
  );
}
