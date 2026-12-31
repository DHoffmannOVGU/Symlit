import { useId, useState } from "react";
import { namesIn, type ValueList } from "@shared/value-lists";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useValueListEditor } from "./ValueLists";

/**
 * Makes a list where an attribute needs one (#537): what its entries are
 * called together, and which they are.
 */
export function NewListFields({ onMade }: { onMade: (list: ValueList) => void }) {
  const editor = useValueListEditor();
  const id = useId();
  const [name, setName] = useState("");
  const [entries, setEntries] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const complete = name.trim() !== "" && namesIn(entries).length > 0;
  const make = async () => {
    if (!editor || !complete || saving) return;
    setSaving(true);
    setProblem(null);
    try {
      onMade(await editor.create(name, entries));
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "The list was not saved.");
      setSaving(false);
    }
  };
  return (
    <div
      className="space-y-2 rounded-md border bg-muted/20 p-3"
      data-testid="new-list-fields"
      onKeyDown={(event) => {
        if (event.key !== "Enter" || !(event.target instanceof HTMLInputElement)) return;
        // Not the attribute's window, which Enter closes.
        event.preventDefault();
        void make();
      }}
    >
      <div className="space-y-1">
        <Label className="text-xs" htmlFor={`${id}-name`}>
          What are they?
        </Label>
        <Input id={`${id}-name`} value={name} autoFocus onChange={(event) => setName(event.target.value)} placeholder="e.g. Months" className="h-8 text-sm" data-testid="input-new-list-name" />
      </div>
      <div className="space-y-1">
        <Label className="text-xs" htmlFor={`${id}-entries`}>
          Which ones? With commas; you can add more later
        </Label>
        <Input id={`${id}-entries`} value={entries} onChange={(event) => setEntries(event.target.value)} placeholder="e.g. January, February, March" className="h-8 text-sm" data-testid="input-new-list-entries" />
      </div>
      {problem ? <p className="text-xs text-destructive">{problem}</p> : null}
      <Button type="button" size="sm" className="h-8" disabled={!complete || saving} onClick={() => void make()} data-testid="button-new-list-make">
        Use these
      </Button>
    </div>
  );
}
