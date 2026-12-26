import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { formatDayAndTime } from "@/lib/dates";
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CopyPlus,
  FilePlus2,
  FileX2,
  FolderOutput,
  Flag,
  History,
  Link2,
  ListChecks,
  Loader2,
  MinusSquare,
  Move,
  Pencil,
  PlusSquare,
  RotateCcw,
  SkipBack,
  SkipForward,
  Trash2,
  Unlink2,
  type LucideIcon,
} from "lucide-react";
import {
  moveTimelineMarker,
  rolledBackCount,
  timelineSpans,
  type TimelineGroup,
  type TimelineMarker,
  type TimelineStep,
  type TimelineStepKind,
} from "@shared/timeline";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { useRestoreTimeline, useTimeline } from "@/hooks/use-timeline";
import { cn } from "@/lib/utils";
import { DomainPhaseMenu, GroupEditor, MoveStepsMenu, SessionMenu } from "./TimelineGroupForms";

/** Width of one step on the track, in pixels. */
const SLOT = 28;
/** Height of a lane of groups, in pixels. */
const LANE = 18;
const COLLAPSED_KEY = "symlit.timeline.collapsed";

const STEP_LOOK: Record<TimelineStepKind, { icon: LucideIcon; className: string }> = {
  "element-added": { icon: PlusSquare, className: "text-emerald-700 bg-emerald-50 border-emerald-200" },
  "element-placed": { icon: CopyPlus, className: "text-emerald-700 bg-emerald-50 border-emerald-200" },
  "element-changed": { icon: Pencil, className: "text-amber-700 bg-amber-50 border-amber-200" },
  "element-unplaced": { icon: MinusSquare, className: "text-rose-700 bg-rose-50 border-rose-200" },
  "element-removed": { icon: Trash2, className: "text-rose-700 bg-rose-50 border-rose-200" },
  "relationship-added": { icon: Link2, className: "text-emerald-700 bg-emerald-50 border-emerald-200" },
  "relationship-changed": { icon: ArrowLeftRight, className: "text-amber-700 bg-amber-50 border-amber-200" },
  "relationship-removed": { icon: Unlink2, className: "text-rose-700 bg-rose-50 border-rose-200" },
  layout: { icon: Move, className: "text-slate-600 bg-slate-50 border-slate-200" },
  "diagram-created": { icon: FilePlus2, className: "text-sky-700 bg-sky-50 border-sky-200" },
  "diagram-deleted": { icon: FileX2, className: "text-rose-700 bg-rose-50 border-rose-200" },
  "diagrams-moved": { icon: FolderOutput, className: "text-sky-700 bg-sky-50 border-sky-200" },
  restore: { icon: History, className: "text-violet-700 bg-violet-50 border-violet-200" },
};

const readCollapsed = () => {
  try {
    return window.localStorage.getItem(COLLAPSED_KEY) === "true";
  } catch {
    return false;
  }
};

const when = (iso: string) => formatDayAndTime(iso);

export interface ModelingTimelineProps {
  projectId: number;
  /** The open diagram, if one is. */
  viewId?: number;
  /** Where the marker stands: after this step, 0 before the first, null in the present. */
  marker: TimelineMarker;
  /** Asks to move the marker. The page may refuse (unsaved changes). */
  onMarkerChange: (marker: TimelineMarker) => void;
  /** The project's diagrams as they are now, for opening the one a step happened in. */
  views: Array<{ id: number; name: string }>;
  onOpenView: (viewId: number) => void;
}

/**
 * The modeling timeline along the bottom of a project: every recorded step
 * in order, with the session and domain groups above them and a marker that
 * can be moved back to look at (and restore) an earlier state.
 */
