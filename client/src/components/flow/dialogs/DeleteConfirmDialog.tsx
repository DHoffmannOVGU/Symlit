import { useEffect, useRef } from "react";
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

type DeleteConfirmDialogProps = {
  open: boolean;
  label?: string;
  /** The question and what deleting does, for what the general words do not fit. */
  title?: string;
  description?: string;
  /** The button that does it. */
  action?: string;
  /** What deleting it does elsewhere, if anything. */
  consequence?: string | null;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
};

export function DeleteConfirmDialog({
  open,
  label,
  title = "Delete item?",
  description = `This deletes ${label || "this item"}. Undo (Ctrl+Z) brings it back until you leave the diagram.`,
  action = "Delete",
  consequence,
  onOpenChange,
  onConfirm,
}: DeleteConfirmDialogProps) {
  const deleteRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const id = window.requestAnimationFrame(() => {
      deleteRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(id);
  }, [open]);

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent data-testid="delete-confirm">
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
          {consequence ? (
            <p className="text-sm font-medium text-amber-700 dark:text-amber-500" role="status" data-testid="delete-consequence">
              {consequence}
            </p>
          ) : null}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction ref={deleteRef} onClick={onConfirm}>
            {action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
