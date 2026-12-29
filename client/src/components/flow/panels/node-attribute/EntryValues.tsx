import { NumberInput } from "@/components/ui/number-input";
import type { ValueList } from "@shared/value-lists";
import type { NodeAttribute } from "../../types";

/** What a calculated attribute gives for one entry of its list. */
export interface EntryResult {
  value?: string;
  error?: string;
  pending?: string;
  /** A function got a value out of its range (#261). */
  cannotCalculate?: string;
}

/**
 * The values of an attribute that has one for each entry of a list (#473): a
 * field for each, or, when it is calculated, what the formula gives for each.
 */
export function EntryValues({
  attr,
  list,
  calculated,
  results,
  label,
  testId,
  onChange,
}: {
  attr: NodeAttribute;
  list: ValueList;
  calculated: boolean;
  /** By the entry's id; undefined while nothing is calculated (on a type). */
  results?: Record<string, EntryResult>;
  /** "Value" or "Default value", for the fields' names. */
  label: string;
  testId: string;
  onChange: (values: Record<string, string>) => void;
}) {
  if (list.entries.length === 0) return <p className="text-xs text-muted-foreground">{list.name} has no entries yet.</p>;
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-2" data-testid={testId}>
      {list.entries.map((entry, index) => {
        const result = results?.[entry.id];
        return (
          <label key={entry.id} className="block min-w-0 space-y-0.5">
            <span className="block truncate text-[11px] text-muted-foreground">{entry.name}</span>
            {calculated ? (
              <span
                className={result?.error ? "block truncate text-sm text-destructive" : "block truncate text-sm"}
                title={result?.error ?? result?.cannotCalculate ?? result?.pending}
                data-testid={`${testId}-${entry.name}`}
              >
                {result?.error ? "Invalid" : result?.value || "–"}
              </span>
            ) : (
              <NumberInput
                value={attr.values?.[entry.id] ?? ""}
                onValueChange={(value) => onChange({ ...attr.values, [entry.id]: value })}
                // A row or column of a spreadsheet fills the entries from this one on.
                onPasteCells={(values) => {
                  const entries = list.entries.slice(index, index + values.length);
                  if (entries.length < values.length) return false;
                  onChange({ ...attr.values, ...Object.fromEntries(entries.map(({ id }, at) => [id, values[at]])) });
                  return true;
                }}
                aria-label={`${attr.name} for ${entry.name}, ${label.toLowerCase()}`}
                className="h-8 text-sm"
                data-testid={`${testId}-${entry.name}`}
              />
            )}
          </label>
        );
      })}
    </div>
  );
}
