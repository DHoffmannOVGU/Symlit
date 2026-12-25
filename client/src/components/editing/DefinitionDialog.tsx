import { useState, type ReactNode } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { DeleteConfirmDialog } from "@/components/flow/dialogs/DeleteConfirmDialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { UnsavedQuestion } from "./UnsavedQuestion";
import type { DefinitionEditing } from "./useDefinitionDraft";

export interface DefinitionItem {
  key: string;
  id: string;
  name: string;
  /** Shown when the pointer rests on its button. */
  hint?: string;
}

export interface DefinitionDialogProps<T> {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: ReactNode;
  /** The size of the dialog. */
  className: string;
  /** Names the parts for tests: "sheet" gives button-sheet-new, sheet-editor and so on. */
  testIdPrefix: string;
  canEdit: boolean;
  editing: DefinitionEditing<T>;
  items: DefinitionItem[];
  selectedKey: string | null;
  onSelect: (key: string) => void;
  onNew: () => void;
  onEdit: () => void;
  /** Deletes the selected one; throws when it was not deleted. */
  onDelete: () => Promise<void>;
  /** What deleting the selected one does and does not take away. */
  deleteNote: string;
  /** Said in place of the buttons when there are none; null while they are loading. */
  empty: string | null;
  /** Above the buttons, such as a warning about unsaved changes of the diagram. */
  notice?: ReactNode;
  /** Further buttons for the selected one. */
  actions?: ReactNode;
  /** The form for the draft; Save and Cancel are added below it. */
  form: ReactNode;
  /** What the selected one, or the draft, gives. */
  children: ReactNode;
}

/**
 * The frame in which a project's definitions are chosen, added, edited and deleted, each beside what
 * it gives: sheets beside their table, balance spaces beside their balance. Closing it with changes
 * asks first (#535); Cancel says what it does and does not ask.
 */
export function DefinitionDialog<T>({
  open,
  onOpenChange,
  title,
  description,
  className,
  testIdPrefix: prefix,
  canEdit,
  editing,
  items,
  selectedKey,
  onSelect,
  onNew,
  onEdit,
  onDelete,
  deleteNote,
  empty,
  notice,
  actions,
  form,
  children,
}: DefinitionDialogProps<T>) {
  const { toast } = useToast();
  const [asking, setAsking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const { noun, draft, changed, problem, saving } = editing;
  const selected = items.find((item) => item.key === selectedKey) ?? null;

  const close = () => {
    editing.cancel();
    onOpenChange(false);
  };
  const remove = async () => {
    setDeleting(false);
    try {
      await onDelete();
    } catch (error) {
      toast({ variant: "destructive", title: `The ${noun} was not deleted`, description: error instanceof Error ? error.message : undefined });
    }
  };

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (next) onOpenChange(true);
          else if (changed) setAsking(true);
          else close();
        }}
      >
        <DialogContent className={cn("flex flex-col gap-3", className)} data-testid={`dialog-${prefix}s`}>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          {notice}

          <div className="flex flex-wrap items-center gap-2">
            {items.map((item) => (
              <Button
                key={item.key}
                size="sm"
                variant={item.key === selectedKey && !draft?.isNew ? "default" : "outline"}
                disabled={draft !== null}
                onClick={() => onSelect(item.key)}
                title={item.hint}
                data-testid={`button-${prefix}-${item.id}`}
              >
                {item.name}
              </Button>
            ))}
            {items.length === 0 && !draft && empty ? (
              <span className="text-sm text-muted-foreground" data-testid={`text-no-${prefix}s`}>
                {empty}
              </span>
            ) : null}
            {!draft ? (
              <div className="ml-auto flex items-center gap-2">
                {canEdit ? (
                  <Button size="sm" variant="outline" onClick={onNew} data-testid={`button-${prefix}-new`}>
                    <Plus className="mr-1 h-4 w-4" /> New {noun}
                  </Button>
                ) : null}
                {canEdit && selected ? (
                  <>
                    <Button size="sm" variant="outline" onClick={onEdit} data-testid={`button-${prefix}-edit`}>
                      <Pencil className="mr-1 h-4 w-4" /> Edit
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setDeleting(true)} data-testid={`button-${prefix}-delete`}>
                      <Trash2 className="mr-1 h-4 w-4" /> Delete
                    </Button>
                  </>
                ) : null}
                {selected ? actions : null}
              </div>
            ) : null}
          </div>

          <div className="flex min-h-0 flex-1 gap-3">
            {draft ? (
              <div className="flex w-[400px] shrink-0 flex-col rounded-md border bg-muted/30" data-testid={`${prefix}-editor`}>
                <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">{form}</div>
                <div className="flex items-center justify-end gap-2 border-t p-3">
                  {problem ? (
                    <p className="mr-auto text-xs text-destructive" data-testid={`${prefix}-editor-error`}>
                      {problem}
                    </p>
                  ) : null}
                  <Button size="sm" variant="outline" onClick={editing.cancel} data-testid={`button-${prefix}-cancel`}>
                    Cancel
                  </Button>
                  <Button size="sm" onClick={() => void editing.save()} disabled={saving || problem !== null} data-testid={`button-${prefix}-save`}>
                    Save
                  </Button>
                </div>
              </div>
            ) : null}
            {children}
          </div>
        </DialogContent>
      </Dialog>
      <UnsavedQuestion
        open={asking}
        onOpenChange={setAsking}
        what={`this ${noun}`}
        action="Save"
        canKeep={problem === null && !saving}
        onKeep={async () => {
          if (await editing.save()) onOpenChange(false);
        }}
        onDiscard={close}
      />
      <DeleteConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={`Delete the ${noun} “${selected?.name ?? ""}”?`}
        description={`${deleteNote} The ${noun} cannot be brought back.`}
        onConfirm={() => void remove()}
      />
    </>
  );
}
