import { useEffect, useState } from "react";
import { ArrowLeft, Library } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { Project } from "@shared/schema";
import { normalizeMetamodelSetup } from "@shared/metamodel-setup";
import { draftForPurpose, MetamodelSetupFields, type MetamodelSetupDraft } from "./MetamodelSetupFields";
import { BLANK_METAMODEL, isBlankStart, type ProjectStartOption } from "@/lib/project-templates";
import { getProjectTypeMeta } from "./project-types";
import type { CreateProjectRequest } from "./useProjectCreation";

const NO_METAMODEL = "none";

export interface ProjectCreateDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Blank options and templates (`projectStartOptions`). */
  options: ProjectStartOption[];
  /** The user's metamodels, offered as the basis of a new model. */
  metamodels: Project[];
  /** Opens directly on the details of this start (e.g. "New model from this metamodel"). */
  initialStart?: string;
  initialBasedOn?: number | null;
  isCreating: boolean;
  onCreate: (request: CreateProjectRequest) => void;
  /** Opens the metamodel library instead (verified metamodels to copy). */
  onOpenLibrary?: () => void;
}

/**
 * Creating a project in two steps: what to start from (an empty metamodel or
 * model, or a project template), then its name and the few choices that
 * apply to that start.
 */
export function ProjectCreateDialog({
  open,
  onOpenChange,
  options,
  metamodels,
  initialStart,
  initialBasedOn = null,
  isCreating,
  onCreate,
  onOpenLibrary,
}: ProjectCreateDialogProps) {
  const [startId, setStartId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [basedOn, setBasedOn] = useState<number | null>(null);
  const [setup, setSetup] = useState<MetamodelSetupDraft>(() => draftForPurpose("custom"));

  const choose = (id: string) => {
    const option = options.find((candidate) => candidate.id === id);
    setStartId(id);
    setName(option?.template?.projectName ?? "");
    setDescription(option?.template?.projectDescription ?? "");
  };

  // Every opening starts fresh, on the requested start if there is one.
  useEffect(() => {
    if (!open) return;
    setSetup(draftForPurpose("custom"));
    setBasedOn(initialBasedOn);
    setStartId(null);
    setName("");
    setDescription("");
    if (initialStart) choose(initialStart);
    // `choose` reads `options`; re-running when they load would reset the form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialStart, initialBasedOn]);

  const start = options.find((option) => option.id === startId);
  const isMetamodel = start?.projectType === "metamodel";
  const kind = isMetamodel ? "metamodel" : "model";

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!start || !name.trim()) return;
    if (isBlankStart(start.id)) {
      onCreate({
        kind: "blank",
        projectType: start.projectType,
        name: name.trim(),
        description: description.trim(),
        basedOn: start.projectType === "instance" ? basedOn : null,
        metamodelSetup:
          start.id === BLANK_METAMODEL
            ? normalizeMetamodelSetup({ version: 1, ...setup })
            : null,
      });
    } else {
      onCreate({ kind: "template", templateId: start.id, name: name.trim(), description: description.trim() });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[95vw] max-h-[90vh] overflow-y-auto sm:max-w-[620px]">
        {!start ? (
          <>
            <DialogHeader>
              <DialogTitle>New project</DialogTitle>
              <DialogDescription>
                Start empty, or from a project template with a first diagram to build on.
              </DialogDescription>
            </DialogHeader>
            <div className="mt-2 grid gap-2" role="list">
              {options.map((option, index) => {
                const meta = getProjectTypeMeta(option.projectType);
                const Icon = meta.icon;
                return (
                  <div key={option.id} role="listitem">
                    {index === 2 && (
                      <p className="mb-2 mt-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        Project templates
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={() => choose(option.id)}
                      className="flex w-full items-center gap-3 rounded-xl border border-border p-3 text-left transition-colors hover:border-primary/50 hover:bg-primary/5"
                      data-testid={`select-template-${option.id}`}
                    >
                      <div className={`rounded-lg p-2 ${meta.iconClassName}`}>
                        <Icon className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-medium">{option.name}</p>
                        <p className="text-xs text-muted-foreground">{option.description}</p>
                        {option.template && option.template.includedMetamodels.length > 0 && (
                          <p className="mt-1 text-xs text-muted-foreground">
                            Comes with the metamodel {option.template.includedMetamodels.join(", ")}
                          </p>
                        )}
                      </div>
                    </button>
                  </div>
                );
              })}
            </div>
            {onOpenLibrary && (
              <button
                type="button"
                onClick={onOpenLibrary}
                className="mt-1 flex w-full items-center gap-2 rounded-xl border border-dashed border-border p-3 text-left text-sm transition-colors hover:border-primary/50 hover:bg-primary/5"
                data-testid="button-open-library-from-create"
              >
                <Library className="h-4 w-4 shrink-0 text-primary" />
                <span>
                  <span className="font-medium">Copy a verified metamodel</span>
                  <span className="block text-xs text-muted-foreground">
                    PPR, requirements or Process FMEA from the metamodel library, to change as your own.
                  </span>
                </span>
              </button>
            )}
          </>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <DialogHeader>
              <DialogTitle>{isBlankStart(start.id) ? `New ${kind}` : start.name}</DialogTitle>
              <DialogDescription>
                {isBlankStart(start.id)
                  ? start.description
                  : `Creates a ${kind} from this template${
                      start.template?.includedMetamodels.length
                        ? `, together with its metamodel ${start.template.includedMetamodels.join(", ")}`
                        : ""
                    }.`}
              </DialogDescription>
            </DialogHeader>
            <button
              type="button"
              onClick={() => setStartId(null)}
              className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
              data-testid="button-change-start"
            >
              <ArrowLeft className="h-3 w-3" /> Start from something else
            </button>

            <div className="space-y-2">
              <Label htmlFor="project-name">Name</Label>
              <Input
                id="project-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={isMetamodel ? "e.g. Drone types" : "e.g. Delivery drone"}
                autoFocus
                data-testid="input-project-name"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="project-description">
                Description <span className="font-normal text-muted-foreground">(optional)</span>
              </Label>
              <Input
                id="project-description"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="What is it about?"
                data-testid="input-project-description"
              />
            </div>

            {start.id !== BLANK_METAMODEL && isBlankStart(start.id) && (
              <div className="space-y-2">
                <Label>Types from</Label>
                <Select
                  value={basedOn ? String(basedOn) : NO_METAMODEL}
                  onValueChange={(value) => setBasedOn(value === NO_METAMODEL ? null : Number(value))}
                >
                  <SelectTrigger data-testid="select-based-on">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_METAMODEL}>Built-in types (Object, Behavior, …)</SelectItem>
                    {metamodels.map((metamodel) => (
                      <SelectItem key={metamodel.id} value={String(metamodel.id)} data-testid={`option-based-on-${metamodel.id}`}>
                        {metamodel.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  The model's elements are typed by this metamodel. You can change it later with Reference Metamodels.
                </p>
              </div>
            )}

            {start.id === BLANK_METAMODEL && (
              <MetamodelSetupFields
                value={setup}
                onChange={setSetup}
                hint="Pick the closest purpose; it suggests which kinds and relationship types to offer. You can change this later under Edit on the project."
              />
            )}

            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={isCreating || !name.trim()} data-testid="button-create-project">
                {isCreating ? "Creating…" : `Create ${kind}`}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
