import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { useQueries, useQuery } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  ClipboardCopy,
  Hash,
  LayoutDashboard,
  MapPin,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Route as RouteIcon,
  StickyNote,
  Trash2,
  X,
} from "lucide-react";
import { api } from "@shared/routes";
import type { Project, ProjectType } from "@shared/schema";
import type { MetamodelSetup } from "@shared/metamodel-setup";
import { draftTour, elementStop, tourAsText, type TourInput, type TourLength, type TourStop, type TourStopKind } from "@shared/model-tour";
import { apiCall } from "@/lib/api-client";
import { useAuth } from "@/hooks/use-auth";
import { useProjects } from "@/hooks/use-projects";
import { useViews } from "@/hooks/use-views";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { TourStage } from "./TourStage";

/*
 * Experiment: a guided tour that the model drafts of itself
 * (shared/model-tour.ts). The stops on the left, the picture of the selected
 * stop in the middle, its words below. Play shows one stop after the other,
 * full window, the way one would present a model to a room.
 */

interface Kept {
  length: TourLength;
  stops: TourStop[];
  /** The stops were changed by hand: drafting again would lose that. */
  edited: boolean;
}

const keptKey = (projectId: number) => `symlit:model-tour:${projectId}`;

function readKept(projectId: number): Kept | null {
  try {
    const raw = window.localStorage.getItem(keptKey(projectId));
    const kept = raw ? (JSON.parse(raw) as Kept) : null;
    return kept && Array.isArray(kept.stops) && kept.stops.length > 0 ? kept : null;
  } catch {
    return null;
  }
}

const KIND_ICON: Record<TourStopKind, typeof MapPin> = {
  opening: LayoutDashboard,
  diagram: LayoutDashboard,
  element: MapPin,
  path: RouteIcon,
  number: Hash,
  issue: CircleAlert,
  closing: Check,
  note: StickyNote,
};

const LENGTHS: Array<{ value: TourLength; label: string; hint: string }> = [
  { value: "short", label: "Short", hint: "The diagrams, one stop each" },
  { value: "medium", label: "Medium", hint: "Each diagram, its most connected element, a path, a total, three open issues" },
  { value: "long", label: "Long", hint: "Three elements per diagram and six open issues" },
];

/** How long a stop stays when the tour plays by itself: time to read it. */
const readingTime = (stop: TourStop) => 2500 + (stop.title.length + stop.text.length) * 45;

