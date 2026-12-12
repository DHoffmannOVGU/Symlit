import { useMemo, useState } from "react";
import { AlertTriangle, Plus, Trash2, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  RELATION_PAIR_ISSUE_TEXT,
  describeConceptRelationship,
  relationPairIssues,
  suggestRelationPairs,
  type ConceptRelationship,
  type CorrespondenceMatch,
  type RelationCorrespondence,
} from "@shared/equivalence";
import { useConceptRelations } from "./useConceptRelations";

const MISSING = "__missing__";

/**
 * Edits which relationships of the two concepts of a Same as relationship
 * correspond. Each concept's relationships are listed outgoing first, then
 * incoming; a pair that does not line up (other ends not the same concept,
 * opposite direction, another type) says so.
 */
export function RelationCorrespondenceEditor({
  edgeId,
  sourceId,
  targetId,
  sourceLabel,
  targetLabel,
  value,
  onChange,
}: {
  /** The Same as relationship being edited. */
  edgeId: string;
  sourceId: string;
  targetId: string;
  sourceLabel: string;
  targetLabel: string;
  value: RelationCorrespondence[];
  onChange: (next: RelationCorrespondence[]) => void;
}) {
  // The two concepts are the same also while this relationship is not yet a saved Same as.
  const thisPair = useMemo(() => [[sourceId, targetId] as const], [sourceId, targetId]);
  const source = useConceptRelations(sourceId, thisPair, edgeId);
  const target = useConceptRelations(targetId, thisPair, edgeId);
  const [suggestionNote, setSuggestionNote] = useState<string | null>(null);

  const usedSource = new Set(value.map((item) => item.sourceRelationId));
  const usedTarget = new Set(value.map((item) => item.targetRelationId));
  const freeSource = source.relationships.find((relationship) => !usedSource.has(relationship.id));
  const freeTarget = target.relationships.find((relationship) => !usedTarget.has(relationship.id));
  const suggestion = suggestRelationPairs(source.relationships, target.relationships, source.sameConcept, value);
  const canSuggest = suggestion.pairs.length > value.length;

  const update = (index: number, patch: Partial<RelationCorrespondence>) =>
    onChange(value.map((item, at) => (at === index ? { ...item, ...patch } : item)));

  const relationSelect = (
    relationships: ConceptRelationship[],
    selected: string,
    onSelect: (id: string) => void,
    testId: string,
  ) => {
    const exists = relationships.some((relationship) => relationship.id === selected);
    const group = (direction: "outgoing" | "incoming", title: string) => {
      const items = relationships.filter((relationship) => relationship.direction === direction);
      if (items.length === 0) return null;
      return (
        <SelectGroup>
          <SelectLabel className="text-[11px]">{title}</SelectLabel>
          {items.map((relationship) => (
            <SelectItem key={relationship.id} value={relationship.id}>
              {describeConceptRelationship(relationship)}
            </SelectItem>
          ))}
        </SelectGroup>
      );
    };
    return (
      <Select value={exists ? selected : MISSING} onValueChange={(id) => id !== MISSING && onSelect(id)}>
        <SelectTrigger className="h-8 text-xs" data-testid={testId}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {!exists && (
            <SelectItem value={MISSING} disabled>
              Relationship no longer exists
            </SelectItem>
          )}
          {group("outgoing", "Outgoing")}
          {group("incoming", "Incoming")}
        </SelectContent>
      </Select>
    );
  };

  const noRelationships = source.relationships.length === 0 || target.relationships.length === 0;

  return (
    <div className="space-y-3" data-testid="relation-correspondence-editor">
      <div>
        <Label>Corresponding relationships</Label>
        <p className="mt-1 text-xs text-muted-foreground">
          Which relationships of <span className="font-medium text-foreground">{sourceLabel}</span> and{" "}
          <span className="font-medium text-foreground">{targetLabel}</span> mean the same, also those they inherit.
          They line up fully when they run the same way and their other ends are the same concept too.
        </p>
      </div>

      {value.length === 0 ? (
        <p className="rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground">
          No relationships paired yet.
          {noRelationships && !source.isLoading && !target.isLoading ? " One of the two concepts has no relationships." : ""}
        </p>
      ) : (
        <div className="space-y-2">
          <div className="grid grid-cols-[1fr_auto_1fr_auto] gap-2 px-0.5 text-[11px] font-medium text-muted-foreground">
            <span className="truncate">{sourceLabel}</span>
            <span className="w-24" />
            <span className="truncate">{targetLabel}</span>
            <span className="w-8" />
          </div>
          {value.map((item, index) => {
            const sourceRelation = source.relationships.find((relationship) => relationship.id === item.sourceRelationId);
            const targetRelation = target.relationships.find((relationship) => relationship.id === item.targetRelationId);
            const issues =
              sourceRelation && targetRelation ? relationPairIssues(sourceRelation, targetRelation, source.sameConcept) : [];
            return (
              <div key={index} className="space-y-1 rounded-md border bg-muted/20 p-2" data-testid="relation-correspondence-row">
                <div className="grid grid-cols-[1fr_auto_1fr_auto] items-center gap-2">
                  {relationSelect(source.relationships, item.sourceRelationId, (id) => update(index, { sourceRelationId: id }), "relation-correspondence-source")}
                  <Select value={item.match} onValueChange={(match) => update(index, { match: match as CorrespondenceMatch })}>
                    <SelectTrigger className="h-8 w-24 text-xs" data-testid="relation-correspondence-match">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="same">same</SelectItem>
                      <SelectItem value="similar">similar</SelectItem>
                    </SelectContent>
                  </Select>
                  {relationSelect(target.relationships, item.targetRelationId, (id) => update(index, { targetRelationId: id }), "relation-correspondence-target")}
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 text-muted-foreground hover:text-destructive"
                    title="Remove this pair"
                    onClick={() => onChange(value.filter((_, at) => at !== index))}
                    data-testid="relation-correspondence-remove"
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
                {issues.length > 0 && (
                  <p className="flex items-start gap-1 text-[11px] text-amber-700 dark:text-amber-400" data-testid="relation-correspondence-issues">
                    <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                    <span>
                      Does not line up fully: {issues.map((issue) => RELATION_PAIR_ISSUE_TEXT[issue]).join(", ")}.
                      {issues.includes("ends-differ") && sourceRelation && targetRelation
                        ? ` Draw a Same as between ${sourceRelation.otherLabel} and ${targetRelation.otherLabel} if they are.`
                        : ""}
                    </span>
                  </p>
                )}
                <Input
                  value={item.note ?? ""}
                  onChange={(event) => update(index, { note: event.target.value || undefined })}
                  placeholder={item.match === "similar" ? "How do they differ?" : "Note (optional)"}
                  className="h-7 text-xs"
                  data-testid="relation-correspondence-note"
                />
              </div>
            );
          })}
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
            onChange([...value, { sourceRelationId: freeSource.id, targetRelationId: freeTarget.id, match: "same" }])
          }
          data-testid="relation-correspondence-add"
        >
          <Plus className="mr-1 h-3.5 w-3.5" /> Add pair
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!canSuggest}
          onClick={() => {
            onChange(suggestion.pairs);
            setSuggestionNote(
              suggestion.ambiguous > 0
                ? `${suggestion.ambiguous} ${suggestion.ambiguous === 1 ? "relationship has" : "relationships have"} several possible partners; pair ${suggestion.ambiguous === 1 ? "it" : "them"} by hand.`
                : null,
            );
          }}
          title="Pair outgoing relationships, then incoming ones, whose other ends are the same concept; then inverses and equal names"
          data-testid="relation-correspondence-suggest"
        >
          <Wand2 className="mr-1 h-3.5 w-3.5" /> Suggest pairs
        </Button>
      </div>
      {suggestionNote && (
        <p className="text-[11px] text-muted-foreground" data-testid="relation-correspondence-ambiguous">{suggestionNote}</p>
      )}
    </div>
  );
}
