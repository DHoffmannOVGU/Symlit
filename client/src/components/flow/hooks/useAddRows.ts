import { useCallback } from "react";
import { dispatchDiagramEvent } from "@/lib/diagram-events";
import { newNodeId } from "@/lib/ids";
import type { PastedElement } from "@/lib/pasted-rows";
import { withValue } from "@shared/value-lists";
import type { DiagramNode, NodeAttribute, NodeData } from "../types";
import { useDiagramModel } from "../state/DiagramModelProvider";
import { useDiagramStore, useDiagramStoreApi } from "../state/DiagramStoreProvider";
import { recalculateDerivedAttributes } from "../utils/attribute-formula";
import { NEW_ELEMENT_GAP, occupiedBy } from "../utils/free-spot";
import { estimatedWidth, NODE_HEIGHT } from "../utils/node-size";
import { shownElements } from "@shared/interfaces";
import { startOfType } from "./useAddElement";
import { useNewInterfaces } from "./useNewInterfaces";

/** Adds pasted rows as elements of one type (one undo step), in a block under the diagram's others, and gives their ids. */
export function useAddRows() {
  const { viewId, partDefStyleById, availablePartDefNodes, parentMap, folding } = useDiagramModel();
  const newInterfaces = useNewInterfaces();
  const setEdges = useDiagramStore((state) => state.setEdges);
  const diagramStore = useDiagramStoreApi();
  const setNodes = useDiagramStore((state) => state.setNodes);
  const takeSnapshot = useDiagramStore((state) => state.takeSnapshot);
  return useCallback(
    (rows: PastedElement[], type: { typeId: string; typeLabel: string } | undefined): string[] => {
      if (rows.length === 0) return [];
      takeSnapshot();
      const occupied = occupiedBy(shownElements(diagramStore.getState().nodes, folding));
      const left = occupied.length > 0 ? Math.min(...occupied.map((rect) => rect.x)) : 0;
      const top = occupied.length > 0 ? Math.max(...occupied.map((rect) => rect.y + rect.height)) + NEW_ELEMENT_GAP : 0;
      const stepX = Math.max(...rows.map((row) => estimatedWidth(row.name))) + NEW_ELEMENT_GAP;
      const columns = Math.ceil(Math.sqrt(rows.length));
      const started = Date.now();
      const added = rows.map((row, index): DiagramNode => {
        const base: NodeData = { label: row.name, attributes: [], ...(row.description ? { description: row.description } : {}), ...(type ? { type: type.typeLabel, typeId: type.typeId } : {}) };
        const data = type ? startOfType(base, type.typeId, { availablePartDefNodes, parentMap, partDefStyleById }) : base;
        const own = row.own.map((attribute, at): NodeAttribute => ({ id: `attr_${started}_${index}_${at}`, ...attribute }));
        const filled = Object.entries(row.values).reduce((attributes, [id, value]) => withValue(attributes, id, value), data.attributes ?? []);
        return {
          id: newNodeId(),
          type: "part",
          position: { x: left + (index % columns) * stepX, y: top + Math.floor(index / columns) * (NODE_HEIGHT + NEW_ELEMENT_GAP) },
          data: { ...data, attributes: recalculateDerivedAttributes([...filled, ...own]) },
        };
      });
      const interfaces = newInterfaces(added);
      setNodes((current) => [...current, ...added, ...interfaces.nodes]);
      if (interfaces.edges.length > 0) setEdges((current) => [...current, ...interfaces.edges]);
      for (const { id } of added) dispatchDiagramEvent("diagram-model-node-created", { viewId, nodeId: id, ...(type ? { typeId: type.typeId } : {}) });
      return added.map(({ id }) => id);
    },
    [availablePartDefNodes, diagramStore, folding, newInterfaces, parentMap, partDefStyleById, setEdges, setNodes, takeSnapshot, viewId],
  );
}