export function ModelTour({ project }: { project: Project }) {
  const projectId = project.id;
  const { userId } = useAuth();
  const { data: allProjects } = useProjects(userId);
  const { data: allViews } = useViews(projectId);
  const views = useMemo(() => (allViews ?? []).filter((view) => view.viewType !== "pattern"), [allViews]);

  const flows = useQueries({
    queries: views.map((view) => ({
      queryKey: [api.flow.get.path, view.id],
      queryFn: async () => apiCall(api.flow.get, { params: { viewId: view.id }, allowNotFound: true }),
    })),
  });
  // What the formulas work out to: the project's graph, which the editor asks for too.
  const graph = useQuery({
    queryKey: [api.projects.graph.path, projectId],
    queryFn: async () => apiCall(api.projects.graph, { params: { id: projectId } }),
  });
  const validation = useQuery({
    queryKey: ["model-tour-validate", projectId],
    queryFn: async () => apiCall(api.projects.validate, { params: { id: projectId } }),
  });

  const referencedMetamodels = useMemo(() => {
    const ids = (project.referencedMetamodels as number[] | null) ?? [];
    return (allProjects ?? [])
      .filter((candidate) => ids.includes(candidate.id))
      .map((candidate) => ({ id: candidate.id, name: candidate.name, metamodelSetup: candidate.metamodelSetup as MetamodelSetup | null }));
  }, [allProjects, project.referencedMetamodels]);

  const flowsReady = allViews !== undefined && flows.every((flow) => !flow.isPending);
  const ready = flowsReady && !graph.isPending && !validation.isPending && allProjects !== undefined;
  const flowData = flows.map((flow) => flow.data);
  const flowSignature = flows.map((flow) => flow.dataUpdatedAt).join("|");
  const model = useMemo<Omit<TourInput, "length"> | null>(() => {
    if (!ready || !graph.data) return null;
    return {
      projectName: project.name,
      description: project.description,
      metamodels: referencedMetamodels.map((metamodel) => metamodel.name),
      diagrams: views.map((view, position) => ({
        id: view.id,
        name: view.name,
        description: view.description,
        elementIds: (flowData[position]?.nodes ?? []).map((node) => node.id),
      })),
      elements: graph.data.elements.map((element) => ({ ...element, attributes: element.attributes as unknown as TourInput["elements"][number]["attributes"] })),
      relationships: graph.data.relationships,
      issues: (validation.data?.issues ?? []).filter((issue) => issue.type === "node"),
    };
    // flowData is new on every render; its signature says when it changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, graph.data, validation.data, project.name, project.description, referencedMetamodels, views, flowSignature]);

  const [kept, setKept] = useState<Kept | null>(() => readKept(projectId));
  const [current, setCurrent] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [auto, setAuto] = useState(false);
  /** The length asked for while the stops hold changes made by hand: drafting waits for a yes. */
  const [confirmDraft, setConfirmDraft] = useState<TourLength | null>(null);
  const [copied, setCopied] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);

  // No tour kept for this model yet: the model drafts one.
  useEffect(() => {
    if (kept || !model) return;
    setKept({ length: "medium", stops: draftTour({ ...model, length: "medium" }), edited: false });
  }, [kept, model]);
  useEffect(() => {
    if (!kept) return;
    try {
      window.localStorage.setItem(keptKey(projectId), JSON.stringify(kept));
    } catch {
      // A tour that cannot be kept is still on the page.
    }
  }, [kept, projectId]);

  const stops = useMemo(() => {
    // A stop whose diagram is gone has no picture: it is left out.
    const known = new Set(views.map((view) => view.id));
    return (kept?.stops ?? []).filter((stop) => known.has(stop.viewId));
  }, [kept, views]);
  const position = Math.min(current, Math.max(0, stops.length - 1));
  const stop = stops[position] as TourStop | undefined;
  const viewName = useMemo(() => new Map(views.map((view) => [view.id, view.name])), [views]);

  const change = (next: TourStop[]) => setKept((before) => (before ? { ...before, stops: next, edited: true } : before));
  const draft = (length: TourLength) => {
    if (!model) return;
    setKept({ length, stops: draftTour({ ...model, length }), edited: false });
    setCurrent(0);
    setConfirmDraft(null);
    setPicked(null);
  };
  const edit = (patch: Partial<TourStop>) => {
    if (!stop) return;
    change(stops.map((candidate) => (candidate.id === stop.id ? { ...candidate, ...patch } : candidate)));
  };
  const move = (from: number, by: number) => {
    const to = from + by;
    if (to < 0 || to >= stops.length) return;
    const next = [...stops];
    [next[from], next[to]] = [next[to], next[from]];
    change(next);
    setCurrent(to);
  };
  const remove = (at: number) => {
    change(stops.filter((_, index) => index !== at));
    setCurrent(Math.max(0, at >= stops.length - 1 ? at - 1 : at));
  };
  const insertAfterCurrent = (added: TourStop) => {
    const unique = { ...added, id: `${added.id}:${Date.now()}` };
    change([...stops.slice(0, position + 1), unique, ...stops.slice(position + 1)]);
    setCurrent(position + 1);
    setPicked(null);
  };

  const go = useCallback(
    (by: number) => setCurrent((before) => Math.max(0, Math.min(stops.length - 1, Math.min(before, stops.length - 1) + by))),
    [stops.length],
  );
  useEffect(() => {
    if (!playing) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "ArrowRight" || event.key === " " || event.key === "PageDown") {
        event.preventDefault();
        go(1);
      } else if (event.key === "ArrowLeft" || event.key === "PageUp") {
        event.preventDefault();
        go(-1);
      } else if (event.key === "Escape") {
        setPlaying(false);
        setAuto(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, playing]);
  useEffect(() => {
    if (!playing || !auto || !stop) return;
    if (position >= stops.length - 1) {
      setAuto(false);
      return;
    }
    const timer = window.setTimeout(() => go(1), readingTime(stop));
    return () => window.clearTimeout(timer);
  }, [auto, go, playing, position, stop, stops.length]);

  // The caption lies over the picture while playing: the picture keeps that much clear.
  const caption = useRef<HTMLDivElement>(null);
  const [captionHeight, setCaptionHeight] = useState(0);
  useEffect(() => {
    const element = caption.current;
    if (!playing || !element) {
      setCaptionHeight(0);
      return;
    }
    const observer = new ResizeObserver(() => setCaptionHeight(Math.round(element.getBoundingClientRect().height)));
    observer.observe(element);
    return () => observer.disconnect();
  }, [playing, stop?.id]);

  const copyText = async () => {
    try {
      await navigator.clipboard.writeText(`# ${project.name}\n\n${tourAsText(stops, viewName)}`);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const pickedName = picked ? model?.elements.find((element) => element.id === picked)?.name : undefined;
  const failed = graph.isError || validation.isError;

  const stage = stop ? (
    <TourStage
      projectId={projectId}
      projectType={project.projectType as ProjectType}
      metamodelSetup={project.projectType === "metamodel" ? (project.metamodelSetup as MetamodelSetup | null) : null}
      referencedMetamodels={referencedMetamodels}
      viewId={stop.viewId}
      stopId={stop.id}
      focus={stop.focus}
      main={stop.main}
      clearBottom={playing ? captionHeight + 24 : 0}
      onElementClick={playing ? undefined : setPicked}
    />
  ) : null;

  if (playing && stop) {
    return (
      <div className="fixed inset-0 z-50 bg-slate-100" data-testid="tour-playing">
        {stage}
        <div className="pointer-events-none absolute left-4 top-4 rounded-full border border-border bg-card/90 px-3 py-1 text-xs font-medium text-muted-foreground shadow-sm">
          {project.name} · {viewName.get(stop.viewId)}
        </div>
        <Button
          variant="outline"
          size="sm"
          className="absolute right-4 top-4 gap-1.5 bg-card"
          onClick={() => {
            setPlaying(false);
            setAuto(false);
          }}
          data-testid="button-tour-leave"
        >
          <X className="h-4 w-4" /> Leave
        </Button>
        <div ref={caption} className="absolute inset-x-0 bottom-6 mx-auto w-[min(92%,56rem)] overflow-hidden rounded-2xl border border-border bg-card/95 shadow-xl backdrop-blur">
          <div className="h-1 bg-fg/10">
            <div className="h-1 bg-accent-text transition-all duration-500" style={{ width: `${((position + 1) / stops.length) * 100}%` }} />
          </div>
          <div className="px-7 pb-4 pt-5">
            <h2 className="text-2xl font-semibold tracking-tight" data-testid="text-tour-title">
              {stop.title}
            </h2>
            <p className="mt-2 text-lg leading-relaxed text-fg/80" data-testid="text-tour-caption">
              {stop.text}
            </p>
            <div className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
              <span className="tabular-nums">
                {position + 1} / {stops.length}
              </span>
              <span className="flex-1" />
              <Button variant="ghost" size="sm" className="gap-1.5" onClick={() => setAuto((before) => !before)} data-testid="button-tour-auto">
                {auto ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                {auto ? "Pause" : "Play by itself"}
              </Button>
              <Button variant="outline" size="sm" onClick={() => go(-1)} disabled={position === 0} aria-label="Previous stop" data-testid="button-tour-previous">
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <Button size="sm" onClick={() => go(1)} disabled={position >= stops.length - 1} aria-label="Next stop" data-testid="button-tour-next">
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col bg-background text-fg" data-testid="page-model-tour">
      <header className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
        <Button asChild variant="ghost" size="sm" className="gap-1.5">
          <Link href={`/project/${projectId}`}>
            <ArrowLeft className="h-4 w-4" /> Back to the model
          </Link>
        </Button>
        <h1 className="min-w-0 truncate text-base font-semibold">Tour of {project.name}</h1>
        <span className="rounded-full border border-border px-2 py-0.5 text-[11px] uppercase tracking-wide text-muted-foreground">Experiment</span>
        <span className="flex-1" />
        <div className="flex overflow-hidden rounded-md border border-border" role="group" aria-label="How much the drafted tour tells">
          {LENGTHS.map((length) => (
            <button
              key={length.value}
              type="button"
              title={length.hint}
              className={`px-2.5 py-1 text-xs ${kept?.length === length.value ? "bg-fg/10 font-semibold" : "text-muted-foreground hover:bg-fg/5"}`}
              onClick={() => (kept?.edited ? setConfirmDraft(length.value) : draft(length.value))}
              disabled={!model}
              data-testid={`button-tour-length-${length.value}`}
            >
              {length.label}
            </button>
          ))}
        </div>
        {confirmDraft ? (
          <Button variant="destructive" size="sm" onClick={() => draft(confirmDraft)} onBlur={() => setConfirmDraft(null)} autoFocus data-testid="button-tour-draft-confirm">
            Replace my changes
          </Button>
        ) : (
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={() => (kept?.edited ? setConfirmDraft(kept.length) : draft(kept?.length ?? "medium"))}
            disabled={!model}
            title="Write the tour again from the model as it is saved now"
            data-testid="button-tour-draft"
          >
            <RefreshCw className="h-4 w-4" /> Draft again
          </Button>
        )}
        <Button variant="outline" size="sm" className="gap-1.5" onClick={() => void copyText()} disabled={stops.length === 0} data-testid="button-tour-copy">
          {copied ? <Check className="h-4 w-4" /> : <ClipboardCopy className="h-4 w-4" />}
          {copied ? "Copied" : "Copy as text"}
        </Button>
        <Button size="sm" className="gap-1.5" onClick={() => setPlaying(true)} disabled={stops.length === 0} data-testid="button-tour-play">
          <Play className="h-4 w-4" /> Play
        </Button>
      </header>

      {!kept ? (
        <div className="flex flex-1 items-center justify-center px-6 text-center text-sm text-muted-foreground" role="status">
          {failed ? "The model could not be read. Reload the page to try again." : "Reading the model…"}
        </div>
      ) : stops.length === 0 ? (
        <div className="flex flex-1 items-center justify-center px-6 text-center text-sm text-muted-foreground" data-testid="tour-empty">
          There is nothing to show yet: a tour needs a diagram with elements on it.
        </div>
      ) : (
        <div className="flex min-h-0 flex-1">
          <aside className="flex w-80 shrink-0 flex-col border-r border-border">
            <p className="border-b border-border px-3 py-2 text-xs text-muted-foreground">
              {stops.length} stops, drafted from the model{kept.edited ? " and changed by hand" : ""}. Kept in this browser.
            </p>
            <ol className="min-h-0 flex-1 overflow-y-auto" data-testid="list-tour-stops">
              {stops.map((candidate, index) => {
                const Icon = KIND_ICON[candidate.kind] ?? MapPin;
                const selected = index === position;
                const newDiagram = index === 0 || stops[index - 1].viewId !== candidate.viewId;
                return (
                  <li key={candidate.id}>
                    {newDiagram ? (
                      <div className="bg-fg/5 px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{viewName.get(candidate.viewId)}</div>
                    ) : null}
                    <div className={`group relative border-l-2 ${selected ? "border-accent-text bg-accent-text/10" : "border-transparent hover:bg-fg/5"}`}>
                      <button
                        type="button"
                        className="flex w-full gap-2 px-3 py-2 text-left"
                        onClick={() => {
                          setCurrent(index);
                          setPicked(null);
                        }}
                        data-testid={`button-tour-stop-${index}`}
                      >
                        <span className="w-5 shrink-0 pt-0.5 text-right text-xs tabular-nums text-muted-foreground">{index + 1}</span>
                        <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${candidate.kind === "issue" ? "text-destructive" : "text-muted-foreground"}`} />
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium">{candidate.title || "Untitled stop"}</span>
                          <span className="line-clamp-2 text-xs text-muted-foreground">{candidate.text}</span>
                        </span>
                      </button>
                      <div className={`absolute right-1 top-1 gap-0.5 rounded-md border border-border bg-card shadow-sm ${selected ? "flex" : "hidden group-hover:flex"}`}>
                        <button type="button" className="p-1 text-muted-foreground hover:text-fg disabled:opacity-30" onClick={() => move(index, -1)} disabled={index === 0} aria-label="Move the stop up">
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button type="button" className="p-1 text-muted-foreground hover:text-fg disabled:opacity-30" onClick={() => move(index, 1)} disabled={index === stops.length - 1} aria-label="Move the stop down">
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button type="button" className="p-1 text-muted-foreground hover:text-destructive" onClick={() => remove(index)} aria-label="Remove the stop" data-testid={`button-tour-remove-${index}`}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ol>
          </aside>

          <main className="flex min-w-0 flex-1 flex-col">
            <div className="relative min-h-0 flex-1">
              {stage}
              <div className="pointer-events-none absolute left-3 top-3 rounded-full border border-border bg-card/90 px-3 py-1 text-xs text-muted-foreground shadow-sm">
                {stop ? viewName.get(stop.viewId) : ""} · click an element to add a stop about it
              </div>
              {picked && pickedName && stop && model ? (
                <Button
                  size="sm"
                  className="absolute right-3 top-3 max-w-[50%] gap-1.5 shadow"
                  onClick={() => {
                    const added = elementStop(model, stop.viewId, picked);
                    if (added) insertAfterCurrent(added);
                  }}
                  data-testid="button-tour-add-element"
                >
                  <Plus className="h-4 w-4 shrink-0" /> <span className="truncate">Add a stop about {pickedName}</span>
                </Button>
              ) : null}
            </div>
            {stop ? (
              <div className="space-y-2 border-t border-border bg-card px-4 py-3">
                <div className="flex items-center gap-2">
                  <Input value={stop.title} onChange={(event) => edit({ title: event.target.value })} className="h-8 font-semibold" aria-label="The stop's title" data-testid="input-tour-title" />
                  <Button
                    variant="outline"
                    size="sm"
                    className="shrink-0 gap-1.5"
                    title="A stop of your own at the same place, after this one"
                    onClick={() => insertAfterCurrent({ ...stop, id: `note:${stop.viewId}`, kind: "note", title: "", text: "" })}
                    data-testid="button-tour-add-note"
                  >
                    <StickyNote className="h-4 w-4" /> Add a note here
                  </Button>
                </div>
                <Textarea
                  value={stop.text}
                  onChange={(event) => edit({ text: event.target.value })}
                  rows={3}
                  className="resize-none text-sm leading-relaxed"
                  placeholder="What to say at this stop"
                  aria-label="What to say at this stop"
                  data-testid="input-tour-text"
                />
              </div>
            ) : null}
          </main>
        </div>
      )}
    </div>
  );
}
