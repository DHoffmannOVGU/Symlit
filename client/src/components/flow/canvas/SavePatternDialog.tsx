import { PATTERN_NAME_PLACEHOLDER } from "@shared/routes";
import type { DiagramEdge } from "../types";
import type { DiagramNode as Node } from "../types";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";

export interface SavePatternDialogProps {
  patternDialogOpen: boolean;
  setPatternDialogOpen: React.Dispatch<React.SetStateAction<boolean>>;
  patternName: string;
  setPatternName: React.Dispatch<React.SetStateAction<string>>;
  patternDescription: string;
  setPatternDescription: React.Dispatch<React.SetStateAction<string>>;
  patternSnapshot: { nodes: Node[]; edges: DiagramEdge[]; } | null;
  /** How many elements were selected when the dialog opened, how many the diagram has, and which of the two are saved. */
  extent: { selected: number; all: number; takes: "selection" | "diagram"; setTakes: (takes: "selection" | "diagram") => void };
  /** Whether the saved elements become the pattern's first copy; `following` of them keep following another pattern. */
  firstCopy: { offered: boolean; following: number; checked: boolean; setChecked: (checked: boolean) => void };
  /** What the drawn elements are called as one copy among several (F4). */
  naming: {
    offered: boolean;
    name: string;
    setName: (name: string) => void;
    /** Words that stand in every element's name already. */
    suggested: string | null;
    inPattern: string[];
    own: string[];
  };
  handleCreatePattern: () => Promise<void>;
}

const counted = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

export function SavePatternDialog({
  patternDialogOpen,
  setPatternDialogOpen,
  patternName,
  setPatternName,
  patternDescription,
  setPatternDescription,
  patternSnapshot,
  extent,
  firstCopy,
  naming,
  handleCreatePattern,
}: SavePatternDialogProps) {
  return (
    <Dialog open={patternDialogOpen} onOpenChange={setPatternDialogOpen}>
            <DialogContent className="sm:max-w-[520px]">
              <DialogHeader>
                <DialogTitle>Save Pattern</DialogTitle>
              </DialogHeader>
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="pattern-name">Name</Label>
                  <Input
                    id="pattern-name"
                    value={patternName}
                    onChange={(event) => setPatternName(event.target.value)}
                    placeholder="e.g. Control loop starter"
                  />
                </div>
                {naming.offered ? <CopyNameField naming={naming} /> : null}
                {extent.selected > 0 && extent.selected < extent.all ? (
                  <fieldset className="space-y-1 text-sm" data-testid="pattern-extent">
                    <legend className="mb-1 font-medium">What the pattern takes</legend>
                    {(["selection", "diagram"] as const).map((takes) => (
                      <label key={takes} className="flex items-center gap-2">
                        <input
                          type="radio"
                          name="pattern-extent"
                          checked={extent.takes === takes}
                          onChange={() => extent.setTakes(takes)}
                          data-testid={`radio-pattern-${takes}`}
                        />
                        {takes === "diagram"
                          ? `The whole diagram, ${extent.all} elements`
                          : `What is selected, ${extent.selected === 1 ? "1 element" : `${extent.selected} elements`}`}
                      </label>
                    ))}
                  </fieldset>
                ) : extent.selected === 0 && extent.all > 1 ? (
                  <p className="text-xs text-muted-foreground" data-testid="text-pattern-whole-diagram">
                    Nothing is selected, so the pattern takes the whole diagram. For a part of it, select that part first: hold
                    Shift and drag a box around it.
                  </p>
                ) : null}
                {firstCopy.offered ? (
                  <div className="flex items-start gap-2">
                    <Checkbox
                      id="pattern-first-copy"
                      checked={firstCopy.checked}
                      onCheckedChange={(value) => firstCopy.setChecked(value === true)}
                      className="mt-0.5"
                      data-testid="checkbox-pattern-first-copy"
                    />
                    <div className="space-y-1">
                      <Label htmlFor="pattern-first-copy">These elements are the first copy</Label>
                      <p className="text-xs text-muted-foreground">
                        When the pattern changes, Update from pattern offers them the changes too.
                      </p>
                    </div>
                  </div>
                ) : null}
                {firstCopy.following > 0 ? (
                  <p className="text-xs text-muted-foreground" data-testid="text-pattern-already-following">
                    {firstCopy.following === 1 ? "1 element already follows" : `${firstCopy.following} elements already follow`} another
                    pattern and will keep doing so.
                  </p>
                ) : null}
                {naming.offered ? null : (
                  <p className="text-xs text-muted-foreground" data-testid="text-pattern-name-hint">
                    To name the parts of each copy, write {PATTERN_NAME_PLACEHOLDER} in their names in the saved pattern, as in
                    &quot;Pump {PATTERN_NAME_PLACEHOLDER}&quot;. Inserting then asks for the name, such as North.
                  </p>
                )}
                <div className="space-y-2">
                  <Label htmlFor="pattern-description">
                    Description (optional)
                  </Label>
                  <Textarea
                    id="pattern-description"
                    value={patternDescription}
                    onChange={(event) => setPatternDescription(event.target.value)}
                    placeholder="What should this pattern be used for?"
                    rows={2}
                  />
                </div>
                <div className="text-xs text-muted-foreground">
                  Saving {counted(patternSnapshot?.nodes.length ?? 0, "element")} and{" "}
                  {counted(patternSnapshot?.edges.length ?? 0, "relationship")}.
                </div>
              </div>
              <DialogFooter>
                <Button
                  variant="outline"
                  onClick={() => setPatternDialogOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  onClick={handleCreatePattern}
                  disabled={!patternName.trim() || !patternSnapshot?.nodes.length}
                >
                  Save Pattern
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
  );
}

const LISTED = 3;
const listed = (labels: string[]) => {
  const named = labels.filter((label) => label.trim());
  return `${named.slice(0, LISTED).join(", ")}${named.length > LISTED ? " …" : ""}`;
};

/** Asks for the drawn copy's name, and shows where it goes in the names of the parts. */
function CopyNameField({ naming }: { naming: SavePatternDialogProps["naming"] }) {
  const { name, setName, suggested, own } = naming;
  return (
    <div className="space-y-2">
      <Label htmlFor="pattern-first-copy-name">
        What is the one you drew called? <span className="font-normal text-muted-foreground">(optional)</span>
      </Label>
      <Input
        id="pattern-first-copy-name"
        value={name}
        onChange={(event) => setName(event.target.value)}
        placeholder="e.g. North"
        data-testid="input-pattern-first-copy-name"
      />
      <p className="text-xs text-muted-foreground" data-testid="text-pattern-copy-names">
        {name.trim() ? (
          <>
            Its parts: <span className="text-foreground">{listed(own)}</span>. Each copy you insert asks for its own name and has it
            in the same place.
          </>
        ) : suggested ? (
          <>
            Every part has &quot;{suggested}&quot; in its name.{" "}
            <button
              type="button"
              className="font-medium text-primary underline underline-offset-2"
              onClick={() => setName(suggested)}
              data-testid="button-pattern-use-suggested-name"
            >
              Use {suggested}
            </button>
            , and each copy you insert has its own name there instead.
          </>
        ) : (
          "It goes on the name of every part, and each copy you insert asks for its own."
        )}
      </p>
    </div>
  );
}
