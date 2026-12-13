import { ChevronDown } from "lucide-react";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  getConfiguredMagicNodeTypes,
  getConfiguredMagicRelationTypes,
  getMetamodelPurposeRecommendation,
  normalizeMetamodelSetup,
  magicNodeTypeCatalog,
  metamodelPurposeCatalog,
  setupRelationTypeCatalog,
  type MagicNodeType,
  type MagicRelationType,
  type MetamodelPurpose,
} from "@shared/metamodel-setup";

/** What a metamodel offers: its purpose, and the kinds and relationship types of its Add elements tab. */
export interface MetamodelSetupDraft {
  purpose: MetamodelPurpose;
  description: string;
  nodeTypes: MagicNodeType[];
  relationTypes: MagicRelationType[];
}

export const draftForPurpose = (purpose: MetamodelPurpose, description = ""): MetamodelSetupDraft => {
  const recommendation = getMetamodelPurposeRecommendation(purpose);
  return { purpose, description, nodeTypes: recommendation.nodeTypes, relationTypes: recommendation.relationTypes };
};

/**
 * A metamodel's stored setup as the fields edit it. One made before setups
 * existed offers every kind and the original relationship types, as its
 * diagrams do.
 */
export const metamodelSetupDraftOf = (stored: unknown): MetamodelSetupDraft => {
  const setup = normalizeMetamodelSetup(stored);
  return {
    purpose: setup?.purpose ?? "custom",
    description: setup?.description ?? "",
    nodeTypes: getConfiguredMagicNodeTypes(setup),
    relationTypes: getConfiguredMagicRelationTypes(setup).filter((type) => type !== "equivalence"),
  };
};

interface MetamodelSetupFieldsProps {
  value: MetamodelSetupDraft;
  onChange: (value: MetamodelSetupDraft) => void;
  /** The line under the question. */
  hint: string;
  /** Whether the kinds and relationship types are shown from the start. */
  customizeOpen?: boolean;
}

/**
 * The purpose of a metamodel and the kinds and relationship types it offers:
 * chosen when it is created, changed later in its project's Edit dialog (#101).
 */
export function MetamodelSetupFields({ value, onChange, hint, customizeOpen = false }: MetamodelSetupFieldsProps) {
  const { purpose, description, nodeTypes, relationTypes } = value;
  return (
    <div className="space-y-3 rounded-2xl border border-violet-200/70 bg-violet-50/50 p-4 dark:border-violet-900/60 dark:bg-violet-950/20">
      <div className="space-y-1">
        <Label className="text-sm">What is the metamodel for?</Label>
        <p className="text-xs leading-5 text-muted-foreground">{hint}</p>
      </div>
      <RadioGroup
        value={purpose}
        onValueChange={(next) => onChange(draftForPurpose(next as MetamodelPurpose, description))}
        className="grid gap-2 sm:grid-cols-2"
      >
        {metamodelPurposeCatalog.map((item) => (
          <div key={item.id}>
            <RadioGroupItem value={item.id} id={`metamodel-purpose-${item.id}`} className="peer sr-only" />
            <Label
              htmlFor={`metamodel-purpose-${item.id}`}
              className="block cursor-pointer rounded-xl border border-border bg-background p-3 transition-colors hover:border-violet-300 peer-data-[state=checked]:border-violet-500 peer-data-[state=checked]:bg-violet-100/70 dark:peer-data-[state=checked]:bg-violet-950/40"
            >
              <span className="block text-sm font-medium">{item.label}</span>
              <span className="mt-1 block text-xs leading-5 text-muted-foreground">{item.description}</span>
            </Label>
          </div>
        ))}
      </RadioGroup>
      <Collapsible defaultOpen={customizeOpen}>
        <CollapsibleTrigger
          className="group flex items-center gap-1 text-xs font-medium text-violet-700 dark:text-violet-300"
          data-testid="button-adjust-vocabulary"
        >
          <ChevronDown className="h-3.5 w-3.5 transition-transform group-data-[state=open]:rotate-180" />
          Customize kinds and relationship types
          <span className="font-normal text-muted-foreground">
            ({nodeTypes.length} of {magicNodeTypeCatalog.length} kinds, {relationTypes.length} of{" "}
            {setupRelationTypeCatalog.length} relationship types)
          </span>
        </CollapsibleTrigger>
        <CollapsibleContent className="space-y-4 pt-3">
          <div className="space-y-2">
            <Label htmlFor="metamodel-setup-description">
              Describe it briefly <span className="font-normal text-muted-foreground">(optional)</span>
            </Label>
            <Textarea
              id="metamodel-setup-description"
              value={description}
              onChange={(event) => onChange({ ...value, description: event.target.value })}
              placeholder="e.g. A language for modeling autonomous warehouse systems"
              className="resize-none bg-background"
              rows={2}
              data-testid="input-metamodel-setup-description"
            />
          </div>
          <div className="grid gap-5 sm:grid-cols-2">
            <TypeSelectionList
              title="Kinds"
              description="The kinds of types you will define."
              items={magicNodeTypeCatalog}
              selected={nodeTypes}
              onToggle={(type) =>
                onChange({
                  ...value,
                  nodeTypes: nodeTypes.includes(type)
                    ? nodeTypes.length > 1
                      ? nodeTypes.filter((item) => item !== type)
                      : nodeTypes
                    : [...nodeTypes, type],
                })
              }
              testIdPrefix="checkbox-metamodel-node"
            />
            <TypeSelectionList
              title="Relationship types"
              description="How your types can be connected."
              items={setupRelationTypeCatalog}
              selected={relationTypes}
              onToggle={(type) =>
                onChange({
                  ...value,
                  relationTypes: relationTypes.includes(type) ? relationTypes.filter((item) => item !== type) : [...relationTypes, type],
                })
              }
              testIdPrefix="checkbox-metamodel-relation"
            />
          </div>
          <p className="text-xs leading-5 text-muted-foreground">
            This only decides what the Add elements tab offers. You can change it later, and nothing is removed: types and
            relationships already drawn stay as they are.
          </p>
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}

type TypeSelectionListProps<T extends { id: string; label: string; description: string }> = {
  title: string;
  description: string;
  items: readonly T[];
  selected: string[];
  onToggle: (id: T["id"]) => void;
  testIdPrefix: string;
};

function TypeSelectionList<T extends { id: string; label: string; description: string }>({
  title,
  description,
  items,
  selected,
  onToggle,
  testIdPrefix,
}: TypeSelectionListProps<T>) {
  return (
    <div className="space-y-2">
      <div>
        <Label>{title}</Label>
        <p className="text-xs text-muted-foreground">{description}</p>
      </div>
      <div className="space-y-1.5">
        {items.map((item) => (
          <label
            key={item.id}
            className="flex cursor-pointer items-start gap-2 rounded-lg border border-border/70 bg-background p-2.5 hover:border-violet-300"
          >
            <Checkbox
              checked={selected.includes(item.id)}
              onCheckedChange={() => onToggle(item.id)}
              aria-label={item.label}
              data-testid={`${testIdPrefix}-${item.id}`}
            />
            <span className="min-w-0">
              <span className="block text-sm font-medium">{item.label}</span>
              <span className="block text-[11px] leading-4 text-muted-foreground">{item.description}</span>
            </span>
          </label>
        ))}
      </div>
    </div>
  );
}
