import { useEffect, useRef } from "react";
import { useDiagramStore, useDiagramStoreApi } from "../state/DiagramStoreProvider";

/** How long the diagram must be left alone before it is saved. */
export const AUTO_SAVE_DELAY_MS = 1500;

interface UseAutoSaveParams {
  isDirty: boolean;
  isSaving: boolean;
  save: () => Promise<void>;
}

/**
 * Saves the open diagram by itself (#90): a moment after the last change, and at
 * once when the tab is hidden or closed, or the editor is left. The header shows
 * how it stands. A failed save is reported once and not retried until the diagram
 * changes again or the user asks for it, so a server problem does not turn into a
 * stream of error messages.
 */
export function useAutoSave({ isDirty, isSaving, save }: UseAutoSaveParams) {
  const diagramStore = useDiagramStoreApi();
  const nodes = useDiagramStore((state) => state.nodes);
  const edges = useDiagramStore((state) => state.edges);
  const failedFor = useRef<{ nodes: unknown; edges: unknown } | null>(null);

  const saveNow = useRef(() => {});
  saveNow.current = () => {
    if (!isDirty) return;
    const { nodes: savedNodes, edges: savedEdges } = diagramStore.getState();
    if (failedFor.current?.nodes === savedNodes && failedFor.current?.edges === savedEdges) return;
    save()
      .then(() => {
        failedFor.current = null;
      })
      .catch(() => {
        failedFor.current = { nodes: savedNodes, edges: savedEdges };
      });
  };

  useEffect(() => {
    if (!isDirty || isSaving) return;
    const timer = window.setTimeout(() => saveNow.current(), AUTO_SAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [edges, isDirty, isSaving, nodes]);

  useEffect(() => {
    const whenHidden = () => {
      if (document.visibilityState === "hidden") saveNow.current();
    };
    const whenClosing = () => saveNow.current();
    document.addEventListener("visibilitychange", whenHidden);
    window.addEventListener("beforeunload", whenClosing);
    return () => {
      document.removeEventListener("visibilitychange", whenHidden);
      window.removeEventListener("beforeunload", whenClosing);
      // The browser's Back button leaves the editor without asking.
      saveNow.current();
    };
  }, []);
}
