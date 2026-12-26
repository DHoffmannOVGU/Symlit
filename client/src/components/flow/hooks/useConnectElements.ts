import { attributesFromRelation } from "@/lib/type-attributes";
import { useCallback } from "react";
import { addEdge, type Connection } from "@xyflow/react";
import { useToast } from "@/hooks/use-toast";
import type { MagicRelationType } from "@shared/metamodel-setup";
import { normalizeHandleId } from "@shared/relationships";
import { dispatchDiagramEvent } from "@/lib/diagram-events";
import { newEdgeId } from "@/lib/ids";
import type { PendingEdgeRelationConfirmation } from "../edges/EdgeRelationConfirmation";
import type { DiagramEdge, DiagramNode } from "../types";
import { useDiagramStore, useDiagramStoreApi } from "../state/DiagramStoreProvider";
import { useDiagramModel } from "../state/DiagramModelProvider";
import {
  defaultRelation,
  drawnNotice,
  newRelationshipEdge,
  relationOptions,
  relationsToDraw,
  typeIdOf,
} from "../utils/relationship-defaults";

/**
 * Adds a relationship unless the same one (same elements and handles) already
 * exists. Returns whether it was added.
 */
export function useAddRelationship() {
  const diagramStore = useDiagramStoreApi();
  const setEdges = useDiagramStore((state) => state.setEdges);
  const { viewId } = useDiagramModel();
  return useCallback(
    (edge: DiagramEdge) => {
      const current = diagramStore.getState().edges;
      const next = addEdge<DiagramEdge>(edge, current);
      if (next.length === current.length) return false;
      setEdges(next);
      dispatchDiagramEvent("diagram-model-edge-created", { viewId, edgeId: edge.id });
      return true;
    },
    [diagramStore, setEdges, viewId],
  );
}

/** Says when a line was turned round, or is one the metamodel does not allow (#500). */
export function useDrawnNotice() {
  const { toast } = useToast();
  const { typeMetaById } = useDiagramModel();
  return useCallback(
    (drawn: { turned: boolean; refused: boolean }, source: DiagramNode | undefined, target: DiagramNode | undefined, label?: string) => {
      const nameOf = (node: DiagramNode | undefined) => node?.data?.label?.trim() || "an element";
      const typeOf = (node: DiagramNode | undefined) => typeMetaById.get(typeIdOf(node, typeMetaById) ?? "")?.label || nameOf(node);
      const notice = drawnNotice(
        drawn,
        { source: nameOf(source), target: nameOf(target), sourceType: typeOf(source), targetType: typeOf(target) },
        label,
      );
      if (notice) toast(notice);
    },
    [toast, typeMetaById],
  );
}

/**
 * Drawing a relationship between two elements. In an instance model the
 * metamodel decides the default type (and the user can pick another one via
 * `onEdgeCreated`) and the direction, when it allows only one; in a metamodel it is the first allowed relationship type.
 */
export function useConnectElements({
  allowedEdgeTypes,
  onEdgeCreated,
}: {
  allowedEdgeTypes?: MagicRelationType[];
  onEdgeCreated?: (confirmation: PendingEdgeRelationConfirmation | null) => void;
}) {
  const diagramStore = useDiagramStoreApi();
  const takeSnapshot = useDiagramStore((state) => state.takeSnapshot);
  const { projectType, relationEdges, typeMetaById, fitMap } = useDiagramModel();
  const addRelationship = useAddRelationship();
  const sayHowDrawn = useDrawnNotice();

  return useCallback(
    (connection: Connection) => {
      if (projectType === "metamodel" && allowedEdgeTypes?.length === 0) return;
      const nodes = diagramStore.getState().nodes;
      const sourceNode = nodes.find((node) => node.id === connection.source);
      const targetNode = nodes.find((node) => node.id === connection.target);

      const drawn =
        projectType === "instance"
          ? relationsToDraw(typeIdOf(sourceNode, typeMetaById), typeIdOf(targetNode, typeMetaById), fitMap, relationEdges)
          : { matches: [], turned: false, refused: false };
      const { matches, turned } = drawn;
      const from = { id: connection.source, handle: connection.sourceHandle };
      const to = { id: connection.target, handle: connection.targetHandle };
      const [start, end] = turned ? [to, from] : [from, to];
      const suggested = defaultRelation(matches);
      const edgeType: MagicRelationType =
        projectType === "metamodel"
          ? (allowedEdgeTypes?.[0] ?? "association")
          : ((suggested?.edgeType as MagicRelationType | undefined) ?? "association");

      const id = newEdgeId();
      const before = diagramStore.getState();
      const added = addRelationship(
        newRelationshipEdge({
          id,
          source: start.id,
          target: end.id,
          sourceHandle: normalizeHandleId("source", start.handle),
          targetHandle: normalizeHandleId("target", end.handle),
          edgeType,
          label: suggested?.label,
          relationId: suggested?.id,
          attributes: attributesFromRelation(suggested),
        }),
      );
      if (added) {
        takeSnapshot(before.nodes, before.edges);
        sayHowDrawn(drawn, sourceNode, targetNode, suggested?.label);
      }
      if (projectType === "instance") {
        onEdgeCreated?.(
          added && suggested
            ? { edgeId: id, options: relationOptions(matches, typeMetaById), selectedRelationId: suggested.id }
            : null,
        );
      }
    },
    [addRelationship, allowedEdgeTypes, diagramStore, onEdgeCreated, fitMap, projectType, relationEdges, sayHowDrawn, takeSnapshot, typeMetaById],
  );
}
