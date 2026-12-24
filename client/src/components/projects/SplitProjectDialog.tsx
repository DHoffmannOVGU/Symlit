import { useEffect, useState, type FormEvent } from "react";
import { useLocation } from "wouter";
import { Loader2 } from "lucide-react";
import type { Project, View } from "@shared/schema";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useMoveDiagrams } from "@/hooks/use-projects";
import { useToast } from "@/hooks/use-toast";

const NEW_PROJECT = "new";

const counted = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/**
 * Splits a model: chosen diagrams move into a new project linked to it, or
 * into one that is linked already (which also puts a split model together
 * again).
 */
export function SplitProjectDialog({
  open,
  onOpenChange,
  project,
  views,
  linkedProjects,
  currentViewId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  project: { id: number; name: string };
  views: View[];
  linkedProjects: Project[];
  currentViewId?: number;
}) {
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  const [target, setTarget] = useState(NEW_PROJECT);
  const [name, setName] = useState("");
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const moveDiagrams = useMoveDiagrams();

  useEffect(() => {
    if (!open) return;
    setChosen(new Set());
    setTarget(NEW_PROJECT);
    setName("");
  }, [open]);

  const isNew = target === NEW_PROJECT;
  const leavesNothing = isNew && views.length > 0 && chosen.size === views.length;
  const canMove = chosen.size > 0 && !leavesNothing && (!isNew || name.trim().length > 0);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canMove || moveDiagrams.isPending) return;
    moveDiagrams.mutate(
      { id: project.id, viewIds: Array.from(chosen), ...(isNew ? { name: name.trim() } : { toProjectId: Number(target) }) },
      {
        onSuccess: (result) => {
          onOpenChange(false);
          toast({
            title: `Moved ${counted(result.movedDiagrams, "diagram", "diagrams")} to "${result.project.name}"`,
            description: `${counted(result.movedElements, "element", "elements")} moved with ${result.movedDiagrams === 1 ? "it" : "them"}.${
              result.sharedElements > 0
                ? ` ${counted(result.sharedElements, "element is", "elements are")} also shown there and ${result.sharedElements === 1 ? "is" : "are"} edited here.`
                : ""
            }`,
          });
          // The open diagram went along: follow it.
          if (currentViewId !== undefined && chosen.has(currentViewId)) setLocation(`/project/${result.project.id}/view/${currentViewId}`);
        },
        onError: (error) =>
          toast({ title: "The project was not split", description: error instanceof Error ? error.message : undefined, variant: "destructive" }),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[520px]" data-testid="dialog-split-project">
        <DialogHeader>
          <DialogTitle>Split "{project.name}"</DialogTitle>
          <DialogDescription>
            The chosen diagrams move to another project, with the elements only they show. The two projects stay linked:
            each can show the other's elements, and formulas, rules and sheets see both.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Diagrams to move</legend>
            <div className="max-h-60 space-y-2 overflow-y-auto rounded-md border p-3 text-sm">
              {views.length === 0 && <p className="text-muted-foreground">No diagrams yet.</p>}
              {views.map((view) => (
                <label key={view.id} className="flex items-center gap-2">
                  <Checkbox
                    checked={chosen.has(view.id)}
                    onCheckedChange={(checked) =>
                      setChosen((current) => {
                        const next = new Set(current);
                        if (checked === true) next.add(view.id);
                        else next.delete(view.id);
                        return next;
                      })
                    }
                    data-testid={`checkbox-split-view-${view.id}`}
                  />
                  <span>{view.name}</span>
                </label>
              ))}
            </div>
            {leavesNothing && <p className="text-xs text-muted-foreground">Leave at least one diagram here.</p>}
          </fieldset>
          {linkedProjects.length > 0 && (
            <div className="space-y-2">
              <Label htmlFor="split-target">Move to</Label>
              <Select value={target} onValueChange={setTarget}>
                <SelectTrigger id="split-target" data-testid="select-split-target">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NEW_PROJECT}>A new project</SelectItem>
                  {linkedProjects.map((linked) => (
                    <SelectItem key={linked.id} value={String(linked.id)}>
                      {linked.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {isNew && (
            <div className="space-y-2">
              <Label htmlFor="split-name">Name of the new project</Label>
              <Input
                id="split-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="e.g. Control system"
                maxLength={200}
                data-testid="input-split-name"
              />
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!canMove || moveDiagrams.isPending} data-testid="button-confirm-split">
              {moveDiagrams.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Move
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
