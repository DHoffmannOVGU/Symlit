import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";

export interface UnsavedQuestionProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** What was changed, as it reads in the question: "this element", "these lists". */
  what: string;
  /** The button of the editor that keeps the changes. */
  action: "Apply" | "Save";
  /** Whether the changes can be kept as they are; an editor says itself what is missing. */
  canKeep: boolean;
  onKeep: () => void;
  onDiscard: () => void;
}

/** Asked before an editor closes with changes that would be lost (#492, #535). */
export function UnsavedQuestion({ open, onOpenChange, what, action, canKeep, onKeep, onDiscard }: UnsavedQuestionProps) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent data-testid="unapplied-changes">
        <AlertDialogHeader>
          <AlertDialogTitle>{action} your changes?</AlertDialogTitle>
          <AlertDialogDescription>
            {action === "Apply" ? `You changed ${what} but did not apply it.` : `You changed ${what} and did not save yet.`} Discarded
            changes cannot be brought back.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel data-testid="button-keep-editing">Keep editing</AlertDialogCancel>
          <Button
            variant="outline"
            onClick={() => {
              onOpenChange(false);
              onDiscard();
            }}
            data-testid="button-discard-changes"
          >
            Discard
          </Button>
          <AlertDialogAction onClick={onKeep} disabled={!canKeep} data-testid="button-apply-changes">
            {action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
