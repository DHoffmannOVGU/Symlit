import { createElement, useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { api } from "@shared/routes";
import { originOf } from "@shared/pattern-updates";
import { apiCall } from "@/lib/api-client";
import { subscribeDiagramEvent, type AddCompanionRequestDetail } from "@/lib/diagram-events";
import { useToast } from "@/hooks/use-toast";
import { ToastAction } from "@/components/ui/toast";
import { useDiagramModel } from "../state/DiagramModelProvider";
import { useDiagramStoreApi } from "../state/DiagramStoreProvider";
import type { PatternInsertOptions } from "./useCanvasInsertion";

/**
 * "Add <companion>" on a model element (docs/decisions/patterns.md, K2 to
 * K5). Into the open diagram it is an ordinary insert with the element in
 * the slot. Into a concern diagram the server adds it there and saves it, so
 * the open diagram is saved first (the element must be stored).
 */
export function useCompanionFlow({
  insertPatternIntoView,
  saveAsync,
  isDirty,
}: {
  insertPatternIntoView: (patternId: number, options?: PatternInsertOptions) => Promise<boolean>;
  saveAsync: () => Promise<void>;
  isDirty: boolean;
}) {
  const { viewId, projectId } = useDiagramModel();
  const diagramStore = useDiagramStoreApi();
  const queryClient = useQueryClient();
  const [, navigate] = useLocation();
  const { toast } = useToast();

  useEffect(
    () =>
      subscribeDiagramEvent("add-companion-request", (detail: AddCompanionRequestDetail) => {
        if (detail.viewId !== viewId) return;
        void (async () => {
          const node = diagramStore.getState().nodes.find((candidate) => candidate.id === detail.nodeId);
          if (!node) return;
          const label = typeof node.data?.label === "string" ? node.data.label.trim() : "";

          if (!detail.diagram) {
            const already = diagramStore
              .getState()
              .nodes.some((candidate) => {
                const origin = originOf(candidate.data);
                return origin?.patternId === detail.patternId && Object.values(origin.bound ?? {}).includes(detail.nodeId);
              });
            if (already) {
              toast({ title: `${detail.patternName} is already here`, description: `${label || "The element"} has it.` });
              return;
            }
            await insertPatternIntoView(detail.patternId, {
              position: node.position,
              bindings: [{ slotId: detail.slotId, nodeId: detail.nodeId }],
              anchor: detail.slotId,
              name: label || undefined,
            });
            return;
          }

          try {
            if (isDirty) await saveAsync();
            const result = await apiCall(api.patterns.addCompanion, {
              params: { nodeId: detail.nodeId, patternId: detail.patternId },
              body: { diagram: detail.diagram },
            });
            await queryClient.invalidateQueries({ queryKey: [api.views.list.path, projectId] });
            const parts = [
              result.created > 0 ? `${result.created} new element${result.created === 1 ? "" : "s"}` : null,
              result.linked > 0 ? `${result.linked} linked` : null,
            ].filter(Boolean);
            toast({
              title: `Added ${detail.patternName}`,
              description: `In the ${result.viewName} diagram${parts.length ? `: ${parts.join(", ")}` : ""}.`,
              action: createElement(
                ToastAction,
                {
                  altText: `Open ${result.viewName}`,
                  onClick: () => navigate(`/project/${projectId}/view/${result.viewId}`),
                  "data-testid": "button-open-companion-diagram",
                } as never,
                "Open",
              ) as never,
            });
          } catch (error) {
            toast({
              variant: "destructive",
              title: `Could not add ${detail.patternName}`,
              description: error instanceof Error ? error.message : "Please try again.",
            });
          }
        })();
      }),
    [diagramStore, insertPatternIntoView, isDirty, navigate, projectId, queryClient, saveAsync, toast, viewId],
  );
}
