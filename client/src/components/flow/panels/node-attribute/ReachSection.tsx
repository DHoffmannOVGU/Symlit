import { useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useRelatedCalculation, type Reach } from "../../related/RelatedCalculationProvider";

/** How many names are listed at first: in a large model hundreds of elements can be behind one. */
const SHOWN = 30;

/**
 * What an element leads to and what leads to it, over any number of steps:
 * "what else stops when this fails" (#623). Either number can be kept as an
 * attribute, whose formula shows how `along` is written. Worked out once it
 * is opened, as it needs the relationships of the whole project.
 */
export function ReachSection({ nodeId, onKeep }: { nodeId: string; onKeep: (name: string, formula: string) => void }) {
  const { reachOf, relationshipsOf, requestGraph } = useRelatedCalculation();
  const [open, setOpen] = useState(false);
  const [relationship, setRelationship] = useState<string | null>(null);
  useEffect(() => {
    if (open) requestGraph();
  }, [open, requestGraph]);
  const reach = open ? reachOf(nodeId, relationship) : null;
  const names = open
    ? Array.from(new Map(relationshipsOf(nodeId).map(({ name }) => [name.trim().toLowerCase(), name.trim()])).values()).sort()
    : [];
  const selector = (direction: keyof Reach) =>
    relationship === null ? `all ${direction}` : `${direction === "incoming" ? "incoming " : ""}"${relationship}"`;
  return (
    <div className="rounded-lg border border-border" data-testid="reach-section">
      <button
        type="button"
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        data-testid="button-reach"
      >
        <ChevronRight className={cn("h-4 w-4 shrink-0 transition-transform", open && "rotate-90")} />
        <span className="font-medium">Everything behind it</span>
        <span className="text-xs text-muted-foreground">what it leads to, over any number of steps</span>
      </button>
      {open ? (
        <div className="space-y-3 border-t border-border px-3 py-3 text-sm">
          {reach ? (
            <>
              {names.length > 1 ? (
                <label className="flex items-center gap-2 text-xs">
                  Follow
                  <select
                    className="h-7 rounded-md border border-input bg-background px-1"
                    value={relationship ?? ""}
                    onChange={(event) => setRelationship(event.target.value || null)}
                    data-testid="select-reach-relationship"
                  >
                    <option value="">all relationships</option>
                    {names.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              {(["outgoing", "incoming"] as const).map((direction) => (
                <Reached
                  key={direction}
                  direction={direction}
                  elements={reach[direction]}
                  nodeId={nodeId}
                  onKeep={() =>
                    onKeep(direction === "outgoing" ? "elements behind" : "elements before", `count(along ${selector(direction)})`)
                  }
                />
              ))}
            </>
          ) : (
            <p className="text-muted-foreground">Looking through the project’s diagrams…</p>
          )}
        </div>
      ) : null}
    </div>
  );
}

function Reached({
  direction,
  elements,
  nodeId,
  onKeep,
}: {
  direction: keyof Reach;
  elements: Reach[keyof Reach];
  nodeId: string;
  onKeep: () => void;
}) {
  const [all, setAll] = useState(false);
  const count = elements.length === 1 ? "1 element" : `${elements.length} elements`;
  const outgoing = direction === "outgoing";
  if (elements.length === 0) {
    return (
      <p className="text-muted-foreground" data-testid={`reach-${direction}`}>
        {outgoing ? "It leads to no other element." : "No element leads to it."}
      </p>
    );
  }
  const shown = all ? elements : elements.slice(0, SHOWN);
  return (
    <div className="flex items-start justify-between gap-3" data-testid={`reach-${direction}`}>
      <div className="min-w-0">
        <p className="font-medium">
          {outgoing ? `It leads to ${count}` : `${count} ${elements.length === 1 ? "leads" : "lead"} to it`}
        </p>
        <p className="break-words text-muted-foreground">
          {shown.map((element) => (element.name || "an unnamed element") + (element.id === nodeId ? " (itself, round a loop)" : "")).join(", ")}
          {shown.length < elements.length ? (
            <>
              {" "}
              <button type="button" className="underline" onClick={() => setAll(true)}>
                and {elements.length - shown.length} more
              </button>
            </>
          ) : null}
        </p>
      </div>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="shrink-0"
        title="Adds an attribute that keeps counting them"
        onClick={onKeep}
        data-testid={`button-keep-reach-${direction}`}
      >
        Add as attribute
      </Button>
    </div>
  );
}
