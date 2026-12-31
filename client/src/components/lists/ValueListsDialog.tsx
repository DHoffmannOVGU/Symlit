import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { api } from "@shared/routes";
import { namesIn, newListEntry, newValueList, projectValueListsSchema, readValueLists, type ListEntry, type ValueList } from "@shared/value-lists";
import { UnsavedQuestion } from "@/components/editing/UnsavedQuestion";
import { useWarnBeforeUnload } from "@/components/editing/useWarnBeforeUnload";
import { DeleteConfirmDialog } from "@/components/flow/dialogs/DeleteConfirmDialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useProject, useUpdateProject } from "@/hooks/use-projects";
import { useToast } from "@/hooks/use-toast";
import { apiCall } from "@/lib/api-client";

/*
 * The lists of a metamodel (shared/value-lists.ts): named entries, such as
 * gases, that its types' attributes can hold a value for each of.
 */

export interface ValueListsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: number;
  canEdit: boolean;
}

/** What is about to be taken away, and what that does. */
type Removal = { title: string; description: string; action: string; run: () => void };

type Holder = { attributes?: Array<{ name?: string; per?: unknown }> };

export function ValueListsDialog({ open, onOpenChange, projectId, canEdit }: ValueListsDialogProps) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const updateProject = useUpdateProject();
  const { data: project } = useProject(projectId);
  const stored = useMemo(() => readValueLists(project?.valueLists), [project?.valueLists]);
  const [lists, setLists] = useState<ValueList[]>([]);
  const [entryDrafts, setEntryDrafts] = useState<Record<string, string>>({});
  const [asking, setAsking] = useState(false);
  const [removal, setRemoval] = useState<Removal | null>(null);
  useEffect(() => {
    if (!open) return;
    setLists(stored);
    setEntryDrafts({});
  }, [open, stored]);

  // Which attributes of the types use a list, to say what taking something away does.
  const graphQuery = useQuery({
    queryKey: [api.projects.graph.path, projectId],
    queryFn: () => apiCall(api.projects.graph, { params: { id: projectId } }),
    enabled: open,
  });
  const usersOf = (listId: string): string[] => {
    const holders = [...(graphQuery.data?.elements ?? []), ...(graphQuery.data?.relationships ?? [])] as Holder[];
    return Array.from(new Set(holders.flatMap((holder) => (holder.attributes ?? []).filter((attribute) => attribute.per === listId).map((attribute) => attribute.name ?? "an attribute"))));
  };
  const usersText = (listId: string) => {
    const names = usersOf(listId);
    const LISTED = 5;
    return names.slice(0, LISTED).map((name) => `"${name}"`).join(", ") + (names.length > LISTED ? ` and ${names.length - LISTED} more` : "");
  };

  const change = (id: string, patch: (list: ValueList) => ValueList) => setLists((current) => current.map((list) => (list.id === id ? patch(list) : list)));
  /** The names typed and not added yet, several with commas: H2, N2, NH3. */
  const typedNames = (list: ValueList) => namesIn(entryDrafts[list.id] ?? "");
  // They belong to the list when it is saved.
  const withTyped = (entryOf: (name: string, index: number) => ListEntry) =>
    lists.map((list) => ({ ...list, entries: [...list.entries, ...typedNames(list).map(entryOf)] }));
  const complete = withTyped((name, index) => ({ id: `typed${index}`, name }));
  const checked = projectValueListsSchema.safeParse(complete);
  const problem = checked.success ? null : checked.error.issues[0].message;
  const changed = canEdit && JSON.stringify(complete) !== JSON.stringify(stored);
  useWarnBeforeUnload(open && changed);
  const requestClose = () => (changed ? setAsking(true) : onOpenChange(false));

  const addEntry = (list: ValueList) => {
    const names = typedNames(list);
    if (names.length === 0) return;
    change(list.id, (current) => ({ ...current, entries: [...current.entries, ...names.map(newListEntry)] }));
    setEntryDrafts((current) => ({ ...current, [list.id]: "" }));
  };
  const removeEntry = (list: ValueList, entry: ListEntry) => {
    const used = usersText(list.id);
    const run = () => change(list.id, (current) => ({ ...current, entries: current.entries.filter((candidate) => candidate.id !== entry.id) }));
    if (!used) return run();
    setRemoval({
      title: `Take “${entry.name}” out of ${list.name}?`,
      description: `${used} then ${usersOf(list.id).length === 1 ? "has" : "have"} no value for it, here and in every model: once the lists are saved, what was entered for ${entry.name} is no longer shown or calculated with.`,
      action: "Take out",
      run,
    });
  };
  const removeList = (list: ValueList) => {
    const used = usersText(list.id);
    const run = () => setLists((current) => current.filter((candidate) => candidate.id !== list.id));
    if (!used) return run();
    setRemoval({
      title: `Delete the list “${list.name}”?`,
      description: `${used} ${usersOf(list.id).length === 1 ? "has" : "have"} a value for each of its entries. Once the lists are saved, they are no longer shown or calculated with, here and in every model.`,
      action: "Delete",
      run,
    });
  };
  const move = (list: ValueList, index: number, by: number) =>
    change(list.id, (current) => {
      const entries = [...current.entries];
      const [moved] = entries.splice(index, 1);
      entries.splice(index + by, 0, moved);
      return { ...current, entries };
    });

  const save = async () => {
    try {
      await updateProject.mutateAsync({ id: projectId, valueLists: withTyped(newListEntry) });
      await queryClient.invalidateQueries({ queryKey: [api.projects.graph.path] });
      onOpenChange(false);
    } catch (error) {
      toast({ variant: "destructive", title: "The lists were not saved", description: error instanceof Error ? error.message : undefined });
    }
  };

  return (
    <>
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : requestClose())}>
      <DialogContent className="flex max-h-[85vh] max-w-xl flex-col" data-testid="dialog-value-lists">
        <DialogHeader>
          <DialogTitle>Lists</DialogTitle>
          <DialogDescription>
            A list names things an attribute can have a value for each of: the gases of a stream, the months of a year. In an
            attribute&apos;s editor, choose the list under Holds.{" "}
            {project?.projectType === "metamodel" ? "Models based on this metamodel follow the list." : null}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
          {lists.length === 0 ? (
            <p className="text-sm text-muted-foreground" data-testid="text-no-value-lists">
              No lists yet.
            </p>
          ) : null}
          {lists.map((list, listIndex) => (
            <div key={list.id} className="space-y-3 rounded-md border p-3" data-testid={`value-list-${listIndex}`}>
              <div className="flex items-end gap-2">
                <div className="flex-1 space-y-1">
                  <Label className="text-xs" htmlFor={`value-list-name-${listIndex}`}>
                    Name of the list
                  </Label>
                  <Input
                    id={`value-list-name-${listIndex}`}
                    value={list.name}
                    disabled={!canEdit}
                    autoFocus={list.name === ""}
                    placeholder="e.g. Gases"
                    onChange={(event) => change(list.id, (current) => ({ ...current, name: event.target.value }))}
                    data-testid={`input-value-list-name-${listIndex}`}
                  />
                </div>
                {canEdit ? (
                  <Button type="button" variant="ghost" size="icon" onClick={() => removeList(list)} aria-label={`Delete the list ${list.name}`} data-testid={`button-value-list-delete-${listIndex}`}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                ) : null}
              </div>
              <div className="space-y-1">
                {list.entries.map((entry, index) => (
                  <div key={entry.id} className="flex items-center gap-1">
                    <Input
                      value={entry.name}
                      disabled={!canEdit}
                      aria-label={`Entry ${index + 1} of ${list.name}`}
                      onChange={(event) => {
                        const name = event.target.value;
                        change(list.id, (current) => ({ ...current, entries: current.entries.map((candidate) => (candidate.id === entry.id ? { ...candidate, name } : candidate)) }));
                      }}
                      className="h-8"
                      data-testid={`input-list-entry-${listIndex}-${index}`}
                    />
                    {canEdit ? (
                      <>
                        <Button type="button" variant="ghost" size="icon" className="h-8 w-8" disabled={index === 0} onClick={() => move(list, index, -1)} aria-label={`Move ${entry.name} up`}>
                          <ArrowUp className="h-3.5 w-3.5" />
                        </Button>
                        <Button type="button" variant="ghost" size="icon" className="h-8 w-8" disabled={index === list.entries.length - 1} onClick={() => move(list, index, 1)} aria-label={`Move ${entry.name} down`}>
                          <ArrowDown className="h-3.5 w-3.5" />
                        </Button>
                        <Button type="button" variant="ghost" size="icon" className="h-8 w-8" onClick={() => removeEntry(list, entry)} aria-label={`Take ${entry.name} out`} data-testid={`button-list-entry-remove-${listIndex}-${index}`}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </>
                    ) : null}
                  </div>
                ))}
                {canEdit ? (
                  <div className="flex items-center gap-1">
                    <Input
                      value={entryDrafts[list.id] ?? ""}
                      placeholder="Add an entry, or several with commas: H2, N2, NH3"
                      aria-label={`New entry of ${list.name}`}
                      onChange={(event) => setEntryDrafts((current) => ({ ...current, [list.id]: event.target.value }))}
                      onKeyDown={(event) => {
                        if (event.key !== "Enter") return;
                        event.preventDefault();
                        addEntry(list);
                      }}
                      className="h-8"
                      data-testid={`input-list-entry-new-${listIndex}`}
                    />
                    <Button type="button" variant="outline" size="icon" className="h-8 w-8" onClick={() => addEntry(list)} aria-label="Add the entry" data-testid={`button-list-entry-add-${listIndex}`}>
                      <Plus className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ) : null}
              </div>
              {usersText(list.id) ? <p className="text-xs text-muted-foreground">Used by {usersText(list.id)}.</p> : null}
            </div>
          ))}
          {canEdit ? (
            <Button type="button" variant="outline" size="sm" onClick={() => setLists((current) => [...current, newValueList()])} data-testid="button-value-list-new">
              <Plus className="mr-1 h-4 w-4" /> New list
            </Button>
          ) : null}
        </div>
        {canEdit ? (
          <DialogFooter className="items-center gap-2">
            {changed && problem ? <p className="mr-auto text-xs text-destructive">{problem}</p> : null}
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="button" onClick={save} disabled={!changed || !!problem || updateProject.isPending} data-testid="button-value-lists-save">
              Save
            </Button>
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
    <UnsavedQuestion
      open={asking}
      onOpenChange={setAsking}
      what="these lists"
      action="Save"
      canKeep={!problem && !updateProject.isPending}
      onKeep={() => void save()}
      onDiscard={() => onOpenChange(false)}
    />
    <DeleteConfirmDialog
      open={removal !== null}
      onOpenChange={(next) => !next && setRemoval(null)}
      title={removal?.title}
      description={removal?.description}
      action={removal?.action}
      onConfirm={() => {
        removal?.run();
        setRemoval(null);
      }}
    />
    </>
  );
}
