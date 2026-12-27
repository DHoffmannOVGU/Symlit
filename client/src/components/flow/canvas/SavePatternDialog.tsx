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
  setPatternSnapshot: React.Dispatch<React.SetStateAction<{ nodes: Node[]; edges: DiagramEdge[]; } | null>>;
  /** Whether the saved elements become the pattern's first copy; `following` of them keep following another pattern. */
  firstCopy: { offered: boolean; following: number; checked: boolean; setChecked: (checked: boolean) => void };
  handleCreatePattern: () => Promise<void>;
}

export function SavePatternDialog({
  patternDialogOpen,
  setPatternDialogOpen,
  patternName,
  setPatternName,
  patternDescription,
  setPatternDescription,
  patternSnapshot,
  setPatternSnapshot,
  firstCopy,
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
                <div className="space-y-2">
                  <Label htmlFor="pattern-description">
                    Description (optional)
                  </Label>
                  <Textarea
                    id="pattern-description"
                    value={patternDescription}
                    onChange={(event) => setPatternDescription(event.target.value)}
                    placeholder="What should this pattern be used for?"
                    rows={3}
                  />
                </div>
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
                <p className="text-xs text-muted-foreground" data-testid="text-pattern-name-hint">
                  To name the parts of each copy, write {PATTERN_NAME_PLACEHOLDER} in their names in the saved pattern, as in
                  &quot;Pump {PATTERN_NAME_PLACEHOLDER}&quot;. Inserting then asks for the name, such as North.
                </p>
                <div className="text-xs text-muted-foreground">
                  Saving {patternSnapshot?.nodes.length ?? 0} elements and{" "}
                  {patternSnapshot?.edges.length ?? 0} relationships.
                </div>
              </div>
              <DialogFooter>
                <Button
                  variant="outline"
                  onClick={() => {
                    setPatternDialogOpen(false);
                    setPatternSnapshot(null);
                  }}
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