export function ModelingTimeline({ projectId, viewId, marker, onMarkerChange, views, onOpenView }: ModelingTimelineProps) {
  const { toast } = useToast();
  const { data: timeline, isLoading, isError, refetch } = useTimeline(projectId);
  const restore = useRestoreTimeline(projectId);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [confirmingRestore, setConfirmingRestore] = useState(false);
  const [hovered, setHovered] = useState<number | null>(null);
  /** Choosing steps (to move them to another session) instead of moving the marker. */
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<number[]>([]);
  /** The step chosen last: Shift-click chooses everything from it to the clicked step. */
  const selectionAnchor = useRef<number | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);

  const steps = useMemo(() => timeline?.steps ?? [], [timeline]);
  const totalSteps = timeline?.totalSteps ?? 0;
  /** Older steps exist that are not listed: the first listed step is not the project's first. */
  const hasEarlier = totalSteps > steps.length;
  const numberOffset = totalSteps - steps.length;
  const sessions = useMemo(() => timeline?.sessions ?? [], [timeline]);
  const sessionGroups = useMemo(() => timeline?.sessionGroups ?? [], [timeline]);
  const sessionSpans = useMemo(() => timelineSpans(steps, "session"), [steps]);
  const sessionGroupSpans = useMemo(() => timelineSpans(steps, "session-group", sessions), [steps, sessions]);
  // The lane of session groups is only there when there are any: one lane less to look at otherwise.
  const hasSessionGroups = sessionGroups.length > 0;
  const laneOffset = hasSessionGroups ? LANE : 0;
  const domainSpans = useMemo(() => timelineSpans(steps, "domain"), [steps]);
  const groupsById = useMemo(() => {
    const map = new Map<number, TimelineGroup>();
    for (const group of [...(timeline?.sessions ?? []), ...(timeline?.sessionGroups ?? []), ...(timeline?.domains ?? [])]) {
      map.set(group.id, group);
    }
    return map;
  }, [timeline]);
  const currentSession = [...(timeline?.sessions ?? [])].reverse().find((session) => session.endedAt === null) ?? null;
  const currentDomain = timeline?.currentDomainId ? (groupsById.get(timeline.currentDomainId) ?? null) : null;

  // Index of the step the marker stands after: -1 before the first, the last one in the present.
  const markerIndex = marker === null ? steps.length - 1 : marker === 0 ? -1 : steps.findIndex((step) => step.id === marker);
  const markerStep = marker !== null && marker !== 0 ? (steps[markerIndex] ?? null) : null;
  const rolledBack = rolledBackCount(steps, marker);
  const lookingBack = marker !== null;

  // A marker on a step that is gone (merged away, or the list moved on) returns to the present.
  useEffect(() => {
    if (!timeline || marker === null || marker === 0) return;
    if (!timeline.steps.some((step) => step.id === marker)) onMarkerChange(null);
  }, [marker, onMarkerChange, timeline]);

  // The present is at the right end: keep it in view as steps arrive, and the marker when it moves.
  useEffect(() => {
    const track = trackRef.current;
    if (!track || collapsed) return;
    if (marker === null) track.scrollLeft = track.scrollWidth;
    else track.querySelector<HTMLElement>('[data-marker="true"]')?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [collapsed, marker, steps.length]);

  const toggleCollapsed = () => {
    setCollapsed((current) => {
      try {
        window.localStorage.setItem(COLLAPSED_KEY, String(!current));
      } catch {
        // Remembering the choice is a convenience only.
      }
      return !current;
    });
  };

  // Steps that are gone (merged away) cannot stay chosen.
  const selectedNow = useMemo(() => selected.filter((id) => steps.some((step) => step.id === id)), [selected, steps]);

  const stopSelecting = () => {
    setSelecting(false);
    setSelected([]);
    selectionAnchor.current = null;
  };

  /** Chooses or un-chooses a step; with `range`, every step from the last chosen one to this one. */
  const toggleSelected = (index: number, range: boolean) => {
    const anchor = selectionAnchor.current;
    if (range && anchor !== null && anchor !== index) {
      const [from, to] = anchor < index ? [anchor, index] : [index, anchor];
      const ids = steps.slice(from, to + 1).map((step) => step.id);
      setSelected((current) => Array.from(new Set([...current, ...ids])));
    } else {
      const id = steps[index].id;
      setSelected((current) => (current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]));
    }
    selectionAnchor.current = index;
  };

  const startSelecting = (index?: number) => {
    // Choosing steps is done in the present: the canvas goes back to the editor.
    onMarkerChange(null);
    setSelecting(true);
    if (index !== undefined) toggleSelected(index, false);
  };

  const move = (direction: -1 | 1) => onMarkerChange(moveTimelineMarker(steps, marker, direction, hasEarlier));
  const selectStep = (index: number) => onMarkerChange(index >= steps.length - 1 ? null : steps[index].id);

  const onTrackKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // Keys pressed in a group's popover reach here too (it is rendered from the track): they are not for the marker.
    if (!trackRef.current?.contains(event.target as Node)) return;
    if (selecting) {
      if (event.key === "Escape") {
        stopSelecting();
        event.preventDefault();
      }
      return;
    }
    if (event.key === "ArrowLeft") move(-1);
    else if (event.key === "ArrowRight") move(1);
    else if (event.key === "Home") onMarkerChange(hasEarlier ? (steps[0]?.id ?? null) : steps.length ? 0 : null);
    else if (event.key === "End" || event.key === "Escape") onMarkerChange(null);
    else return;
    event.preventDefault();
  };

  const confirmRestore = async () => {
    if (marker === null) return;
    try {
      const result = await restore.mutateAsync(marker);
      setConfirmingRestore(false);
      onMarkerChange(null);
      toast({
        title: "Restored",
        description: `${result.undoneSteps} ${result.undoneSteps === 1 ? "step was" : "steps were"} undone. The restore is the newest step, so you can go back.`,
      });
    } catch (error) {
      setConfirmingRestore(false);
      toast({
        variant: "destructive",
        title: "Could not restore",
        description: error instanceof Error ? error.message : "Nothing was changed.",
      });
    }
  };

  const described = hovered !== null ? steps.find((step) => step.id === hovered) : markerStep;
  const describedIndex = described ? steps.indexOf(described) : -1;
  const describedView = described?.viewId != null ? views.find((view) => view.id === described.viewId) : undefined;
  const stepCount = `${totalSteps} ${totalSteps === 1 ? "step" : "steps"}`;

  if (collapsed) {
    return (
      <div className="flex h-8 shrink-0 items-center gap-3 border-t bg-card px-3 text-xs text-muted-foreground" data-testid="modeling-timeline" data-collapsed="true">
        <History className="h-3.5 w-3.5" />
        <span className="font-medium text-foreground">Timeline</span>
        <span data-testid="timeline-step-count">{stepCount}</span>
        {currentSession && <span className="hidden truncate sm:inline">{currentSession.name}</span>}
        {currentDomain && (
          <span className="hidden items-center gap-1 truncate sm:flex">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: currentDomain.color ?? undefined }} />
            {currentDomain.name}
          </span>
        )}
        {lookingBack && <span className="font-medium text-violet-700">Looking back</span>}
        <Button
          variant="ghost"
          size="sm"
          className="ml-auto h-6 min-h-0 gap-1 px-2"
          onClick={toggleCollapsed}
          aria-expanded={false}
          data-testid="button-timeline-toggle"
        >
          <ChevronUp className="h-3.5 w-3.5" />
          Show
        </Button>
      </div>
    );
  }

  return (
    <div className="shrink-0 border-t bg-card" data-testid="modeling-timeline" data-collapsed="false" data-looking-back={lookingBack}>
      {/* Narrow windows: the controls share a row above the track, which takes the full width. */}
      <div className="flex flex-wrap items-stretch gap-x-2 gap-y-1 px-2 py-1.5 md:flex-nowrap">
        {/* Stepping through, and what the marker (or the pointer) is on. */}
        <div className="order-1 flex min-w-0 flex-1 flex-col justify-between gap-1 md:w-[13.5rem] md:flex-none">
          <div className="flex items-center gap-0.5">
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              onClick={() => onMarkerChange(hasEarlier ? (steps[0]?.id ?? null) : 0)}
              disabled={steps.length === 0 || markerIndex <= (hasEarlier ? 0 : -1)}
              title="To the start"
              aria-label="To the start of the timeline"
              data-testid="button-timeline-first"
            >
              <SkipBack className="h-3.5 w-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              onClick={() => move(-1)}
              disabled={steps.length === 0 || markerIndex <= (hasEarlier ? 0 : -1)}
              title="One step back (←)"
              aria-label="One step back"
              data-testid="button-timeline-back"
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              onClick={() => move(1)}
              disabled={!lookingBack}
              title="One step forward (→)"
              aria-label="One step forward"
              data-testid="button-timeline-forward"
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              onClick={() => onMarkerChange(null)}
              disabled={!lookingBack}
              title="Back to now (Esc)"
              aria-label="Back to now"
              data-testid="button-timeline-last"
            >
              <SkipForward className="h-3.5 w-3.5" />
            </Button>
            <Button
              variant={selecting ? "secondary" : "ghost"}
              size="icon"
              className="h-7 w-7"
              onClick={() => (selecting ? stopSelecting() : startSelecting())}
              disabled={steps.length === 0}
              title={selecting ? "Stop choosing steps" : "Choose steps (to move them to another session)"}
              aria-label={selecting ? "Stop choosing steps" : "Choose steps"}
              aria-pressed={selecting}
              data-testid="button-timeline-select"
            >
              <ListChecks className="h-3.5 w-3.5" />
            </Button>
            <span className="ml-1 text-[11px] text-muted-foreground" data-testid="timeline-step-count">
              {stepCount}
            </span>
          </div>
          <div className="min-h-[2rem] text-[11px] leading-tight" aria-live="polite" data-testid="timeline-status">
            {described ? (
              <>
                <div className="truncate font-medium text-foreground" title={described.title}>
                  {describedIndex + 1 + numberOffset}. {described.title}
                </div>
                <div className="truncate text-muted-foreground">
                  {described.viewName ? (
                    describedView && describedView.id !== viewId ? (
                      <button
                        type="button"
                        className="underline decoration-dotted underline-offset-2 hover:text-foreground"
                        onClick={() => onOpenView(describedView.id)}
                        data-testid="button-timeline-open-diagram"
                      >
                        {described.viewName}
                      </button>
                    ) : (
                      <span>{described.viewName}</span>
                    )
                  ) : (
                    <span>All diagrams</span>
                  )}
                  {" · "}
                  {when(described.createdAt)}
                </div>
              </>
            ) : marker === 0 ? (
              <div className="font-medium text-foreground">Before the first step</div>
            ) : (
              <div className="text-muted-foreground">
                {steps.length === 0
                  ? "Saved changes appear here as steps."
                  : selecting
                    ? "Choosing steps. Shift-click takes a range."
                    : "Now. Click a step to look back."}
              </div>
            )}
          </div>
        </div>

        {/* The track: domain phases, sessions, steps. */}
        <div
          ref={trackRef}
          className="order-3 min-w-0 basis-full overflow-x-auto overflow-y-hidden rounded-md border bg-slate-50/70 px-1 py-1 outline-none focus-visible:ring-2 focus-visible:ring-primary/40 md:order-2 md:flex-1 md:basis-0"
          tabIndex={0}
          role="group"
          aria-label="Modeling timeline. Arrow keys move the marker, Escape returns to now."
          onKeyDown={onTrackKeyDown}
          data-testid="timeline-track"
        >
          {isLoading ? (
            <div className="flex h-[4.25rem] items-center gap-2 px-2 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading the timeline…
            </div>
          ) : isError ? (
            <div className="flex h-[4.25rem] items-center gap-2 px-2 text-xs text-muted-foreground" data-testid="timeline-error">
              The timeline could not be loaded.
              <Button variant="outline" size="sm" className="h-6 min-h-0 px-2" onClick={() => void refetch()}>
                Try again
              </Button>
            </div>
          ) : (
            <div className="relative" style={{ width: (steps.length + 1) * SLOT + 8, height: 68 + laneOffset }} data-selecting={selecting}>
              <GroupLane kind="domain" top={0} spans={domainSpans} groupsById={groupsById} projectId={projectId} />
              {hasSessionGroups && (
                <GroupLane kind="session-group" top={LANE} spans={sessionGroupSpans} groupsById={groupsById} projectId={projectId} />
              )}
              <GroupLane
                kind="session"
                top={LANE + laneOffset}
                spans={sessionSpans}
                groupsById={groupsById}
                projectId={projectId}
                sessionGroups={sessionGroups}
              />

              <div className="absolute left-0 flex h-[28px] items-center" style={{ top: 38 + laneOffset }}>
                <button
                  type="button"
                  className={cn(
                    "flex h-6 w-6 items-center justify-center rounded-full border text-slate-500 transition-colors hover:bg-card",
                    marker === 0 ? "border-violet-500 bg-card text-violet-700 ring-2 ring-violet-300" : "border-dashed border-slate-300",
                    hasEarlier && "invisible",
                  )}
                  style={{ marginRight: SLOT - 24 }}
                  onClick={() => onMarkerChange(steps.length ? 0 : null)}
                  disabled={steps.length === 0}
                  title="Before the first step"
                  aria-label="Before the first step"
                  aria-current={marker === 0 ? "step" : undefined}
                  data-testid="timeline-start"
                >
                  <Flag className="h-3 w-3" />
                </button>
                {steps.map((step, index) => (
                  <StepButton
                    key={step.id}
                    step={step}
                    number={index + 1 + numberOffset}
                    isMarker={lookingBack && index === markerIndex}
                    rolledBack={index > markerIndex}
                    inOtherDiagram={viewId !== undefined && step.viewId !== null && step.viewId !== viewId}
                    selected={selectedNow.includes(step.id)}
                    onSelect={(event) => {
                      if (selecting) toggleSelected(index, event.shiftKey);
                      else if (event.ctrlKey || event.metaKey) startSelecting(index);
                      else selectStep(index);
                    }}
                    onHover={setHovered}
                  />
                ))}
              </div>

              {/* The marker: everything to its right is rolled back. */}
              <div
                className={cn(
                  "pointer-events-none absolute top-0 h-full w-0.5 rounded-full transition-[left] duration-150",
                  lookingBack ? "bg-violet-600" : "bg-slate-400",
                )}
                style={{ left: (markerIndex + 2) * SLOT - 3 }}
                data-marker="true"
                data-testid="timeline-marker"
                aria-hidden="true"
              >
                <span className={cn("absolute -left-[3px] -top-0.5 h-2 w-2 rounded-full", lookingBack ? "bg-violet-600" : "bg-slate-400")} />
              </div>
            </div>
          )}
        </div>

        {/* Looking back: restore or return. Otherwise: the groups new steps go into. */}
        <div className="order-2 flex shrink-0 flex-col justify-between gap-1 md:order-3 md:w-[15rem]">
          <div className="flex items-center justify-end gap-1">
            {selecting ? (
              <>
                <MoveStepsMenu projectId={projectId} stepIds={selectedNow} sessions={sessions} onMoved={stopSelecting} />
                <Button variant="outline" size="sm" className="h-7 min-h-0 px-2.5" onClick={stopSelecting} data-testid="button-timeline-select-done">
                  Done
                </Button>
              </>
            ) : lookingBack ? (
              <>
                <Button
                  size="sm"
                  className="h-7 min-h-0 gap-1.5 bg-violet-600 px-2.5 hover:bg-violet-700"
                  onClick={() => setConfirmingRestore(true)}
                  disabled={restore.isPending}
                  data-testid="button-timeline-restore"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Restore to here
                </Button>
                <Button variant="outline" size="sm" className="h-7 min-h-0 px-2.5" onClick={() => onMarkerChange(null)} data-testid="button-timeline-now">
                  Back to now
                </Button>
              </>
            ) : (
              <>
                <SessionMenu projectId={projectId} current={currentSession} sessions={sessions} />
                <DomainPhaseMenu projectId={projectId} current={currentDomain} />
              </>
            )}
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 shrink-0"
              onClick={toggleCollapsed}
              title="Hide the timeline"
              aria-label="Hide the timeline"
              aria-expanded={true}
              data-testid="button-timeline-toggle"
            >
              <ChevronDown className="h-4 w-4" />
            </Button>
          </div>
          <div className="flex items-center justify-end gap-2 text-[11px] text-muted-foreground">
            {selecting ? (
              <span className="truncate text-sky-700" data-testid="timeline-selected-count">
                {selectedNow.length === 0
                  ? "Click steps to choose them"
                  : `${selectedNow.length} ${selectedNow.length === 1 ? "step" : "steps"} chosen`}
              </span>
            ) : lookingBack ? (
              <>
                <span className="truncate text-violet-700" data-testid="timeline-rolled-back">
                  {rolledBack} {rolledBack === 1 ? "later step" : "later steps"} hidden
                </span>
                {markerStep && <DomainPhaseMenu projectId={projectId} current={currentDomain} fromStep={markerStep} compact />}
              </>
            ) : (
              hasEarlier && <span className="truncate">Showing the newest {steps.length}</span>
            )}
          </div>
        </div>
      </div>

      <AlertDialog open={confirmingRestore} onOpenChange={(open) => !restore.isPending && setConfirmingRestore(open)}>
        <AlertDialogContent data-testid="dialog-timeline-restore">
          <AlertDialogHeader>
            <AlertDialogTitle>Restore the project to this point?</AlertDialogTitle>
            <AlertDialogDescription>
              {markerStep ? `The model becomes what it was after step ${markerIndex + 1 + numberOffset} (${markerStep.title}).` : "The model becomes what it was before the first step."}{" "}
              {rolledBack === 1 ? "The step" : `The ${rolledBack} steps`} after it {rolledBack === 1 ? "is" : "are"} undone in all diagrams of the project.
              Nothing is lost: the restore is added to the timeline as a step, and you can restore to the step before it.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={restore.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                void confirmRestore();
              }}
              disabled={restore.isPending}
              className="bg-violet-600 hover:bg-violet-700"
              data-testid="button-timeline-restore-confirm"
            >
              {restore.isPending ? "Restoring…" : "Restore"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function StepButton({
  step,
  number,
  isMarker,
  rolledBack,
  inOtherDiagram,
  selected,
  onSelect,
  onHover,
}: {
  step: TimelineStep;
  number: number;
  isMarker: boolean;
  rolledBack: boolean;
  inOtherDiagram: boolean;
  /** Chosen, while steps are being chosen. */
  selected: boolean;
  onSelect: (event: MouseEvent<HTMLButtonElement>) => void;
  onHover: (stepId: number | null) => void;
}) {
  const look = STEP_LOOK[step.kind] ?? STEP_LOOK.layout;
  const Icon = look.icon;
  const label = `${number}. ${step.title}${step.viewName ? ` (${step.viewName})` : ""}, ${when(step.createdAt)}`;
  return (
    <div className="flex shrink-0 items-center justify-center" style={{ width: SLOT }}>
      <button
        type="button"
        className={cn(
          "relative flex h-6 w-6 items-center justify-center rounded border transition-all hover:scale-110 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
          look.className,
          rolledBack && "opacity-35 grayscale",
          inOtherDiagram && !rolledBack && "opacity-70",
          isMarker && "ring-2 ring-violet-500 ring-offset-1",
          selected && "opacity-100 ring-2 ring-sky-500 ring-offset-1",
        )}
        onClick={onSelect}
        onMouseEnter={() => onHover(step.id)}
        onMouseLeave={() => onHover(null)}
        onFocus={() => onHover(step.id)}
        onBlur={() => onHover(null)}
        title={label}
        aria-label={label}
        aria-current={isMarker ? "step" : undefined}
        aria-pressed={selected || undefined}
        data-selected={selected}
        data-testid="timeline-step"
        data-step-id={step.id}
        data-step-kind={step.kind}
        data-rolled-back={rolledBack}
      >
        <Icon className="h-3.5 w-3.5" />
        {step.count > 1 && (
          <span className="absolute -right-1.5 -top-1.5 min-w-[14px] rounded-full bg-slate-700 px-0.5 text-center text-[9px] font-semibold leading-[14px] text-white">
            {step.count > 99 ? "99+" : step.count}
          </span>
        )}
      </button>
    </div>
  );
}

/** One lane of groups above the steps: a bar per run of steps that share a group. */
function GroupLane({
  kind,
  top,
  spans,
  groupsById,
  projectId,
  sessionGroups,
}: {
  kind: "session" | "domain" | "session-group";
  top: number;
  spans: ReturnType<typeof timelineSpans>;
  groupsById: Map<number, TimelineGroup>;
  projectId: number;
  /** For the lane of sessions: the groups a session can be put in. */
  sessionGroups?: TimelineGroup[];
}) {
  return (
    <>
      {spans.map((span, index) => {
        const group = span.groupId !== null ? groupsById.get(span.groupId) : undefined;
        if (!group) return null;
        const style = {
          top,
          // One slot is taken by the start marker before the first step.
          left: (span.start + 1) * SLOT + 1,
          width: (span.end - span.start + 1) * SLOT - 2,
          ...(kind === "domain" && group.color ? { backgroundColor: `${group.color}33`, borderColor: group.color } : {}),
        };
        return (
          <GroupEditor key={`${group.id}-${span.start}`} projectId={projectId} group={group} sessionGroups={sessionGroups}>
            <button
              type="button"
              className={cn(
                "absolute flex h-4 items-center overflow-hidden rounded-sm border px-1 text-left text-[10px] font-medium leading-none hover:brightness-95",
                kind === "session"
                  ? index % 2 === 0
                    ? "border-slate-300 bg-slate-200 text-slate-700"
                    : "border-slate-300 bg-slate-100 text-slate-700"
                  : kind === "session-group"
                    ? "border-slate-600 bg-slate-600 text-white"
                    : "border-slate-300 bg-slate-100 text-slate-800",
              )}
              style={style}
              title={`${kind === "domain" ? "Domain phase" : kind === "session" ? "Session" : "Session group"}: ${group.name}`}
              data-testid={`timeline-${kind}-group`}
              data-group-id={group.id}
            >
              <span className="truncate">{group.name}</span>
            </button>
          </GroupEditor>
        );
      })}
    </>
  );
}
