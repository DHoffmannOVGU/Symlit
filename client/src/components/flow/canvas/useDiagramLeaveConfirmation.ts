import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { useWarnBeforeUnload } from "@/components/editing/useWarnBeforeUnload";
import { openingElement } from "@/lib/open-element";
import {
  dispatchDiagramEvent,
  subscribeDiagramEvent,
} from "@/lib/diagram-events";

interface UseDiagramLeaveConfirmationArgs {
  viewId: number;
  isDirty: boolean;
  /** Rules in the rules panel that are not saved, and how to save them (false when that failed). */
  unsavedRules: boolean;
  saveRules: () => Promise<boolean>;
  isSaving: boolean;
  setSuspendFlowLoad: (suspended: boolean) => void;
  handleSaveAsync: () => Promise<unknown>;
}

interface UseDiagramLeaveConfirmationResult {
  /** What would be lost, as it reads in the question. */
  unsavedIn: string;
  leaveDialogOpen: boolean;
  isLeaving: boolean;
  handleCancelLeave: () => void;
  handleLeaveWithoutSaving: () => void;
  handleSaveAndLeave: () => Promise<void>;
}

/**
 * Manages the "unsaved changes" confirmation flow for a diagram view:
 *  - Publishes `diagram-dirty-state` / `diagram-save-state` so the rest of
 *    the app can react.
 *  - Intercepts in-app navigation (wouter location changes) and out-of-app
 *    navigation (`beforeunload`) when the diagram is dirty or the rules panel has rules that are not saved.
 *  - Listens for `diagram-leave-request` events from other parts of the UI.
 *  - Returns dialog state + the three resolution handlers (cancel /
 *    leave-without-saving / save-and-leave).
 */
export function useDiagramLeaveConfirmation({
  viewId,
  isDirty,
  unsavedRules,
  saveRules,
  isSaving,
  setSuspendFlowLoad,
  handleSaveAsync,
}: UseDiagramLeaveConfirmationArgs): UseDiagramLeaveConfirmationResult {
  const [location, setLocation] = useLocation();
  const lastLocationRef = useRef(location);
  const pendingLocationRef = useRef<string | null>(null);
  /** The element to open where the pending address leads. */
  const pendingElementRef = useRef<string | undefined>(undefined);
  const [leaveDialogOpen, setLeaveDialogOpen] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);

  const unsaved = isDirty || unsavedRules;
  useWarnBeforeUnload(unsaved);

  // Publish current state.
  useEffect(() => {
    dispatchDiagramEvent("diagram-dirty-state", { viewId, isDirty, unsavedRules });
  }, [isDirty, unsavedRules, viewId]);

  useEffect(() => {
    dispatchDiagramEvent("diagram-save-state", { viewId, isSaving });
  }, [isSaving, viewId]);

  // External request to leave (e.g. sidebar nav).
  useEffect(
    () =>
      subscribeDiagramEvent("diagram-leave-request", (detail) => {
        if (!detail.href) return;
        if (!unsaved) {
          setLocation(detail.href, openingElement(detail.openNodeId));
          return;
        }
        pendingLocationRef.current = detail.href;
        pendingElementRef.current = detail.openNodeId;
        setLeaveDialogOpen(true);
        setSuspendFlowLoad(true);
      }),
    [unsaved, setLocation, setSuspendFlowLoad],
  );

  // In-app navigation guard.
  useEffect(() => {
    if (location === lastLocationRef.current) return;
    if (!unsaved) {
      lastLocationRef.current = location;
      return;
    }
    pendingLocationRef.current = location;
    pendingElementRef.current = undefined;
    setSuspendFlowLoad(true);
    setLocation(lastLocationRef.current);
    setLeaveDialogOpen(true);
  }, [unsaved, location, setLocation, setSuspendFlowLoad]);

  const handleCancelLeave = useCallback(() => {
    pendingLocationRef.current = null;
    setSuspendFlowLoad(false);
    setLeaveDialogOpen(false);
  }, [setSuspendFlowLoad]);

  const handleLeaveWithoutSaving = useCallback(() => {
    const pending = pendingLocationRef.current;
    pendingLocationRef.current = null;
    setSuspendFlowLoad(false);
    setLeaveDialogOpen(false);
    if (pending) {
      lastLocationRef.current = pending;
      setLocation(pending, openingElement(pendingElementRef.current));
    }
  }, [setLocation, setSuspendFlowLoad]);

  const handleSaveAndLeave = useCallback(async () => {
    const pending = pendingLocationRef.current;
    if (!pending) {
      setLeaveDialogOpen(false);
      return;
    }
    setIsLeaving(true);
    try {
      if (unsavedRules && !(await saveRules())) return;
      if (isDirty) await handleSaveAsync();
      pendingLocationRef.current = null;
      setSuspendFlowLoad(false);
      setLeaveDialogOpen(false);
      lastLocationRef.current = pending;
      setLocation(pending, openingElement(pendingElementRef.current));
    } catch {
      // Save failure toast is handled in mutation; keep dialog open.
    } finally {
      setIsLeaving(false);
    }
  }, [handleSaveAsync, isDirty, saveRules, setLocation, setSuspendFlowLoad, unsavedRules]);

  return {
    unsavedIn: !unsavedRules ? "this diagram" : isDirty ? "this diagram and the model rules" : "the model rules",
    leaveDialogOpen,
    isLeaving,
    handleCancelLeave,
    handleLeaveWithoutSaving,
    handleSaveAndLeave,
  };
}
