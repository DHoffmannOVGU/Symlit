import { ChevronDown } from "lucide-react";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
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

/** Every kind and every relationship type: what a new metamodel offers unless it is narrowed. */
export const fullVocabularyDraft = (): MetamodelSetupDraft => ({
  purpose: "custom",
  description: "",
  nodeTypes: magicNodeTypeCatalog.map((item) => item.id),
  relationTypes: setupRelationTypeCatalog.map((item) => item.id),
});

const EVERYTHING = "everything";

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((item) => b.includes(item));

/** The preset the current choice equals, if any. */
function matchingPreset({ nodeTypes, relationTypes }: MetamodelSetupDraft): string | undefined {
  const full = fullVocabularyDraft();
  if (sameSet(nodeTypes, full.nodeTypes) && sameSet(relationTypes, full.relationTypes)) return EVERYTHING;
  return metamodelPurposeCatalog.find(
    (item) => sameSet(nodeTypes, item.nodeTypes) && sameSet(relationTypes, item.relationTypes),
  )?.id;
}

interface MetamodelSetupFieldsProps {
  value: MetamodelSetupDraft;
  onChange: (value: MetamodelSetupDraft) => void;
  /** Whether the kinds and relationship types are shown from the start. */
  customizeOpen?: boolean;
}

/**
 * The kinds and relationship types a metamodel offers. Optional: folded away
 * when a metamodel is created (it then offers everything), open in its
 * project's Edit dialog (#101). A preset ticks a typical choice for a purpose.
 */
export function MetamodelSetupFields({ value, onChange, customizeOpen = false }: MetamodelSetupFieldsProps) {
  const { description, nodeTypes, relationTypes } = value;
  const allOffered = nodeTypes.length === magicNodeTypeCatalog.length && relationTypes.length === setupRelationTypeCatalog.length;
  return (
    <Collapsible defaultOpen={customizeOpen}>
      <CollapsibleTrigger
        className="group flex items-center gap-1 text-left text-xs font-medium text-muted-foreground hover:text-foreground"
        data-testid="button-adjust-vocabulary"
      >
        <ChevronDown className="h-3.5 w-3.5 shrink-0 transition-transform group-data-[state=open]:rotate-180" />
        <span>
          Kinds of types and relationships it offers:{" "}
          <span className="font-normal">
            {allOffered
              ? "all"
              : `${nodeTypes.length} of ${magicNodeTypeCatalog.length} kinds, ${relationTypes.length} of ${setupRelationTypeCatalog.length} kinds of relationship`}
          </span>
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-4 pt-3">
        <div className="space-y-2">
          <Label>Preset</Label>
          <Select
            value={matchingPreset(value) ?? ""}
            onValueChange={(next) =>
              onChange(
                next === EVERYTHING
                  ? { ...fullVocabularyDraft(), description }
                  : draftForPurpose(next as MetamodelPurpose, description),
              )
            }
          >
            <SelectTrigger data-testid="select-metamodel-preset">
              <SelectValue placeholder="Your own selection" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={EVERYTHING}>Everything</SelectItem>
              {metamodelPurposeCatalog.map((item) => (
                <SelectItem key={item.id} value={item.id} data-testid={`option-metamodel-preset-${item.id}`}>
                  {item.id === "custom" ? "Objects only" : item.label.replace(/^A /, "").replace(/^./, (c) => c.toUpperCase())}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-5 sm:grid-cols-2">
          <TypeSelectionList
            title="Kinds of type"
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
            title="Kinds of relationship"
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
          This only decides what the Add elements tab offers. You can change it later under Edit on the project, and
          nothing is removed: types and relationships already drawn stay as they are.
        </p>
      </CollapsibleContent>
    </Collapsible>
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
