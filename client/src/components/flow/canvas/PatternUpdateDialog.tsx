import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { PatternChange } from "@shared/pattern-updates";
import type { usePatternUpdateFlow } from "./usePatternUpdateFlow";

const verb: Record<PatternChange["action"], string> = { add: "Add", update: "Update", remove: "Remove" };

/**
 * The changes made to a pattern since its copies here were inserted or last
 * updated, one group per insert. Ticked ones are applied; unticked ones are
 * declined and not offered again.
 */
export function PatternUpdateDialog({ dialog }: { dialog: ReturnType<typeof usePatternUpdateFlow>["dialog"] }) {
  const { reviews, ticked, toggle, apply, detach, close } = dialog;
  return (
    <Dialog open={!!reviews} onOpenChange={(open) => !open && close()}>
      <DialogContent className="sm:max-w-[560px]" data-testid="pattern-update-dialog">
        <DialogHeader>
          <DialogTitle>Update from pattern</DialogTitle>
          <DialogDescription>
            What changed in the pattern since these copies were made or last updated. Your own changes to a copy are
            kept unless you tick a change marked as replacing them. Unticked changes are not offered again.
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[55vh] space-y-4 overflow-y-auto py-2">
          {reviews?.map((review) => (
            <section key={review.insertionId} className="space-y-2" data-testid={`pattern-update-insertion-${review.insertionId}`}>
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-medium">
                  {review.patternName}
                  {review.name ? <span className="text-muted-foreground"> · {review.name}</span> : null}
                  <span className="block text-xs font-normal text-muted-foreground" data-testid="pattern-copy-elements">
                    {review.elements.slice(0, 4).join(", ")}
                    {review.elements.length > 4 ? ` and ${review.elements.length - 4} more` : ""}
                  </span>
                </h3>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 text-xs"
                  onClick={() => detach(review.insertionId)}
                  title="Make these copies ordinary elements that no longer follow the pattern"
                  data-testid="button-detach-pattern-copy"
                >
                  Detach
                </Button>
              </div>
              <ul className="space-y-1">
                {review.changes.map((change) => (
                  <li key={change.id} className="flex items-start gap-2 rounded-md border px-2 py-1.5">
                    <Checkbox
                      id={`pattern-change-${change.id}`}
                      checked={ticked.has(change.id)}
                      onCheckedChange={(value) => toggle(change.id, value === true)}
                      className="mt-0.5"
                      data-testid="checkbox-pattern-change"
                    />
                    <label htmlFor={`pattern-change-${change.id}`} className="flex-1 cursor-pointer text-sm leading-snug">
                      <span className="font-medium">
                        {verb[change.action]} {change.target === "element" ? "element" : "relationship"}
                      </span>{" "}
                      <span data-testid="pattern-change-label">{change.label}</span>
                      {change.note ? <span className="block text-xs text-muted-foreground">{change.note}</span> : null}
                    </label>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button type="button" onClick={apply} data-testid="button-apply-pattern-update">
            Apply
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
