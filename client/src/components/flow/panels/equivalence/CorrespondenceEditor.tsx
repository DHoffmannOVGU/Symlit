import { ArrowLeftRight, Plus, Trash2, Wand2 } from "lucide-react";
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
import {
  matchAttributesByName,
  type AttributeCorrespondence,
  type CorrespondenceMatch,
} from "@shared/equivalence";

export type ConceptSide = {
  label: string;
  attributes: Array<{ id: string; name: string }>;
};

/** The attributes of an element that a correspondence can name. */
export function conceptSideOf(node: { data?: unknown } | undefined, fallbackLabel: string): ConceptSide {
  const data = (node?.data ?? {}) as { label?: unknown; attributes?: unknown };
  const attributes = Array.isArray(data.attributes)
    ? data.attributes.flatMap((attribute) => {
        const { id, name } = (attribute ?? {}) as { id?: unknown; name?: unknown };
        return typeof id === "string" && typeof name === "string" && name.trim() ? [{ id, name: name.trim() }] : [];
      })
    : [];
  return { label: typeof data.label === "string" && data.label.trim() ? data.label : fallbackLabel, attributes };
}

const MISSING = "__missing__";

/**
 * Edits which attributes of the two concepts of a Same as relationship
 * correspond, and whether each pair is the same or only similar.
 */
export function CorrespondenceEditor({
  source,
  target,
  value,
  onChange,
}: {
  source: ConceptSide;
  target: ConceptSide;
  value: AttributeCorrespondence[];
  onChange: (next: AttributeCorrespondence[]) => void;
}) {
  const usedSource = new Set(value.map((item) => item.sourceAttributeId));
  const usedTarget = new Set(value.map((item) => item.targetAttributeId));
  const freeSource = source.attributes.find((attribute) => !usedSource.has(attribute.id));
  const freeTarget = target.attributes.find((attribute) => !usedTarget.has(attribute.id));
  const byNameResult = matchAttributesByName(source.attributes, target.attributes, value);
  const canMatchByName = byNameResult.length > value.length;

  const update = (index: number, patch: Partial<AttributeCorrespondence>) =>
    onChange(value.map((item, at) => (at === index ? { ...item, ...patch } : item)));

  const attributeSelect = (
    side: ConceptSide,
    selected: string,
    onSelect: (id: string) => void,
    testId: string,
  ) => {
    const exists = side.attributes.some((attribute) => attribute.id === selected);
    return (
      <Select value={exists ? selected : MISSING} onValueChange={(id) => id !== MISSING && onSelect(id)}>
        <SelectTrigger className="h-8 text-xs" data-testid={testId}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {!exists && (
            <SelectItem value={MISSING} disabled>
              Attribute no longer exists
            </SelectItem>
          )}
          {side.attributes.map((attribute) => (
            <SelectItem key={attribute.id} value={attribute.id}>
              {attribute.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  };

  return (
    <div className="space-y-3" data-testid="correspondence-editor">
      <div>
        <Label>Corresponding attributes</Label>
        <p className="mt-1 text-xs text-muted-foreground">
          Which attributes of <span className="font-medium text-foreground">{source.label}</span> and{" "}
          <span className="font-medium text-foreground">{target.label}</span> hold the same information.
          "Similar" means close but not identical; say how in the note.
        </p>
      </div>

      {value.length === 0 ? (
        <p className="rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground">
          No attributes paired yet.
          {source.attributes.length === 0 || target.attributes.length === 0
            ? " One of the two concepts has no attributes."
            : ""}
        </p>
      ) : (
        <div className="space-y-2">
          <div className="grid grid-cols-[1fr_auto_1fr_auto] gap-2 px-0.5 text-[11px] font-medium text-muted-foreground">
            <span className="truncate">{source.label}</span>
            <span className="w-24" />
            <span className="truncate">{target.label}</span>
            <span className="w-8" />
          </div>
          {value.map((item, index) => (
            <div key={index} className="space-y-1 rounded-md border bg-muted/20 p-2" data-testid="correspondence-row">
              <div className="grid grid-cols-[1fr_auto_1fr_auto] items-center gap-2">
                {attributeSelect(source, item.sourceAttributeId, (id) => update(index, { sourceAttributeId: id }), "correspondence-source")}
                <Select value={item.match} onValueChange={(match) => update(index, { match: match as CorrespondenceMatch })}>
                  <SelectTrigger className="h-8 w-24 text-xs" data-testid="correspondence-match">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="same">same</SelectItem>
                    <SelectItem value="similar">similar</SelectItem>
                  </SelectContent>
                </Select>
                {attributeSelect(target, item.targetAttributeId, (id) => update(index, { targetAttributeId: id }), "correspondence-target")}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 text-muted-foreground hover:text-destructive"
                  title="Remove this pair"
                  onClick={() => onChange(value.filter((_, at) => at !== index))}
                  data-testid="correspondence-remove"
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
              <Input
                value={item.note ?? ""}
                onChange={(event) => update(index, { note: event.target.value || undefined })}
                placeholder={item.match === "similar" ? "How do they differ? e.g. unit, scope" : "Note (optional)"}
                className="h-7 text-xs"
                data-testid="correspondence-note"
              />
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!freeSource || !freeTarget}
          onClick={() =>
            freeSource &&
            freeTarget &&
            onChange([...value, { sourceAttributeId: freeSource.id, targetAttributeId: freeTarget.id, match: "same" }])
          }
          data-testid="correspondence-add"
        >
          <Plus className="mr-1 h-3.5 w-3.5" /> Add pair
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!canMatchByName}
          onClick={() => onChange(byNameResult)}
          title="Pair attributes that have the same name"
          data-testid="correspondence-match-names"
        >
          <Wand2 className="mr-1 h-3.5 w-3.5" /> Pair same names
        </Button>
      </div>
      <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
        <ArrowLeftRight className="h-3 w-3" /> Same as works both ways; both concepts list it in their panel.
      </p>
    </div>
  );
}
