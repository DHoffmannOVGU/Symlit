import { useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { useValueListEditor } from "@/components/lists/ValueLists";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import type { ValueList } from "@shared/value-lists";
import type { NodeAttribute } from "../../types";

/** What a calculated attribute gives for one entry of its list. */
export interface EntryResult {
  value?: string;
  error?: string;
  pending?: string;
}

/** Adds an entry to the list where its values are (#537), for every attribute that has a value for each. */
function AddEntry({ list, testId, onAdded }: { list: ValueList; testId: string; onAdded: (id: string) => void }) {
  const editor = useValueListEditor();
  const [text, setText] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  if (!editor?.own.some(({ id }) => id === list.id)) return null;
  const add = async () => {
    if (saving) return;
    if (!text?.trim()) return setText(null);
    setSaving(true);
    try {
      const [first] = await editor.addEntries(list.id, text);
      setText(null);
      setProblem(null);
      if (first) onAdded(first.id);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "It was not added.");
    } finally {
      setSaving(false);
    }
  };
  if (text === null) {
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-8 self-end border-dashed px-2 text-xs text-muted-foreground"
        title={`Add to ${list.name}, for everything that has a value for each`}
        onClick={() => setText("")}
        data-testid={`${testId}-add`}
      >
        <Plus className="mr-1 h-3 w-3" />
        Add another
      </Button>
    );
  }
  return (
    <div className="min-w-0 space-y-0.5">
      <span className="block truncate text-[11px] text-muted-foreground">Add to {list.name}</span>
      <Input
        value={text}
        autoFocus
        aria-label={`Add to ${list.name}`}
        placeholder="Name, Enter"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          event.stopPropagation();
          void add();
        }}
        onBlur={() => void add()}
        className="h-8 text-sm"
        data-testid={`${testId}-new`}
      />
      {problem ? <p className="text-xs text-destructive">{problem}</p> : null}
    </div>
  );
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
  const [added, setAdded] = useState<string | null>(null);
  // The field of the entry just added is where the next number goes.
  const grid = useRef<HTMLDivElement>(null);
  const place = list.entries.findIndex(({ id }) => id === added);
  useEffect(() => {
    if (place < 0) return;
    grid.current?.children[place]?.querySelector("input")?.focus();
    setAdded(null);
  }, [place]);
  if (list.entries.length === 0) return <p className="text-xs text-muted-foreground">{list.name} has no entries yet.</p>;
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-2" ref={grid} data-testid={testId}>
      {list.entries.map((entry, index) => {
        const result = results?.[entry.id];
        return (
          <label key={entry.id} className="block min-w-0 space-y-0.5">
            <span className="block truncate text-[11px] text-muted-foreground">{entry.name}</span>
            {calculated ? (
              <span
                className={result?.error ? "block truncate text-sm text-destructive" : "block truncate text-sm"}
                title={result?.error ?? result?.pending}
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
      <AddEntry list={list} testId={testId} onAdded={setAdded} />
    </div>
  );
}
