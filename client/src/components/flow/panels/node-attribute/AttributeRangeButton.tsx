import { useState } from "react";
import { MoveHorizontal } from "lucide-react";
import { cleanRange, convertedRange, rangeForUnit, rangeText, type AttributeRange } from "@shared/attribute-range";
import { Button } from "@/components/ui/button";
import { NumberInput } from "@/components/ui/number-input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { readNumber } from "@/lib/number-text";
import { cn } from "@/lib/utils";

interface AttributeRangeButtonProps {
  attributeName: string;
  range: unknown;
  unit?: string;
  index: number;
  onChange: (range: AttributeRange | undefined) => void;
}

/** A converted bound as a person would write it: 16.6653, not 16.6652865. */
const rounded = (bound: string | undefined) => (bound === undefined ? "" : String(Number(Number(bound).toPrecision(6))));

/**
 * A small button beside a Number or calculated attribute that opens its range: the lowest
 * and highest value it may take. Filled in when the attribute has one.
 * Applied when the popover closes. The bounds are in the unit they were given
 * in, also after the attribute's unit was changed (#621); a button there turns
 * them into the attribute's.
 */
export function AttributeRangeButton({ attributeName, range, unit, index, onChange }: AttributeRangeButtonProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<{ min: string; max: string; unit?: string }>({ min: "", max: "" });
  const shown = rangeText(range, unit);
  const unread = (field: "min" | "max") => readNumber(draft[field]).problem !== undefined;
  // A bound that is not a number, which its field says, stays what it was.
  const apply = () => {
    const current = cleanRange(range);
    const next = cleanRange({ ...draft, min: unread("min") ? current?.min : draft.min, max: unread("max") ? current?.max : draft.max });
    onChange(rangeForUnit(next, unit));
  };
  const own = unit?.trim() ?? "";
  const otherUnit = draft.unit && draft.unit !== own ? draft.unit : undefined;
  const converted = otherUnit && own && !unread("min") && !unread("max") ? convertedRange(cleanRange(draft) ?? {}, otherUnit, own) : null;
  const useOwnUnit = () =>
    setDraft((previous) =>
      converted
        ? { min: rounded(converted.min), max: rounded(converted.max) }
        : { min: previous.min, max: previous.max },
    );

  const bound = (field: "min" | "max", label: string) => (
    <label className="flex items-center gap-2 text-xs">
      <span className="w-16 shrink-0 text-muted-foreground">{label}</span>
      <NumberInput
        value={draft[field]}
        onValueChange={(value) => setDraft((previous) => ({ ...previous, [field]: value }))}
        className="h-7 text-xs"
        aria-label={`${label} of ${attributeName || "attribute"}`}
        data-testid={`input-range-${field}`}
      />
      <span className="w-10 shrink-0 text-muted-foreground">{draft.unit ?? own}</span>
    </label>
  );

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) {
          const current = cleanRange(range);
          setDraft({ min: current?.min ?? "", max: current?.max ?? "", unit: current?.unit });
        } else apply();
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={cn("h-7 w-7", shown && "text-primary")}
          aria-label={`Range of ${attributeName || "attribute"}`}
          title={shown ? `Range: ${shown}` : "Range: the lowest and highest value it may take"}
          data-testid={`button-attr-range-${index}`}
        >
          <MoveHorizontal className="h-3.5 w-3.5" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 space-y-2 p-3" data-testid={`attribute-range-${index}`}>
        <p className="text-xs font-medium">Range of {attributeName ? `"${attributeName}"` : "this attribute"}</p>
        <p className="text-[11px] text-muted-foreground">
          The lowest and highest value it may take. Formulas and rules keep using the value itself; Validate says when it
          lies outside. Leave a bound empty for none.
        </p>
        {bound("min", "Lowest")}
        {bound("max", "Highest")}
        {otherUnit && own ? (
          <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
            <span>The bounds are in {otherUnit}, the value in {own}.</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-6 shrink-0 px-2 text-[11px]"
              disabled={unread("min") || unread("max")}
              onClick={useOwnUnit}
              data-testid="button-range-own-unit"
            >
              {converted ? `Convert to ${own}` : `They are in ${own}`}
            </Button>
          </div>
        ) : null}
        <div className="flex justify-end pt-1">
          <Button
            type="button"
            size="sm"
            className="h-7 text-xs"
            disabled={unread("min") || unread("max")}
            onClick={() => {
              apply();
              setOpen(false);
            }}
            data-testid="button-range-done"
          >
            Done
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
