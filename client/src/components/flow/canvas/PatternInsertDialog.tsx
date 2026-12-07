import { PATTERN_NAME_PLACEHOLDER } from "@shared/routes";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NEW_FOR_SLOT, type usePatternInsertFlow } from "./usePatternInsertFlow";

const selectClass =
  "h-9 w-full rounded-md border border-input bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring";

/**
 * Asks what inserting a pattern needs: which pattern ("Complete with
 * pattern"), the name for `{name}`, and for each slot an element of this
 * diagram to take its place, or a new copy.
 */
export function PatternInsertDialog({ dialog }: { dialog: ReturnType<typeof usePatternInsertFlow>["dialog"] }) {
  const { request, pattern, name, setName, choosePattern, setBinding, candidatesFor, elementLabel, confirm, close } = dialog;
  const choosing = !!request && request.patternId === null;
  return (
    <Dialog open={!!request} onOpenChange={(open) => !open && close()}>
      <DialogContent className="sm:max-w-[480px]" data-testid="pattern-insert-dialog">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void confirm();
          }}
        >
          <DialogHeader>
            <DialogTitle>{pattern ? `Insert "${pattern.name}"` : "Complete with pattern"}</DialogTitle>
            <DialogDescription>
              {pattern
                ? "Elements already in this diagram can take a slot's place; the pattern's relationships then end at them."
                : "Patterns with a slot this element fits. It takes that slot's place."}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-4">
            {request && (choosing || request.choices.length > 0) && (
              <div className="space-y-2">
                <Label htmlFor="pattern-insert-choice">Pattern</Label>
                {request.choices.length === 0 ? (
                  <p className="text-sm text-muted-foreground" data-testid="pattern-insert-no-choices">
                    No pattern has a slot this element fits. Mark an element of a pattern as a slot first.
                  </p>
                ) : (
                  <select
                    id="pattern-insert-choice"
                    className={selectClass}
                    value={request.patternId ?? ""}
                    onChange={(event) => event.target.value && choosePattern(Number(event.target.value))}
                    data-testid="select-pattern-to-complete"
                  >
                    <option value="" disabled>
                      Choose a pattern
                    </option>
                    {request.choices.map((choice) => (
                      <option key={choice.id} value={choice.id}>
                        {choice.ownedByProject ? choice.name : `${choice.name} (${choice.projectName})`}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}

            {pattern?.asksForName && (
              <div className="space-y-2">
                <Label htmlFor="pattern-copy-name">Name</Label>
                <Input
                  id="pattern-copy-name"
                  autoFocus
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="e.g. Housing"
                  data-testid="input-pattern-copy-name"
                />
                <p className="text-xs text-muted-foreground">Fills {PATTERN_NAME_PLACEHOLDER} in the inserted names.</p>
              </div>
            )}

            {pattern && pattern.slots.length > 0 && (
              <div className="space-y-3">
                {pattern.slots.map((slot) => {
                  const candidates = candidatesFor(slot);
                  const value = request?.bindings[slot.elementId] ?? NEW_FOR_SLOT;
                  return (
                    <div key={slot.elementId} className="space-y-1">
                      <Label htmlFor={`slot-${slot.elementId}`}>
                        {slot.label}
                        {slot.typeLabel && <span className="ml-1 font-normal text-muted-foreground">({slot.typeLabel})</span>}
                      </Label>
                      <select
                        id={`slot-${slot.elementId}`}
                        className={selectClass}
                        value={value}
                        onChange={(event) => setBinding(slot.elementId, event.target.value)}
                        data-testid={`select-slot-${slot.label}`}
                      >
                        <option value={NEW_FOR_SLOT}>Create new</option>
                        {candidates.map((node) => (
                          <option key={node.id} value={node.id}>
                            {elementLabel(node)}
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={!pattern} data-testid="button-insert-named-pattern">
              Insert
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
