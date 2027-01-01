import { attributesForRelationChange } from "@/lib/type-attributes";
import { useDiagramModel } from "../state/DiagramModelProvider";
import { metaRelationIdOf } from "@shared/related-formula";
import { useDiagramStore } from "../state/DiagramStoreProvider";
import { useCallback, useEffect, useMemo, useState } from "react";
import { getEdgeSemanticDefaults, getEdgeMarkers, type CustomEdgeData } from "../edges/CustomEdges";
import { type PendingEdgeRelationConfirmation } from "../edges/EdgeRelationConfirmation";


export function useEdgeRelationConfirmation() {
  const setEdges = useDiagramStore((state) => state.setEdges);
  const { viewId, folding } = useDiagramModel();
  const [pendingEdgeRelation, setPendingEdgeRelation] =
    useState<PendingEdgeRelationConfirmation | null>(null);
  useEffect(() => {
    setPendingEdgeRelation(null);
  }, [viewId]);

  const handleCanvasEdgeCreated = useCallback(
    (confirmation: PendingEdgeRelationConfirmation | null) => {
      setPendingEdgeRelation(confirmation);
    },
    [],
  );

  const handleConfirmEdgeRelation = useCallback(
    (edgeId: string, relationId: string) => {
      if (!pendingEdgeRelation || pendingEdgeRelation.edgeId !== edgeId) return;
      const relation = pendingEdgeRelation.options.find(
        (option) => option.id === relationId,
      );
      if (!relation) return;

      setEdges((current) =>
        current.map((edge) => {
          if (edge.id !== edgeId) return edge;
          const existingData =
            (edge.data as CustomEdgeData | undefined) ?? {
              edgeType: relation.edgeType,
            };
          const { data, markerStart, markerEnd } = getEdgeMarkers({
            ...existingData,
            ...getEdgeSemanticDefaults(relation.edgeType),
            edgeType: relation.edgeType,
            label: relation.label,
            // Which metamodel relationship it is: a Related Formula follows it by this, even after a rename.
            relationId: metaRelationIdOf(relation.way?.relationId ?? relation.id),
            // Its attributes are the chosen relationship's (values entered for the same attribute stay).
            attributes: attributesForRelationChange(existingData.attributes, relation),
          });
          // The choice was between which interfaces it is; one may lead the other way round.
          const shown = (id: string) => folding.shownAt.get(id) ?? id;
          const turned = !!relation.way && shown(relation.way.source) !== shown(edge.source);
          return {
            ...edge,
            ...(relation.way ? { source: relation.way.source, target: relation.way.target } : {}),
            ...(turned ? { sourceHandle: edge.targetHandle, targetHandle: edge.sourceHandle } : {}),
            type: data.edgeType,
            data,
            markerStart,
            markerEnd,
          };
        }),
      );
      setPendingEdgeRelation(null);
    },
    [folding, pendingEdgeRelation, setEdges],
  );

  const handleRejectEdgeRelation = useCallback(
    (edgeId: string) => {
      if (!pendingEdgeRelation || pendingEdgeRelation.edgeId !== edgeId) return;
      setEdges((current) =>
        current.map((edge) => {
          if (edge.id !== edgeId) return edge;
          const existingData =
            (edge.data as CustomEdgeData | undefined) ?? {
              edgeType: "association",
            };
          const { data, markerStart, markerEnd } = getEdgeMarkers({
            ...existingData,
            label: undefined,
            relationId: undefined,
            // No longer that metamodel relationship: the attributes copied from it go too.
            attributes: attributesForRelationChange(existingData.attributes, undefined),
          });
          return { ...edge, data, markerStart, markerEnd };
        }),
      );
      setPendingEdgeRelation(null);
    },
    [pendingEdgeRelation, setEdges],
  );

  const edgeRelationConfirmationValue = useMemo(
    () => ({
      pending: pendingEdgeRelation,
      onConfirm: handleConfirmEdgeRelation,
      onReject: handleRejectEdgeRelation,
    }),
    [handleConfirmEdgeRelation, handleRejectEdgeRelation, pendingEdgeRelation],
  );

  return {
    handleCanvasEdgeCreated,
    edgeRelationConfirmationValue,
  };
}
