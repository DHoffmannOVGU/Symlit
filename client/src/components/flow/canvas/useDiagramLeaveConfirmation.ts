import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { useWarnBeforeUnload } from "@/components/editing/useWarnBeforeUnload";
import { openingElement } from "@/lib/open-element";
import { isSaveConflict } from "@/hooks/use-flow";
import {
  dispatchDiagramEvent,
  subscribeDiagramEvent,
} from "@/lib/diagram-events";
import { useDiagramStoreApi } from "../state/DiagramStoreProvider";

interface UseDiagramLeaveConfirmationArgs {
  viewId: number;
  isDirty: boolean;
  /** Rules in the rules panel that are not saved, and how to save them (false when that failed). */
  unsavedRules: boolean;
  saveRules: () => Promise<boolean>;
  isSaving: boolean;
  saveFailed: boolean;
  setSuspendFlowLoad: (suspended: boolean) => void;
  handleSaveAsync: () => Promise<unknown>;
}

/** Why leaving asks: rules that are not saved, or a diagram that could not be saved. */
export type LeaveQuestion = "rules" | "diagram";

interface UseDiagramLeaveConfirmationResult {
  question: LeaveQuestion | null;
  isLeaving: boolean;
  handleCancelLeave: () => void;
  handleLeaveWithoutSaving: () => void;
  handleSaveAndLeave: () => Promise<void>;
}

/**
 * Leaving a diagram: its changes are saved first, without a question (#90).
 *  - Publishes `diagram-dirty-state` / `diagram-save-state` so the rest of
 *    the app can react.
 *  - Intercepts in-app navigation (wouter location changes, and
 *    `diagram-leave-request` events from other parts of the UI) while
 *    something is not saved; the browser warns when the page is closed.
 *  - Asks only about model rules, which have a Save of their own, and when
 *    the diagram could not be saved.
 */
export function useDiagramLeaveConfirmation({
  viewId,
  isDirty,
  unsavedRules,
  saveRules,
  isSaving,
  saveFailed,
  setSuspendFlowLoad,
  handleSaveAsync,
}: UseDiagramLeaveConfirmationArgs): UseDiagramLeaveConfirmationResult {
  const diagramStore = useDiagramStoreApi();
  const [location, setLocation] = useLocation();
  const lastLocationRef = useRef(location);
  const pendingLocationRef = useRef<string | null>(null);
  /** The element to open where the pending address leads. */
  const pendingElementRef = useRef<string | undefined>(undefined);
  const [question, setQuestion] = useState<LeaveQuestion | null>(null);
  const [isLeaving, setIsLeaving] = useState(false);

  const unsaved = isDirty || unsavedRules;
  useWarnBeforeUnload(unsaved);

  // Publish current state.
  useEffect(() => {
    dispatchDiagramEvent("diagram-dirty-state", { viewId, isDirty, unsavedRules });
  }, [isDirty, unsavedRules, viewId]);

  useEffect(() => {
    dispatchDiagramEvent("diagram-save-state", { viewId, isSaving, saveFailed });
  }, [isSaving, saveFailed, viewId]);

  const stay = useCallback(() => {
    pendingLocationRef.current = null;
    setSuspendFlowLoad(false);
    setQuestion(null);
  }, [setSuspendFlowLoad]);

  const go = useCallback(() => {
    const pending = pendingLocationRef.current;
    stay();
    if (!pending) return;
    lastLocationRef.current = pending;
    setLocation(pending, openingElement(pendingElementRef.current));
  }, [setLocation, stay]);

  /** Saves the diagram and leaves; when that fails, the user decides. */
  const saveDiagramAndGo = useCallback(async () => {
    setIsLeaving(true);
    try {
      await handleSaveAsync();
      go();
    } catch (error) {
      // A conflict has a dialog of its own, which needs the diagram open.
      if (isSaveConflict(error)) stay();
      else setQuestion("diagram");
    } finally {
      setIsLeaving(false);
    }
  }, [go, handleSaveAsync, stay]);

  const requestLeave = useCallback(
    (href: string, openNodeId?: string) => {
      pendingLocationRef.current = href;
      pendingElementRef.current = openNodeId;
      setSuspendFlowLoad(true);
      if (unsavedRules) setQuestion("rules");
      else void saveDiagramAndGo();
    },
    [saveDiagramAndGo, setSuspendFlowLoad, unsavedRules],
  );

  // External request to leave (e.g. sidebar nav).
  useEffect(
    () =>
      subscribeDiagramEvent("diagram-leave-request", (detail) => {
        if (!detail.href) return;
        if (unsaved) requestLeave(detail.href, detail.openNodeId);
        else setLocation(detail.href, openingElement(detail.openNodeId));
      }),
    [requestLeave, setLocation, unsaved],
  );

  // In-app navigation guard.
  useEffect(() => {
    if (location === lastLocationRef.current) return;
    if (!unsaved) {
      lastLocationRef.current = location;
      return;
    }
    requestLeave(location);
    setLocation(lastLocationRef.current);
  }, [location, requestLeave, setLocation, unsaved]);

  const handleLeaveWithoutSaving = useCallback(() => {
    if (question === "rules") {
      // Only the rules are given up.
      void saveDiagramAndGo();
      return;
    }
    // Nothing of this diagram may be saved any more, least of all into the next one.
    diagramStore.getState().setSavedSignature("");
    go();
  }, [diagramStore, go, question, saveDiagramAndGo]);

  const handleSaveAndLeave = useCallback(async () => {
    if (question === "rules") {
      setIsLeaving(true);
      try {
        if (!(await saveRules())) return;
      } finally {
        setIsLeaving(false);
      }
    }
    await saveDiagramAndGo();
  }, [question, saveDiagramAndGo, saveRules]);

  return { question, isLeaving, handleCancelLeave: stay, handleLeaveWithoutSaving, handleSaveAndLeave };
}
