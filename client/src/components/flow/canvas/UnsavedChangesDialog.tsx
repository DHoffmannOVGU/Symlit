import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import type { LeaveQuestion } from "./useDiagramLeaveConfirmation";

export interface UnsavedChangesDialogProps {
  question: LeaveQuestion | null;
  isLeaving: boolean;
  handleCancelLeave: () => void;
  isSaving: boolean;
  handleLeaveWithoutSaving: () => void;
  handleSaveAndLeave: () => Promise<void>;
}

/** Asked on leaving a diagram: about model rules that are not saved, or a diagram that could not be saved. */
export function UnsavedChangesDialog({
  question,
  isLeaving,
  handleCancelLeave,
  isSaving,
  handleLeaveWithoutSaving,
  handleSaveAndLeave,
}: UnsavedChangesDialogProps) {
  const busy = isLeaving || isSaving;
  const aboutRules = question !== "diagram";
  return (
    <Dialog open={question !== null} onOpenChange={(open) => !open && !isLeaving && handleCancelLeave()}>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>{aboutRules ? "Unsaved changes" : "The diagram could not be saved"}</DialogTitle>
          <DialogDescription>
            {aboutRules
              ? "You have unsaved changes in the model rules. Save now or leave without saving?"
              : "Try again, or leave and lose the changes made since it was last saved?"}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={handleCancelLeave} disabled={busy}>
            Stay
          </Button>
          <Button variant="outline" onClick={handleLeaveWithoutSaving} disabled={busy}>
            Leave without saving
          </Button>
          <Button onClick={() => void handleSaveAndLeave()} disabled={busy}>
            {busy ? "Saving..." : aboutRules ? "Save and leave" : "Try again"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
