import { useLayoutEffect, useRef, useState } from "react";
import { Plus, Tags, X } from "lucide-react";
import { cleanMetadata, metadataText, SUGGESTED_METADATA_KEYS, type AttributeMetadataEntry } from "@shared/attribute-metadata";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

interface AttributeMetadataButtonProps {
  attributeName: string;
  metadata: unknown;
  index: number;
  onChange: (metadata: AttributeMetadataEntry[]) => void;
}

/** The common fields first (empty), then the attribute's own entries. */
function draftOf(metadata: unknown): AttributeMetadataEntry[] {
  const entries = cleanMetadata(metadata);
  const isSuggested = (key: string) => SUGGESTED_METADATA_KEYS.some((suggested) => suggested.toLowerCase() === key.toLowerCase());
  const suggested = SUGGESTED_METADATA_KEYS.map(
    (key) => entries.find((entry) => entry.key.toLowerCase() === key.toLowerCase()) ?? { key, value: "" },
  );
  return [...suggested, ...entries.filter((entry) => !isSuggested(entry.key))];
}

/** A field that grows with its text, so that a source of some sentences can be read (#692). One line of text, however long. */
function GrowingField({ value, onChange, placeholder, label, testId }: { value: string; onChange: (text: string) => void; placeholder: string; label: string; testId: string }) {
  const field = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const element = field.current;
    if (!element) return;
    element.style.height = "auto";
    // Its height counts the border, which scrollHeight leaves out.
    element.style.height = `${element.scrollHeight + element.offsetHeight - element.clientHeight}px`;
  }, [value]);
  return (
    <Textarea
      ref={field}
      rows={1}
      value={value}
      onChange={(event) => onChange(event.target.value.replace(/\s*[\r\n]+\s*/g, " "))}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.preventDefault();
      }}
      placeholder={placeholder}
      className="max-h-60 min-h-7 resize-none px-2 py-1 text-xs md:text-xs"
      aria-label={label}
      data-testid={testId}
    />
  );
}

/**
 * A small button beside an attribute that opens its metadata (#54): where
 * the value comes from, who entered it, its domain, and fields of one's own.
 * Filled in when the attribute has any. Applied when the popover closes.
 */
export function AttributeMetadataButton({ attributeName, metadata, index, onChange }: AttributeMetadataButtonProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<AttributeMetadataEntry[]>([]);
  const summary = metadataText(metadata);
  const count = cleanMetadata(metadata).length;

  const change = (position: number, field: keyof AttributeMetadataEntry, text: string) =>
    setDraft((previous) => previous.map((entry, at) => (at === position ? { ...entry, [field]: text } : entry)));

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setDraft(draftOf(metadata));
        else onChange(cleanMetadata(draft));
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={cn("h-7 w-7", count > 0 && "text-primary")}
          aria-label={`Metadata of ${attributeName || "attribute"}`}
          title={summary || "Metadata: source, author, domain, or fields of your own"}
          data-testid={`button-attr-metadata-${index}`}
        >
          <Tags className="h-3.5 w-3.5" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-96 space-y-2 p-3" data-testid={`attribute-metadata-${index}`}>
        <p className="text-xs font-medium">Metadata of {attributeName ? `"${attributeName}"` : "this attribute"}</p>
        <p className="text-[11px] text-muted-foreground">
          Where the value comes from and who entered it. Empty fields are not kept.
        </p>
        {draft.map((entry, position) => {
          const suggested = position < SUGGESTED_METADATA_KEYS.length;
          return (
            <div key={position} className="flex items-start gap-1.5">
              {suggested ? (
                <span className="w-20 shrink-0 pt-1.5 text-xs text-muted-foreground">{entry.key}</span>
              ) : (
                <Input
                  value={entry.key}
                  onChange={(event) => change(position, "key", event.target.value)}
                  placeholder="Field"
                  className="h-7 w-20 shrink-0 text-xs"
                  aria-label="Field name"
                  data-testid={`input-metadata-key-${position}`}
                />
              )}
              <GrowingField
                value={entry.value}
                onChange={(text) => change(position, "value", text)}
                placeholder={entry.key === "Source" ? "A document, link or person" : ""}
                label={entry.key || "Value"}
                testId={`input-metadata-value-${position}`}
              />
              {!suggested ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 shrink-0"
                  onClick={() => setDraft((previous) => previous.filter((_, at) => at !== position))}
                  aria-label="Remove field"
                >
                  <X className="h-3.5 w-3.5" />
                </Button>
              ) : null}
            </div>
          );
        })}
        <div className="flex justify-between pt-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 text-xs"
            onClick={() => setDraft((previous) => [...previous, { key: "", value: "" }])}
            data-testid="button-add-metadata-field"
          >
            <Plus className="mr-1 h-3 w-3" />
            Add field
          </Button>
          <Button
            type="button"
            size="sm"
            className="h-7 text-xs"
            onClick={() => {
              onChange(cleanMetadata(draft));
              setOpen(false);
            }}
            data-testid="button-metadata-done"
          >
            Done
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
