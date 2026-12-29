import { useEffect, useRef, useState } from "react";
import { Library } from "lucide-react";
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
import { cn } from "@/lib/utils";
import { fullVocabularyDraft, MetamodelSetupFields, type MetamodelSetupDraft } from "./MetamodelSetupFields";
import { BLANK_METAMODEL, BLANK_MODEL } from "@/lib/project-starts";
import type { CreateProjectRequest } from "./useProjectCreation";

const NO_METAMODEL = "none";

/** The two things to start with, side by side at the top of the dialog. */
type StartKind = "metamodel" | "model";

const START_KINDS: Array<{ kind: StartKind; label: string; testId: string; hint: string }> = [
  {
    kind: "metamodel",
    label: "Metamodel",
    testId: `select-template-${BLANK_METAMODEL}`,
    hint: "Your own vocabulary: the types of things in your domain and how they may relate.",
  },
  {
    kind: "model",
    label: "Model",
    testId: `select-template-${BLANK_MODEL}`,
    hint: "A concrete system, built from the types of a metamodel or the built-in ones.",
  },
];

export interface ProjectCreateDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The user's metamodels, offered as the basis of a new model. */
  metamodels: Project[];
  /** Opens on this start (e.g. "New model from this metamodel"). */
  initialStart?: string;
  initialBasedOn?: number | null;
  isCreating: boolean;
  onCreate: (request: CreateProjectRequest) => void;
  /** Opens the metamodel library instead (verified metamodels to copy). */
  onOpenLibrary?: () => void;
}

/**
 * Creating a project in one small step: what it is (a metamodel or a model),
 * its name, and for a model the metamodel it uses.
 * A new metamodel offers every kind; narrowing them is optional and folded away.
 */
export function ProjectCreateDialog({
  open,
  onOpenChange,
  metamodels,
  initialStart,
  initialBasedOn = null,
  isCreating,
  onCreate,
  onOpenLibrary,
}: ProjectCreateDialogProps) {
  const [startKind, setStartKind] = useState<StartKind>("metamodel");
  const [name, setName] = useState("");
  const [basedOn, setBasedOn] = useState<number | null>(null);
  const [setup, setSetup] = useState<MetamodelSetupDraft>(fullVocabularyDraft);
  const nameRef = useRef<HTMLInputElement>(null);

  const chooseKind = (kind: StartKind) => {
    setStartKind(kind);
    nameRef.current?.focus();
  };

  // Every opening starts fresh, on the requested start if there is one.
  useEffect(() => {
    if (!open) return;
    setSetup(fullVocabularyDraft());
    setBasedOn(initialBasedOn);
    setName("");
    setStartKind(initialStart === BLANK_MODEL ? "model" : "metamodel");
  }, [open, initialStart, initialBasedOn]);

  const projectType = startKind === "metamodel" ? "metamodel" : "instance";
  const canCreate = !!name.trim();

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canCreate) return;
    onCreate({
      projectType,
      name: name.trim(),
      description: "",
      basedOn: startKind === "model" ? basedOn : null,
      metamodelSetup: startKind === "metamodel" ? normalizeMetamodelSetup({ version: 1, ...setup }) : null,
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[95vw] max-h-[90vh] overflow-y-auto sm:max-w-[460px]">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>New project</DialogTitle>
            <DialogDescription className="sr-only">
              Choose what to create, name it, and create it.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1" role="radiogroup" aria-label="What to create">
              {START_KINDS.map((item) => (
                <button
                  key={item.kind}
                  type="button"
                  role="radio"
                  aria-checked={startKind === item.kind}
                  onClick={() => chooseKind(item.kind)}
                  className={cn(
                    "rounded-md px-2 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    startKind === item.kind
                      ? "bg-background text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                  data-testid={item.testId}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <p className="text-xs leading-5 text-muted-foreground" data-testid="text-start-hint">
              {START_KINDS.find((item) => item.kind === startKind)?.hint}
            </p>
          </div>

          {onOpenLibrary && initialBasedOn === null && (
            <button
              type="button"
              onClick={onOpenLibrary}
              className="flex w-full items-center gap-2 rounded-lg border border-dashed border-border p-2.5 text-left text-sm transition-colors hover:border-primary/50 hover:bg-primary/5"
              data-testid="button-open-library-from-create"
            >
              <Library className="h-4 w-4 shrink-0 text-primary" />
              <span>
                <span className="font-medium">Copy a verified metamodel</span>
                <span className="block text-xs text-muted-foreground">
                  PPR, requirements or Process FMEA from the library, to change as your own, with an example model if you like.
                </span>
              </span>
            </button>
          )}

          <div className="space-y-2">
            <Label htmlFor="project-name">Name</Label>
            <Input
              id="project-name"
              ref={nameRef}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={projectType === "metamodel" ? "e.g. Drone types" : "e.g. Delivery drone"}
              autoFocus
              data-testid="input-project-name"
            />
          </div>

          {startKind === "model" && (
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
              {metamodels.length === 0 && (
                <p className="text-xs leading-5 text-muted-foreground">
                  You have no metamodel yet. The built-in types are enough to start; you can reference a metamodel later.
                </p>
              )}
            </div>
          )}

          {startKind === "metamodel" && <MetamodelSetupFields value={setup} onChange={setSetup} />}

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={isCreating || !canCreate} data-testid="button-create-project">
              {isCreating ? "Creating…" : `Create ${startKind}`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
