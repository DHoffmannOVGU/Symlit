import type { ReactNode } from "react";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface AttributeEditorDialogProps {
  open: boolean;
  isNew: boolean;
  /** The element's name, for the title. */
  elementLabel: string;
  /** Why the attribute cannot be kept yet, or null when it can. */
  problem: string | null;
  /** What is still to be done before it can be kept, where nothing is wrong. */
  next?: string | null;
  onDone: () => void;
  onCancel: () => void;
  /** Left out for an attribute the type defines (#640). */
  onDelete?: () => void;
  /** Instead of "Edit attribute" and what attributes are. */
  title?: string;
  description?: string;
  children: ReactNode;
}

/** A small editor for one attribute's definition: name, description, type, unit, options or formula. */
export function AttributeEditorDialog({
  open,
  isNew,
  elementLabel,
  problem,
  next = null,
  onDone,
  onCancel,
  onDelete,
  title,
  description,
  children,
}: AttributeEditorDialogProps) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent
        className="max-h-[90vh] overflow-y-auto sm:max-w-[520px]"
        data-testid="attribute-editor-dialog"
        onKeyDown={(event) => {
          // Enter in a one-line field finishes; text areas keep Enter for new lines,
          // and a field that handles Enter itself (adding a list option) keeps it too.
          if (
            event.key === "Enter" &&
            !event.defaultPrevented &&
            event.target instanceof HTMLInputElement &&
            !problem &&
            !next
          ) {
            event.preventDefault();
            onDone();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{title ?? (isNew ? "New attribute" : "Edit attribute")}</DialogTitle>
          <DialogDescription>
            {elementLabel ? `On ${elementLabel}.` : null} {description ?? "Attributes describe properties such as mass or range."}
          </DialogDescription>
        </DialogHeader>
        {children}
        {problem ? <p className="text-xs text-destructive">{problem}</p> : next ? <p className="text-xs text-muted-foreground">{next}</p> : null}
        <DialogFooter className="flex-row items-center gap-2 sm:justify-between">
          {isNew || !onDelete ? (
            <span />
          ) : (
            <Button
              type="button"
              variant="ghost"
              className="text-muted-foreground hover:text-destructive"
              onClick={onDelete}
              data-testid="button-attribute-delete"
            >
              <Trash2 className="mr-1 h-4 w-4" />
              Delete
            </Button>
          )}
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={onCancel} data-testid="button-attribute-cancel">
              Cancel
            </Button>
            <Button type="button" onClick={onDone} disabled={!!problem || !!next} data-testid="button-attribute-done">
              {isNew ? "Add attribute" : "Done"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
