import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Clock, Layers } from "lucide-react";
import {
  DEFAULT_DOMAIN_COLOR,
  defaultDomainColor,
  DOMAIN_SUGGESTIONS,
  SESSION_IDLE_MS,
  TIMELINE_NAME_MAX,
  type TimelineGroup,
  type TimelineStep,
} from "@shared/timeline";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useToast } from "@/hooks/use-toast";
import {
  useDeleteTimelineGroup,
  useEndTimelineGroup,
  useStartTimelineDomain,
  useStartTimelineSession,
  useUpdateTimelineGroup,
} from "@/hooks/use-timeline";
import { cn } from "@/lib/utils";

const COLORS = [...DOMAIN_SUGGESTIONS.map((suggestion) => suggestion.color), DEFAULT_DOMAIN_COLOR];

function useReportFailure() {
  const { toast } = useToast();
  return (title: string) => (error: unknown) =>
    toast({ variant: "destructive", title, description: error instanceof Error ? error.message : undefined });
}

function ColorSwatches({ value, onChange }: { value: string; onChange: (color: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Colour">
      {COLORS.map((color) => (
        <button
          key={color}
          type="button"
          role="radio"
          aria-checked={value === color}
          aria-label={`Colour ${color}`}
          className={cn("h-5 w-5 rounded-full border border-black/10", value === color && "ring-2 ring-slate-900 ring-offset-1")}
          style={{ backgroundColor: color }}
          onClick={() => onChange(color)}
          data-testid="timeline-color"
          data-color={color}
        />
      ))}
    </div>
  );
}

/**
 * Starts the next session: now, or (`fromStep`) beginning at a step that was
 * already made. There, the session after it (`next`) can be made to begin at
 * that step instead.
 */
export function SessionMenu({
  projectId,
  current,
  fromStep,
  next,
}: {
  projectId: number;
  current: TimelineGroup | null;
  fromStep?: TimelineStep;
  next?: TimelineGroup;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const start = useStartTimelineSession(projectId);
  const update = useUpdateTimelineGroup(projectId);
  const fail = useReportFailure();
  const busy = start.isPending || update.isPending;
  const inputId = `timeline-session-name-${fromStep?.id ?? "now"}`;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    start.mutate(
      { ...(trimmed ? { name: trimmed } : {}), ...(fromStep ? { fromStepId: fromStep.id } : {}) },
      {
        onSuccess: () => {
          setName("");
          setOpen(false);
        },
        onError: fail("Could not start a session"),
      },
    );
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {fromStep ? (
          <button
            type="button"
            className="shrink-0 underline decoration-dotted underline-offset-2 hover:text-foreground"
            data-testid="button-timeline-session-from-step"
          >
            Start a session here
          </button>
        ) : (
          <Button variant="outline" size="sm" className="h-7 min-h-0 min-w-0 max-w-[6.5rem] gap-1.5 px-2" title="Session" data-testid="button-timeline-session">
            <Clock className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{current?.name ?? "Session"}</span>
          </Button>
        )}
      </PopoverTrigger>
      <PopoverContent align="end" side="top" className="w-72 space-y-3" data-testid="popover-timeline-session">
        <div>
          <div className="text-sm font-medium">Sessions</div>
          <p className="mt-1 text-xs text-muted-foreground">
            {fromStep
              ? "This step and the steps after it, up to the next session, move into the new session."
              : `A session is one stretch of work. A new one starts by itself when you continue after a break of ${Math.round(SESSION_IDLE_MS / 60000)} minutes. Click a session on the timeline to rename it.`}
          </p>
        </div>
        <form onSubmit={submit} className="space-y-2">
          <Label htmlFor={inputId} className="text-xs">
            {fromStep ? "Session that begins at this step" : "Start a new session now"}
          </Label>
          <Input
            id={inputId}
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={TIMELINE_NAME_MAX}
            placeholder="Name (optional), e.g. Design review"
            className="h-8 text-sm"
            data-testid="input-timeline-session-name"
          />
          <Button type="submit" size="sm" className="w-full" disabled={busy} data-testid="button-timeline-session-start">
            {start.isPending ? "Starting…" : fromStep ? "Start session at this step" : "Start session"}
          </Button>
        </form>
        {fromStep && next && (
          <div className="space-y-2 border-t pt-3">
            <p className="text-xs text-muted-foreground">Or did the next session begin here already?</p>
            <Button
              variant="outline"
              size="sm"
              className="w-full"
              disabled={busy}
              onClick={() =>
                update.mutate(
                  { groupId: next.id, fromStepId: fromStep.id },
                  { onSuccess: () => setOpen(false), onError: fail("Could not change where the session begins") },
                )
              }
              data-testid="button-timeline-session-begin-here"
            >
              <span className="flex min-w-0 whitespace-pre">
                Begin "<span className="truncate">{next.name}</span>" here
              </span>
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

/**
 * Shows the domain phase new steps go into, ends it, and starts the next
 * one: now, or (`fromStep`) beginning at a step that was already made.
 */
export function DomainPhaseMenu({
  projectId,
  current,
  fromStep,
  compact = false,
}: {
  projectId: number;
  current: TimelineGroup | null;
  fromStep?: TimelineStep;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [color, setColor] = useState<string | null>(null);
  const start = useStartTimelineDomain(projectId);
  const end = useEndTimelineGroup(projectId);
  const fail = useReportFailure();
  const chosenColor = color ?? defaultDomainColor(name);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    start.mutate(
      { name: trimmed, color: chosenColor, ...(fromStep ? { fromStepId: fromStep.id } : {}) },
      {
        onSuccess: () => {
          setName("");
          setColor(null);
          setOpen(false);
        },
        onError: fail("Could not start the domain phase"),
      },
    );
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {compact ? (
          <button
            type="button"
            className="shrink-0 underline decoration-dotted underline-offset-2 hover:text-foreground"
            data-testid="button-timeline-domain-from-step"
          >
            Start a phase here
          </button>
        ) : (
          <Button variant="outline" size="sm" className="h-7 min-h-0 min-w-0 max-w-[6.5rem] gap-1.5 px-2" title="Domain phase" data-testid="button-timeline-domain">
            {current ? (
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: current.color ?? DEFAULT_DOMAIN_COLOR }} />
            ) : (
              <Layers className="h-3.5 w-3.5 shrink-0" />
            )}
            <span className="truncate">{current?.name ?? "Phase"}</span>
          </Button>
        )}
      </PopoverTrigger>
      <PopoverContent align="end" side="top" className="w-80 space-y-3" data-testid="popover-timeline-domain">
        <div>
          <div className="text-sm font-medium">Domain phases</div>
          <p className="mt-1 text-xs text-muted-foreground">
            {fromStep
              ? "This step and every step after it move into the new phase. The phase before ends here."
              : "A phase groups the steps of one engineering domain. Starting a phase ends the one before."}
          </p>
        </div>

        {current && !fromStep && (
          <div className="flex items-center justify-between gap-2 rounded-md border bg-muted/40 px-2 py-1.5 text-xs">
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: current.color ?? DEFAULT_DOMAIN_COLOR }} />
              <span className="truncate">
                Now: <span className="font-medium">{current.name}</span>
              </span>
            </span>
            <Button
              variant="outline"
              size="sm"
              className="h-6 min-h-0 shrink-0 px-2"
              disabled={end.isPending}
              onClick={() => end.mutate(current.id, { onError: fail("Could not end the phase") })}
              data-testid="button-timeline-domain-end"
            >
              End phase
            </Button>
          </div>
        )}

        <form onSubmit={submit} className="space-y-2">
          <Label htmlFor={`timeline-domain-name-${fromStep?.id ?? "now"}`} className="text-xs">
            {fromStep ? "Phase that begins at this step" : "Next phase"}
          </Label>
          <div className="flex flex-wrap gap-1">
            {DOMAIN_SUGGESTIONS.map((suggestion) => (
              <button
                key={suggestion.name}
                type="button"
                className={cn(
                  "flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] hover:bg-muted",
                  name === suggestion.name && "border-slate-900 bg-muted",
                )}
                onClick={() => {
                  setName(suggestion.name);
                  setColor(suggestion.color);
                }}
                data-testid="timeline-domain-suggestion"
              >
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: suggestion.color }} />
                {suggestion.name}
              </button>
            ))}
          </div>
          <Input
            id={`timeline-domain-name-${fromStep?.id ?? "now"}`}
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={TIMELINE_NAME_MAX}
            placeholder="Name, e.g. Mechanical"
            className="h-8 text-sm"
            data-testid="input-timeline-domain-name"
          />
          <ColorSwatches value={chosenColor} onChange={setColor} />
          <Button type="submit" size="sm" className="w-full" disabled={!name.trim() || start.isPending} data-testid="button-timeline-domain-start">
            {start.isPending ? "Starting…" : fromStep ? "Start phase at this step" : "Start phase"}
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}

