import { useRef, useState, type KeyboardEvent } from "react";
import { UnsavedQuestion } from "@/components/editing/UnsavedQuestion";

interface UnappliedChangesOptions {
  /** Everything that can be edited in the panel. Calculated values do not belong in it: they arrive by themselves. */
  edited: unknown;
  /** The panel's name in the question: "element", "type", "relationship". */
  noun: string;
  canApply: boolean;
  onApply: () => void;
  onClose: () => void;
}

/**
 * Asks before a panel closes with changes that were not applied (#492). Escape, the X and a click
 * beside the panel close it by accident too, and what was typed is in no undo step yet. Cancel does
 * not ask: it says what it does.
 *
 * What the panel held is taken down at the first thing done in it, before that takes effect, so that
 * what the panel fills in by itself while it opens does not count as a change.
 */
export function useUnappliedChanges({ edited, noun, canApply, onApply, onClose }: UnappliedChangesOptions) {
  const [asking, setAsking] = useState(false);
  const before = useRef<string | null>(null);
  const takeDown = () => {
    before.current ??= JSON.stringify(edited);
  };

  /** Closes the panel, or asks first. */
  const requestClose = () => {
    if (before.current === null || before.current === JSON.stringify(edited)) onClose();
    else setAsking(true);
  };

  return {
    requestClose,
    /** For the panel's content: whatever is done in it, also in its lists and dialogs, comes through here first. */
    watch: {
      onPointerDownCapture: takeDown,
      onClickCapture: takeDown,
      onKeyDownCapture: takeDown,
      onInputCapture: takeDown,
      onPasteCapture: takeDown,
    },
    /** For the name field: Enter applies, as it finishes an attribute. */
    applyOnEnter: (event: KeyboardEvent) => {
      if (event.key !== "Enter" || event.nativeEvent.isComposing || !canApply) return;
      event.preventDefault();
      onApply();
    },
    question: (
      <UnsavedQuestion
        open={asking}
        onOpenChange={setAsking}
        what={`this ${noun}`}
        action="Apply"
        canKeep={canApply}
        onKeep={onApply}
        onDiscard={onClose}
      />
    ),
  };
}
