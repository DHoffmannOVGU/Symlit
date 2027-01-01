import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@shared/routes";
import { useDiagramStoreApi } from "../state/DiagramStoreProvider";

/**
 * Coming back to a tab fetches what was saved elsewhere in the meantime, such as in
 * another tab. Without it the next change here would meet a save conflict, although
 * only one side had changed (#75). A diagram with changes of its own keeps them
 * (useDiagramLoading), and an open editor is not disturbed.
 */
export function useRefreshOnReturn() {
  const queryClient = useQueryClient();
  const diagramStore = useDiagramStoreApi();
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      const { nodePanelOpen, edgePanelOpen } = diagramStore.getState();
      if (nodePanelOpen || edgePanelOpen) return;
      for (const path of [api.flow.get.path, api.projects.graph.path, api.timeline.get.path]) {
        void queryClient.invalidateQueries({ queryKey: [path] });
      }
    };
    document.addEventListener("visibilitychange", refresh);
    // Two windows side by side are both visible all the time.
    window.addEventListener("focus", refresh);
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [diagramStore, queryClient]);
}
