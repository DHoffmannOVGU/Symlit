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
import { NumberInput } from "@/components/ui/number-input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import type { Feature, FeatureLink, FeatureModel } from "@shared/variability";
import { NEW_FOR_SLOT, type usePatternInsertFlow } from "./usePatternInsertFlow";

const selectClass =
  "h-9 w-full rounded-md border border-input bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring";

/**
 * Asks what inserting a pattern needs: which pattern ("Complete with
 * pattern"), the name for `{name}`, a value for each other blank such as
 * `{level}`, and for each slot an element of this
 * diagram to take its place, or a new copy.
 */
export function PatternInsertDialog({ dialog }: { dialog: ReturnType<typeof usePatternInsertFlow>["dialog"] }) {
  const {
    request,
    pattern,
    name,
    setName,
    values,
    setValue,
    blankProblems,
    choosePattern,
    setBinding,
    candidatesFor,
    elementLabel,
    confirm,
    close,
    configuration,
    toggleOption,
    problems,
  } = dialog;
  /** The parts that carry the copy's name, as they will be called. */
  const named = (pattern?.elementLabels ?? [])
    .filter((label) => label.includes(PATTERN_NAME_PLACEHOLDER))
    .map((label) => label.split(PATTERN_NAME_PLACEHOLDER).join(name.trim() || "…"));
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
              {pattern && pattern.slots.length === 0
                ? "Say what this copy gets."
                : pattern
                ? "Elements already in this diagram can take a slot's place; the pattern's relationships then end at them."
                : request?.noneFits
                  ? "No pattern has a slot this element fits, so a copy goes in beside it."
                  : "Patterns with a slot this element fits. It takes that slot's place."}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-4">
            {request && (choosing || request.choices.length > 0) && (
              <div className="space-y-2">
                <Label htmlFor="pattern-insert-choice">Pattern</Label>
                {request.choices.length === 0 ? (
                  <p className="text-sm text-muted-foreground" data-testid="pattern-insert-no-choices">
                    There are no patterns yet. Select the elements that belong together, by holding Shift and dragging a box around
                    them, and choose Save pattern.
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
                {request.noneFits && request.choices.length > 0 ? (
                  <p className="text-xs text-muted-foreground" data-testid="pattern-insert-none-fits">
                    To let an element take a place in a pattern, open the pattern and tick Slot on the element it stands for.
                  </p>
                ) : null}
              </div>
            )}

            {pattern?.asksForName && (
              <div className="space-y-2">
                <Label htmlFor="pattern-copy-name">What is this copy called?</Label>
                <Input
                  id="pattern-copy-name"
                  autoFocus
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="e.g. North"
                  data-testid="input-pattern-copy-name"
                />
                <p className="text-xs text-muted-foreground" data-testid="text-pattern-copy-preview">
                  {named.length > 0
                    ? `Its parts: ${named.slice(0, 3).join(", ")}${named.length > 3 ? " …" : ""}`
                    : `Its name goes where the pattern has ${PATTERN_NAME_PLACEHOLDER}.`}
                </p>
              </div>
            )}

            {pattern && pattern.blanks.length > 0 && (
              <div className="space-y-3" data-testid="pattern-blanks">
                {pattern.blanks.map((blank, index) => {
                  const field = {
                    id: `pattern-blank-${index}`,
                    value: values[blank.name] ?? "",
                    autoFocus: index === 0 && !pattern.asksForName,
                    "data-testid": `input-pattern-blank-${blank.name}`,
                  };
                  return (
                    <div key={blank.name} className="space-y-1">
                      <Label htmlFor={field.id}>
                        {blank.name}
                        {blank.kind === "count" && <span className="font-normal text-muted-foreground"> (how many)</span>}
                        {blank.unit && <span className="font-normal text-muted-foreground"> ({blank.unit})</span>}
                      </Label>
                      {blank.kind === "number" ? (
                        <NumberInput {...field} onValueChange={(value) => setValue(blank.name, value)} />
                      ) : (
                        <Input
                          {...field}
                          inputMode={blank.kind === "count" ? "numeric" : undefined}
                          onChange={(event) => setValue(blank.name, event.target.value)}
                        />
                      )}
                      {blank.kind === "count" && blankProblems[blank.name] && (
                        <p className="text-xs text-destructive" role="alert">
                          {blankProblems[blank.name]}
                        </p>
                      )}
                    </div>
                  );
                })}
                <p className="text-xs text-muted-foreground">What you leave empty stays as the pattern has it.</p>
              </div>
            )}

            {pattern?.featureModel && (
              <PatternOptions
                model={pattern.featureModel}
                chosen={configuration}
                problems={problems}
                onToggle={toggleOption}
              />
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
            <Button type="submit" disabled={!pattern || problems.length > 0 || Object.keys(blankProblems).length > 0} data-testid="button-insert-named-pattern">
              Insert
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const linkHint: Record<FeatureLink, string> = {
  mandatory: "always",
  optional: "optional",
  alternative: "one of",
  or: "at least one of",
};

/** The pattern's options as a tree; mandatory ones are fixed, alternatives exclude each other. */
function PatternOptions({
  model,
  chosen,
  problems,
  onToggle,
}: {
  model: FeatureModel;
  chosen: string[];
  problems: string[];
  onToggle: (name: string, on: boolean) => void;
}) {
  const isChosen = (name: string) => chosen.some((entry) => entry.toLowerCase() === name.toLowerCase());
  const rows: { feature: Feature; depth: number }[] = [];
  const visit = (parent: string | null, depth: number) => {
    model.features
      .filter((feature) => (feature.parent ?? "").toLowerCase() === (parent ?? "").toLowerCase())
      .forEach((feature) => {
        rows.push({ feature, depth });
        if (depth < 20) visit(feature.name, depth + 1);
      });
  };
  visit(null, 0);
  return (
    <div className="space-y-2" data-testid="pattern-options">
      <Label>Options</Label>
      <ul className="space-y-1">
        {rows.map(({ feature, depth }) => (
          <li key={feature.name} style={{ paddingLeft: depth * 16 }}>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={isChosen(feature.name)}
                disabled={feature.link === "mandatory"}
                onCheckedChange={(value) => onToggle(feature.name, value === true)}
                data-testid={`checkbox-option-${feature.name}`}
              />
              <span>{feature.name}</span>
              <span className="text-xs text-muted-foreground">{linkHint[feature.link]}</span>
            </label>
          </li>
        ))}
      </ul>
      {model.constraints.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {model.constraints.map((constraint) => `${constraint.from} ${constraint.kind} ${constraint.to}`).join("; ")}
        </p>
      )}
      {problems.length > 0 && (
        <ul className="space-y-0.5 text-xs text-destructive" data-testid="pattern-option-problems">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
