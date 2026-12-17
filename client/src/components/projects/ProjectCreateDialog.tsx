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
import { BLANK_METAMODEL, BLANK_MODEL, isBlankStart, type ProjectStartOption } from "@/lib/project-templates";
import { getProjectTypeMeta } from "./project-types";
import type { CreateProjectRequest } from "./useProjectCreation";

const NO_METAMODEL = "none";

/** The three ways to start, side by side at the top of the dialog. */
type StartKind = "metamodel" | "model" | "template";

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
  {
    kind: "template",
    label: "From a template",
    testId: "select-start-template",
    hint: "A small ready-made project with a first diagram to build on.",
  },
];

export interface ProjectCreateDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Blank options and templates (`projectStartOptions`). */
  options: ProjectStartOption[];
  /** The user's metamodels, offered as the basis of a new model. */
  metamodels: Project[];
  /** Opens on this start (e.g. "New model from this metamodel", or a template). */
  initialStart?: string;
  initialBasedOn?: number | null;
  isCreating: boolean;
  onCreate: (request: CreateProjectRequest) => void;
  /** Opens the metamodel library instead (verified metamodels to copy). */
  onOpenLibrary?: () => void;
}

/**
 * Creating a project in one small step: what it is (a metamodel, a model, or
 * a project template), its name, and for a model the metamodel it uses.
 * A new metamodel offers every kind; narrowing them is optional and folded away.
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
  const templates = options.filter((option) => !isBlankStart(option.id));
  const [startKind, setStartKind] = useState<StartKind>("metamodel");
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [name, setName] = useState("");
  // A template suggests a name; one the user typed is kept when they switch.
  const [nameIsSuggested, setNameIsSuggested] = useState(false);
  const [basedOn, setBasedOn] = useState<number | null>(null);
  const [setup, setSetup] = useState<MetamodelSetupDraft>(fullVocabularyDraft);
  const nameRef = useRef<HTMLInputElement>(null);

  const suggestName = (suggestion: string, force = false) => {
    if (!force && name.trim() && !nameIsSuggested) return;
    setName(suggestion);
    setNameIsSuggested(suggestion !== "");
  };

  const chooseTemplate = (id: string, force = false) => {
    setTemplateId(id);
    suggestName(options.find((option) => option.id === id)?.template?.projectName ?? "", force);
  };

  const chooseKind = (kind: StartKind) => {
    setStartKind(kind);
    if (kind === "template") chooseTemplate(templateId ?? templates[0]?.id ?? "");
    else suggestName("");
    nameRef.current?.focus();
  };

  // Every opening starts fresh, on the requested start if there is one.
  useEffect(() => {
    if (!open) return;
    setSetup(fullVocabularyDraft());
    setBasedOn(initialBasedOn);
    setTemplateId(null);
    setName("");
    setNameIsSuggested(false);
    if (initialStart && !isBlankStart(initialStart)) {
      setStartKind("template");
      chooseTemplate(initialStart, true);
    } else {
      setStartKind(initialStart === BLANK_MODEL ? "model" : "metamodel");
    }
    // `chooseTemplate` reads `options`; re-running when they load would reset the form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialStart, initialBasedOn]);

  const template = startKind === "template" ? templates.find((option) => option.id === templateId) : undefined;
  const projectType = startKind === "template" ? template?.projectType : startKind === "metamodel" ? "metamodel" : "instance";
  const kindLabel = projectType === "metamodel" ? "metamodel" : "model";
  const canCreate = !!name.trim() && (startKind !== "template" || !!template);

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canCreate) return;
    if (startKind === "template" && template) {
      onCreate({
        kind: "template",
        templateId: template.id,
        name: name.trim(),
        description: template.template?.projectDescription ?? "",
      });
      return;
    }
    onCreate({
      kind: "blank",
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
            <div className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1" role="radiogroup" aria-label="What to create">
              {START_KINDS.map((item) => (
                <button
                  key={item.kind}
                  type="button"
                  role="radio"
                  aria-checked={startKind === item.kind}
                  disabled={item.kind === "template" && templates.length === 0}
                  onClick={() => chooseKind(item.kind)}
                  className={cn(
                    "rounded-md px-2 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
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

          {startKind === "metamodel" && onOpenLibrary && (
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
                  PPR, requirements or Process FMEA from the metamodel library, to change as your own.
                </span>
              </span>
            </button>
          )}

          {startKind === "template" && (
            <div className="grid gap-1.5" role="radiogroup" aria-label="Template">
              {templates.map((option) => {
                const meta = getProjectTypeMeta(option.projectType);
                const Icon = meta.icon;
                const selected = option.id === templateId;
                return (
                  <button
                    key={option.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => chooseTemplate(option.id)}
                    className={cn(
                      "flex w-full items-start gap-2.5 rounded-lg border p-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      selected ? "border-primary bg-primary/5" : "border-border hover:border-primary/40",
                    )}
                    data-testid={`select-template-${option.id}`}
                  >
                    <div className={`rounded-md p-1.5 ${meta.iconClassName}`}>
                      <Icon className="h-3.5 w-3.5" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-medium leading-5">{option.name}</p>
                      <p className="text-xs leading-4 text-muted-foreground">
                        {option.description}
                        {option.template && option.template.includedMetamodels.length > 0
                          ? ` Comes with the metamodel ${option.template.includedMetamodels.join(", ")}.`
                          : ""}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="project-name">Name</Label>
            <Input
              id="project-name"
              ref={nameRef}
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setNameIsSuggested(false);
              }}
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
              {isCreating ? "Creating…" : `Create ${kindLabel}`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
