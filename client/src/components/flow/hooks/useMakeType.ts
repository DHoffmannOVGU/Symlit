import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@shared/routes";
import type { SyncFlowNodeInput } from "@shared/flow-inputs";
import { FIRST_DIAGRAM_NAME } from "@/components/projects/useProjectCreation";
import { apiCall } from "@/lib/api-client";
import { newEdgeId, newNodeId } from "@/lib/ids";
import { useRelatedCalculation } from "../related/RelatedCalculationProvider";
import { useDiagramModel } from "../state/DiagramModelProvider";
import { useDiagramStore, useDiagramStoreApi } from "../state/DiagramStoreProvider";
import type { DiagramNode, NodeAttribute, NodeData } from "../types";
import { asElementOfType, namedAttributeIds, relationsOfType, typeOfElement } from "../utils/make-type";
import { nodeSize } from "../utils/node-size";

export interface MakeTypeRequest {
  seed: DiagramNode;
  /** The others that become elements of the type too. */
  others: DiagramNode[];
  name: string;
  /** Where the type goes: a metamodel the model uses, or a new one of this name. */
  metamodel: { id: number } | { name: string };
}

const formulasOf = (attributes: NodeAttribute[] | undefined) => (attributes ?? []).map(({ formula }) => formula);
const FIRST_SPOT = { x: 0, y: 0 };

/**
 * Makes a type of an element (#657): stores it in a metamodel, lets the model
 * use that metamodel, and gives the type to the elements, which is one undo
 * step of the diagram. The metamodel is stored at once and stays.
 */
export function useMakeType() {
  const { projectId, localModelRules, reloadMetamodels } = useDiagramModel();
  const { ruleGraph } = useRelatedCalculation();
  const diagramStore = useDiagramStoreApi();
  const setNodes = useDiagramStore((state) => state.setNodes);
  const takeSnapshot = useDiagramStore((state) => state.takeSnapshot);
  const queryClient = useQueryClient();

  return useCallback(
    async ({ seed, others, name, metamodel }: MakeTypeRequest) => {
      const typeNodeId = newNodeId();
      const chosen = new Set([seed, ...others].map(({ id }) => id));
      const graph = ruleGraph ?? { elements: [], relationships: [] };
      const relationsIn = (metamodelId: number | null) => relationsOfType(typeNodeId, chosen, metamodelId, graph, newEdgeId);

      let metamodelId: number;
      let viewId: number;
      let type: SyncFlowNodeInput;
      if ("id" in metamodel) {
        metamodelId = metamodel.id;
        const view = (await apiCall(api.views.list, { params: { projectId: metamodelId } })).find(({ viewType }) => viewType === "view");
        if (!view) throw new Error("The metamodel has no diagram to put the type in.");
        viewId = view.id;
        const flow = await apiCall(api.flow.get, { params: { viewId } });
        const nodes = flow.nodes as unknown as DiagramNode[];
        const occupied = nodes.map((node) => ({ ...node.position, ...nodeSize(node) }));
        const right = Math.max(0, ...occupied.map((rect) => rect.x + rect.width));
        const top = Math.min(...occupied.map((rect) => rect.y), ...(occupied.length === 0 ? [0] : []));
        type = typeOfElement(typeNodeId, name, seed, others, occupied.length === 0 ? FIRST_SPOT : { x: right + 80, y: top });
        const shown = new Set([typeNodeId, ...nodes.map(({ id }) => id)]);
        await apiCall(api.flow.sync, {
          params: { viewId },
          body: {
            nodes: [...flow.nodes, type],
            edges: [...flow.edges, ...relationsIn(metamodelId).filter(({ source, target }) => shown.has(source) && shown.has(target))],
            ...(flow.revision ? { baseRevision: flow.revision } : {}),
          } as never,
        });
      } else {
        type = typeOfElement(typeNodeId, name, seed, others, FIRST_SPOT);
        // What the model uses already, read now: the list here leaves out metamodels that cannot be read.
        const model = await apiCall(api.projects.get, { params: { id: projectId } });
        const created = await apiCall(api.projects.create, { body: { name: metamodel.name, projectType: "metamodel" } });
        metamodelId = created.id;
        try {
          const view = await apiCall(api.views.create, { params: { projectId: metamodelId }, body: { name: FIRST_DIAGRAM_NAME } });
          viewId = view.id;
          await apiCall(api.flow.sync, { params: { viewId }, body: { nodes: [type], edges: relationsIn(null) } as never });
          await apiCall(api.projects.update, {
            params: { id: projectId },
            body: { referencedMetamodels: [...((model.referencedMetamodels as number[] | null) ?? []), metamodelId] },
          });
        } catch (error) {
          // Nothing uses it yet: half a metamodel is not left behind.
          await apiCall(api.projects.delete, { params: { id: metamodelId } }).catch(() => undefined);
          throw error;
        }
      }

      const { nodes, edges } = diagramStore.getState();
      /** By an attribute's id, who names it in a formula or rule. */
      const namedBy = new Map<string, Set<string>>();
      const note = (owner: string, texts: Array<string | undefined>) =>
        namedAttributeIds(texts).forEach((id) => namedBy.set(id, (namedBy.get(id) ?? new Set()).add(owner)));
      note("rules", localModelRules.map((rule) => JSON.stringify(rule)));
      for (const { id, data } of [...nodes, ...edges]) note(id, formulasOf(data?.attributes));
      const isNamedOutside = (nodeId: string, attributeId: string) => Array.from(namedBy.get(attributeId) ?? []).some((owner) => owner !== nodeId);
      takeSnapshot();
      const typed = { id: `mm:${metamodelId}:${typeNodeId}`, data: type.data as unknown as NodeData };
      setNodes((current) =>
        current.map((node) =>
          chosen.has(node.id) ? { ...node, data: asElementOfType(node.data, typed, (id) => isNamedOutside(node.id, id)) } : node,
        ),
      );
      reloadMetamodels();
      await Promise.all(
        [[api.projects.list.path], [api.projects.get.path, projectId], [api.views.list.path, metamodelId], [api.flow.get.path, viewId]].map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      );
      return { metamodelId };
    },
    [diagramStore, localModelRules, projectId, queryClient, reloadMetamodels, ruleGraph, setNodes, takeSnapshot],
  );
}
