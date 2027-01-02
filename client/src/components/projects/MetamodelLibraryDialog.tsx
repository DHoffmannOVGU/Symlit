import { useEffect, useState } from "react";
import { ArrowRight, BadgeCheck, Library } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@shared/routes";
import type { LibraryMetamodelSummary } from "@shared/project-file";
import type { Project } from "@shared/schema";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useMetamodelLibrary } from "@/hooks/use-projects";
import { apiCall } from "@/lib/api-client";
import { cn } from "@/lib/utils";

export interface CopiedLibraryMetamodel {
  project: Project;
  example: Project | null;
  firstViewId: number | null;
  firstViewProjectId: number;
}

export interface MetamodelLibraryDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCopied: (result: CopiedLibraryMetamodel) => void;
  onError: (message: string) => void;
}

/**
 * The metamodel library: verified metamodels that come with Symlit (PPR,
 * requirements, Process FMEA, fault tree, hazard analysis). Copying one makes it the user's own
 * metamodel, optionally with an example model built on the copy.
 */
export function MetamodelLibraryDialog({ open, onOpenChange, onCopied, onError }: MetamodelLibraryDialogProps) {
  const { data: library, isLoading } = useMetamodelLibrary(open);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [withExample, setWithExample] = useState(true);
  const queryClient = useQueryClient();
  const selected = library?.find((entry) => entry.id === selectedId) ?? library?.[0] ?? null;

  // A new choice suggests its own name.
  const selectedName = selected?.metamodelName;
  useEffect(() => {
    if (selectedName) setName(selectedName);
  }, [selectedName]);

  const copy = useMutation({
    mutationFn: (entry: LibraryMetamodelSummary) =>
      apiCall(api.metamodelLibrary.copy, {
        params: { libraryId: entry.id },
        body: { name: name.trim() || entry.metamodelName, withExample },
      }),
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: [api.projects.list.path] });
      onCopied(result);
    },
    onError: (error) => onError(error instanceof Error ? error.message : "Please try again."),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-4xl" data-testid="dialog-metamodel-library">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Library className="h-5 w-5 text-primary" />
            Metamodel library
          </DialogTitle>
          <DialogDescription>
            Verified metamodels that come with Symlit. Copy one into your projects: the copy is yours to change, and later
            versions of the library never change it.
          </DialogDescription>
        </DialogHeader>

        {isLoading || !library ? (
          <p className="py-8 text-center text-sm text-muted-foreground">Loading the library…</p>
        ) : (
          <div className="grid gap-4 md:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]">
            <div className="space-y-2" role="list" aria-label="Library metamodels">
              {library.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  role="listitem"
                  onClick={() => setSelectedId(entry.id)}
                  aria-pressed={entry.id === selected?.id}
                  className={cn(
                    "w-full rounded-xl border p-3 text-left transition-colors hover:border-primary/50 hover:bg-primary/5",
                    entry.id === selected?.id ? "border-primary bg-primary/5" : "border-border",
                  )}
                  data-testid={`library-entry-${entry.id}`}
                >
                  <p className="text-sm font-medium">{entry.name}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {entry.types.length} types · {entry.relationships.length} relationships
                  </p>
                </button>
              ))}
            </div>

            {selected && (
              <div className="min-w-0 space-y-4" data-testid="library-detail">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base font-semibold">{selected.name}</h3>
                    <span
                      className="inline-flex items-center gap-1 rounded-full border border-emerald-600/30 bg-emerald-600/10 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-400"
                      title="Symlit's tests copy this metamodel with its example model on every build, validate it and check its calculations against values worked out by hand."
                    >
                      <BadgeCheck className="h-3.5 w-3.5" />
                      Verified · version {selected.version}
                    </span>
                  </div>
                  <p className="text-sm text-muted-foreground">{selected.description}</p>
                </div>

                <section className="space-y-1.5">
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Types</h4>
                  <ul className="flex flex-wrap gap-1.5">
                    {selected.types.map((type) => (
                      <li
                        key={type.name}
                        className="rounded-md border border-border bg-background px-2 py-1 text-xs"
                        style={type.color ? { borderLeft: `3px solid ${type.color}` } : undefined}
                        title={type.calculated.length > 0 ? `Calculates ${type.calculated.join(", ")}` : undefined}
                      >
                        <span className="font-medium">{type.name}</span>
                        {type.calculated.length > 0 && (
                          <span className="text-muted-foreground"> · calculates {type.calculated.join(", ")}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>

                <section className="space-y-1.5">
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Relationships</h4>
                  <ul className="space-y-0.5 text-xs">
                    {selected.relationships.map((relationship) => (
                      <li key={`${relationship.source}-${relationship.name}-${relationship.target}`} className="flex flex-wrap items-center gap-1">
                        <span>{relationship.source}</span>
                        <ArrowRight className="h-3 w-3 text-muted-foreground" />
                        <span className="italic text-muted-foreground">{relationship.name}</span>
                        <ArrowRight className="h-3 w-3 text-muted-foreground" />
                        <span>{relationship.target}</span>
                      </li>
                    ))}
                  </ul>
                </section>

                {selected.rules.length > 0 && (
                  <section className="space-y-1.5">
                    <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Rules it brings</h4>
                    <ul className="list-disc space-y-0.5 pl-4 text-xs">
                      {selected.rules.map((rule) => (
                        <li key={rule}>{rule}</li>
                      ))}
                    </ul>
                  </section>
                )}

                {selected.sheets.length > 0 && (
                  <section className="space-y-1.5">
                    <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Sheets it fills in, also for Excel</h4>
                    <ul className="list-disc space-y-0.5 pl-4 text-xs">
                      {selected.sheets.map((sheet) => (
                        <li key={sheet}>{sheet}</li>
                      ))}
                    </ul>
                  </section>
                )}

                <form
                  className="space-y-3 rounded-xl border border-border bg-muted/30 p-3"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (!copy.isPending) copy.mutate(selected);
                  }}
                >
                  <div className="space-y-1.5">
                    <Label htmlFor="library-copy-name">Name of your copy</Label>
                    <Input
                      id="library-copy-name"
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      data-testid="input-library-copy-name"
                    />
                  </div>
                  <label className="flex items-start gap-2 text-sm">
                    <Checkbox
                      checked={withExample}
                      onCheckedChange={(value) => setWithExample(value === true)}
                      className="mt-0.5"
                      data-testid="checkbox-library-example"
                    />
                    <span>
                      Also create the example model <span className="font-medium">{selected.example.name}</span>
                      <span className="block text-xs text-muted-foreground">
                        {selected.example.description} {selected.example.elements} elements, built on your copy.
                      </span>
                    </span>
                  </label>
                  <DialogFooter>
                    <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
                      Close
                    </Button>
                    <Button type="submit" disabled={copy.isPending || !name.trim()} data-testid="button-copy-library-metamodel">
                      {copy.isPending ? "Copying…" : "Copy to my projects"}
                    </Button>
                  </DialogFooter>
                </form>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
