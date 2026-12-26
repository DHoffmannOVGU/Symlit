import { useEffect, useState } from "react";
import type { ModelRule } from "@shared/schema";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useToast } from "@/hooks/use-toast";
import { useModelRuleDestinations, useMoveModelRule } from "@/hooks/use-views";

const LISTED = 4;

/** What moving means for other models: "It will also be checked in 2 other models: A, B." */
function reachText(otherModels: string[]) {
  if (otherModels.length === 0) return "No other model uses it yet. The rule will be checked in every model that does.";
  const more = otherModels.length - LISTED;
  const names = `${otherModels.slice(0, LISTED).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
  return `The rule will also be checked in ${otherModels.length === 1 ? "1 other model" : `${otherModels.length} other models`}: ${names}.`;
}

/** Moves a model's rule to one of its metamodels, after saying which other models it will be checked in. */
export function MoveRuleDialog({ projectId, rule, onClose, onMoved }: {
  projectId: number;
  /** The rule as saved; null while the dialog is closed. */
  rule: ModelRule | null;
  onClose: () => void;
  onMoved: () => void;
}) {
  const { data: destinations, error } = useModelRuleDestinations(projectId, rule?.id ?? null);
  const move = useMoveModelRule();
  const { toast } = useToast();
  const [picked, setPicked] = useState<number | null>(null);
  useEffect(() => setPicked(null), [rule?.id]);
  const chosen = destinations?.find(({ id }) => id === picked) ?? destinations?.find(({ problem }) => !problem);

  const confirm = async () => {
    if (!rule || !chosen) return;
    try {
      await move.mutateAsync({ projectId, ruleId: rule.id, metamodelId: chosen.id });
      onMoved();
      onClose();
      toast({ title: `Rule moved to ${chosen.name}`, description: "It is now listed under Rules from metamodels." });
    } catch (failure) {
      toast({ title: "Could not move the rule", description: (failure as Error).message, variant: "destructive" });
    }
  };

  return (
    <Dialog open={rule !== null} onOpenChange={(open) => !open && !move.isPending && onClose()}>
      <DialogContent className="sm:max-w-[520px]" data-testid="dialog-move-rule">
        <DialogHeader>
          <DialogTitle>Move “{rule?.name}” to a metamodel</DialogTitle>
          <DialogDescription>
            The rule then applies to every model that uses the metamodel, also in other projects. It is changed or switched
            off there, for all of them.
          </DialogDescription>
        </DialogHeader>
        {error ? <p className="text-sm text-destructive">{error.message}</p> : !destinations ? <p className="text-sm text-muted-foreground">Looking at the metamodels…</p> : (
          <RadioGroup value={chosen ? String(chosen.id) : ""} onValueChange={(value) => setPicked(Number(value))} className="max-h-72 gap-3 overflow-y-auto">
            {destinations.map(({ id, name, problem, otherModels }) => (
              <div key={id} className="flex items-start gap-2" data-testid="move-rule-destination">
                <RadioGroupItem value={String(id)} id={`move-rule-${id}`} disabled={!!problem} className="mt-0.5" />
                <Label htmlFor={`move-rule-${id}`} className="space-y-1 font-normal">
                  <span className="block font-medium">{name}</span>
                  <span className="block text-xs leading-normal text-muted-foreground">{problem ?? reachText(otherModels)}</span>
                </Label>
              </div>
            ))}
          </RadioGroup>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={move.isPending}>Cancel</Button>
          <Button onClick={confirm} disabled={!chosen || move.isPending} data-testid="button-confirm-move-rule">{move.isPending ? "Moving…" : "Move rule"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
