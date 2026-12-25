import { useMemo, useState } from "react";
import type { z } from "zod";
import { useToast } from "@/hooks/use-toast";
import { useWarnBeforeUnload } from "./useWarnBeforeUnload";

export interface DefinitionDraft<T> {
  value: T;
  /** The project the definition is stored in: the open one, or one of its metamodels. */
  definedBy: number;
  isNew: boolean;
  /** The value editing began with, as text, to tell whether anything was changed. */
  before: string;
}

interface DefinitionDraftOptions<T> {
  /** "sheet", "balance space". */
  noun: string;
  schema: z.ZodType<T>;
  /** Stores a definition that is complete; throws when it was not stored. */
  store: (value: T, draft: DefinitionDraft<T>) => Promise<void>;
}

/** A definition of a project (a sheet, a balance space) while it is edited: what is typed, whether it is complete, and saving it. */
export function useDefinitionDraft<T>({ noun, schema, store }: DefinitionDraftOptions<T>) {
  const { toast } = useToast();
  const [draft, setDraft] = useState<DefinitionDraft<T> | null>(null);
  const [saving, setSaving] = useState(false);
  const parsed = useMemo(() => (draft ? schema.safeParse(draft.value) : null), [draft, schema]);
  const changed = draft !== null && JSON.stringify(draft.value) !== draft.before;
  useWarnBeforeUnload(changed);

  return {
    noun,
    draft,
    /** The draft when it is complete, else null. */
    complete: parsed?.success ? parsed.data : null,
    /** What is still missing or wrong. */
    problem: parsed && !parsed.success ? parsed.error.issues[0].message : null,
    changed,
    saving,
    start: (value: T, definedBy: number, isNew: boolean) => setDraft({ value, definedBy, isNew, before: JSON.stringify(value) }),
    change: (value: T) => setDraft((current) => (current ? { ...current, value } : current)),
    cancel: () => setDraft(null),
    /** Whether it was saved; if not, the draft stays and a message says why. */
    save: async (): Promise<boolean> => {
      if (!draft || !parsed?.success) return false;
      setSaving(true);
      try {
        await store(parsed.data, draft);
        setDraft(null);
        return true;
      } catch (error) {
        toast({ variant: "destructive", title: `The ${noun} was not saved`, description: error instanceof Error ? error.message : undefined });
        return false;
      } finally {
        setSaving(false);
      }
    },
  };
}

export type DefinitionEditing<T> = ReturnType<typeof useDefinitionDraft<T>>;