const KIND_NAME = { session: "Session", domain: "Domain phase" } as const;

/**
 * Renames a session or domain phase from its bar on the timeline, and ends it.
 * A domain phase can also be recoloured and removed.
 */
export function GroupEditor({
  projectId,
  group,
  children,
}: {
  projectId: number;
  group: TimelineGroup;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(group.name);
  const [color, setColor] = useState(group.color ?? DEFAULT_DOMAIN_COLOR);
  const update = useUpdateTimelineGroup(projectId);
  const end = useEndTimelineGroup(projectId);
  const remove = useDeleteTimelineGroup(projectId);
  const fail = useReportFailure();
  const isDomain = group.kind === "domain";
  const busy = update.isPending || end.isPending || remove.isPending;

  // Opened again: show the group as it is now.
  useEffect(() => {
    if (!open) return;
    setName(group.name);
    setColor(group.color ?? DEFAULT_DOMAIN_COLOR);
  }, [group.color, group.name, open]);

  const trimmed = name.trim();
  const changed = trimmed !== group.name || (isDomain && color !== (group.color ?? DEFAULT_DOMAIN_COLOR));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!trimmed || !changed) return;
    update.mutate(
      { groupId: group.id, name: trimmed, ...(isDomain ? { color } : {}) },
      { onSuccess: () => setOpen(false), onError: fail("Could not save the change") },
    );
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="start" side="top" className="w-72 space-y-3" data-testid="popover-timeline-group">
        <div className="text-sm font-medium">{KIND_NAME[group.kind]}</div>
        <form onSubmit={submit} className="space-y-2">
          <Label htmlFor={`timeline-group-name-${group.id}`} className="text-xs">
            Name
          </Label>
          <Input
            id={`timeline-group-name-${group.id}`}
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={TIMELINE_NAME_MAX}
            className="h-8 text-sm"
            data-testid="input-timeline-group-name"
          />
          {isDomain && <ColorSwatches value={color} onChange={setColor} />}
          <Button type="submit" size="sm" className="w-full" disabled={!trimmed || !changed || busy} data-testid="button-timeline-group-save">
            Save
          </Button>
        </form>
        <div className="flex flex-wrap gap-2 border-t pt-2">
          {group.endedAt === null && (
            <Button
              variant="outline"
              size="sm"
              className="h-7 min-h-0 flex-1"
              disabled={busy}
              onClick={() => end.mutate(group.id, { onSuccess: () => setOpen(false), onError: fail("Could not end it") })}
              data-testid="button-timeline-group-end"
            >
              {isDomain ? "End phase" : "End session"}
            </Button>
          )}
          {isDomain && (
            <Button
              variant="outline"
              size="sm"
              className="h-7 min-h-0 flex-1 text-destructive hover:text-destructive"
              disabled={busy}
              onClick={() => remove.mutate(group.id, { onSuccess: () => setOpen(false), onError: fail("Could not remove it") })}
              title="The steps stay on the timeline, outside any phase"
              data-testid="button-timeline-group-remove"
            >
              Remove phase
            </Button>
          )}
        </div>
        {isDomain && <p className="text-[11px] text-muted-foreground">Removing a phase keeps its steps.</p>}
      </PopoverContent>
    </Popover>
  );
}
