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

/** The two things to start with, at the top of the dialog; one has to choose (#608). */
type StartKind = "metamodel" | "model";

const START_KINDS: Array<{ kind: StartKind; label: string; testId: string; hint: string }> = [
  {
    kind: "metamodel",
    label: "Metamodel",
    testId: `select-template-${BLANK_METAMODEL}`,
    hint: "Say which types of things there are, such as Instrument, and how they may relate.",
  },
  {
    kind: "model",
    label: "Model",
    testId: `select-template-${BLANK_MODEL}`,
    hint: "Enter the things themselves, such as each instrument, with the types of a metamodel or the built-in ones.",
  },
];

export interface ProjectCreateDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The user's metamodels, offered as the basis of a new model. */
  metamodels: Project[];
  /** Opens on this start (e.g. "New model from this metamodel"); without one, nothing is chosen. */
  initialStart?: string;
  initialBasedOn?: number | null;
  isCreating: boolean;
  onCreate: (request: CreateProjectRequest) => void;
  /** Opens the metamodel library instead (verified metamodels to copy). */
  onOpenLibrary?: () => void;
}

/**
 * Creating a project in one small step: what it is (a metamodel or a model),
 * its name, and for a model the metamodel it uses. What it is has to be
 * chosen: someone with a list to enter must not start in a metamodel because
 * that stood there (#608).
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
  const [startKind, setStartKind] = useState<StartKind | null>(null);
  const [name, setName] = useState("");
  const [basedOn, setBasedOn] = useState<number | null>(null);
  const [setup, setSetup] = useState<MetamodelSetupDraft>(fullVocabularyDraft);
  const nameRef = useRef<HTMLInputElement>(null);

  const chooseKind = (kind: StartKind) => {
    setStartKind(kind);
    // The first choice brings the name field, which then takes the focus itself.
    nameRef.current?.focus();
  };

  // Every opening starts fresh, on the requested start if there is one.
  useEffect(() => {
    if (!open) return;
    setSetup(fullVocabularyDraft());
    setBasedOn(initialBasedOn);
    setName("");
    setStartKind(initialStart === BLANK_MODEL ? "model" : initialStart === BLANK_METAMODEL ? "metamodel" : null);
  }, [open, initialStart, initialBasedOn]);

  const canCreate = startKind !== null && !!name.trim();

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canCreate) return;
    onCreate({
      projectType: startKind === "metamodel" ? "metamodel" : "instance",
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
            <p id="project-start-question" className="text-sm font-medium">
              What do you want to do?
            </p>
            <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-labelledby="project-start-question">
              {START_KINDS.map((item) => (
                <button
                  key={item.kind}
                  type="button"
                  role="radio"
                  aria-checked={startKind === item.kind}
                  aria-label={item.label}
                  aria-describedby={`project-start-${item.kind}`}
                  onClick={() => chooseKind(item.kind)}
                  className={cn(
                    "flex flex-col rounded-lg border p-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    startKind === item.kind ? "border-primary bg-primary/5" : "border-border hover:border-primary/50",
                  )}
                  data-testid={item.testId}
                >
                  <span className="block text-sm font-medium">{item.label}</span>
                  <span id={`project-start-${item.kind}`} className="block text-xs leading-5 text-muted-foreground">
                    {item.hint}
                  </span>
                </button>
              ))}
            </div>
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

          {startKind && (
            <div className="space-y-2">
              <Label htmlFor="project-name">Name</Label>
              <Input
                id="project-name"
                ref={nameRef}
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={startKind === "metamodel" ? "e.g. Drone types" : "e.g. Delivery drone"}
                autoFocus
                data-testid="input-project-name"
              />
            </div>
          )}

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
              {isCreating ? "Creating…" : `Create ${startKind ?? ""}`.trim()}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
