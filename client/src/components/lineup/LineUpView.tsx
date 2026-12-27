import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ExternalLink, RotateCcw } from "lucide-react";
import {
  axesOf,
  calculate,
  CALENDAR,
  effectsOf,
  emptyOn,
  keyOf,
  movedBy,
  placesOn,
  relationsOf,
  roundStep,
  runsOf,
  unpackGraph,
  type Changes,
  type LineUpModel,
  type Place,
  type Relation,
  type Shown,
} from "@shared/line-up";
import type { Project } from "@shared/schema";
import { ProjectSymbolsProvider } from "@/components/symbols/ProjectSymbols";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { useProjects } from "@/hooks/use-projects";
import { apiRequest } from "@/lib/queryClient";
import { LineUpStage, type StageElement } from "./LineUpStage";
import {
  arrangeAsDrawn,
  arrangeInLanes,
  arrangeOnTwo,
  AXIS_HEIGHT,
  axisStart,
  scaleFor,
  someoneWaits,
  spreadsWide,
  toPixel,
  toValue,
  WAITING_BELOW,
  type Arrangement,
  type Scale,
  type Sheet,
  type Standee,
} from "./layout";
import { axisLabel, count, pointText, reasonText, runText, valueText } from "./words";

/*
 * Experiment: "Line them up" (shared/line-up.ts). The elements leave the
 * place they were drawn at and go to where a date or a number puts them.
 * Dragging one there changes the value behind it, and the model is worked
 * out again in the browser. Nothing is saved.
 */

const NO_PROJECTS: Project[] = [];
const NONE = new Map<string, Place>();
const SUGGESTED = 5;
const SHOWN_EFFECTS = 8;

export function LineUpView({ project }: { project: Project }) {
  const { userId } = useAuth();
  const { data: projects } = useProjects(userId);
  const { data: model, isError } = useQuery<LineUpModel>({
    queryKey: ["line-up", project.id],
    queryFn: async () => (await apiRequest("GET", `/api/projects/${project.id}/line-up`)).json(),
  });
  return (
    <ProjectSymbolsProvider project={project} projects={projects ?? NO_PROJECTS} canEdit={false} onSave={async () => undefined}>
      <div className="flex h-screen flex-col bg-background text-fg" data-testid="page-line-up">
        <header className="flex items-center gap-2 border-b border-border px-4 py-2">
          <Button asChild variant="ghost" size="sm" className="gap-1.5">
            <Link href={`/project/${project.id}`}>
              <ArrowLeft className="h-4 w-4" /> Back to the model
            </Link>
          </Button>
          <h1 className="truncate text-sm font-semibold">Line them up: {project.name}</h1>
          <span className="rounded-full border border-border px-2 py-0.5 text-[11px] uppercase tracking-wide text-muted-foreground">Experiment</span>
          <span className="ml-auto text-xs text-muted-foreground">Nothing here changes the saved model.</span>
        </header>
        {model ? <LinedUp key={project.id} model={model} projectId={project.id} /> : <p className="py-24 text-center text-sm text-muted-foreground">{isError ? "The model could not be read." : "Reading the model…"}</p>}
      </div>
    </ProjectSymbolsProvider>
  );
}

/** The size of an element on the page, followed while it changes. */
function useSize() {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const observer = useRef<ResizeObserver | null>(null);
  const ref = useCallback((node: HTMLElement | null) => {
    observer.current?.disconnect();
    if (!node) return;
    observer.current = new ResizeObserver(([entry]) => setSize({ width: Math.floor(entry.contentRect.width), height: Math.floor(entry.contentRect.height) }));
    observer.current.observe(node);
  }, []);
  return { ref, ...size };
}

const selectClass = "h-8 w-full rounded-md border border-input bg-background px-2 text-sm";
const TYPE_LANES = "lanes:type";

/** The List attributes that make lanes: at least two different values. */
function listLanes(shown: Shown): string[] {
  const values = new Map<string, Set<string>>();
  shown.forEach((attributes) => attributes.forEach(({ name, type, value }) => type === "list" && value && values.set(name, (values.get(name) ?? new Set()).add(value))));
  return Array.from(values).flatMap(([name, found]) => (found.size > 1 ? [name] : []));
}

function LinedUp({ model, projectId }: { model: LineUpModel; projectId: number }) {
  const graph = useMemo(() => unpackGraph(model.graph), [model]);
  const relations = useMemo(() => relationsOf(graph), [graph]);
  const saved = useMemo(() => calculate(graph, model.scopes, {}), [graph, model]);
  const axes = useMemo(() => axesOf(graph.elements, saved.shown), [graph, saved]);
  const lists = useMemo(() => listLanes(saved.shown), [saved]);
  const elements = useMemo(
    () => new Map(graph.elements.map(({ id, name, type }): [string, StageElement] => [id, { id, name: name.trim() || "an unnamed element", type: type || "Element", icon: model.looks[id]?.icon, color: model.looks[id]?.color }])),
    [graph, model],
  );

  const [axisId, setAxisId] = useState<string | null>(null);
  const [upId, setUpId] = useState(TYPE_LANES);
  const [borrow, setBorrow] = useState(true);
  const [log, setLog] = useState<boolean | null>(null);
  const [changes, setChanges] = useState<Changes>({});
  const [held, setHeld] = useState<Changes | null>(null);
  const [frozen, setFrozen] = useState<{ x: Scale; y: Scale | null; lanes: Arrangement["lanes"] } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [onlyName, setOnlyName] = useState<string | null>(null);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const { ref: frame, width, height } = useSize();

  const axis = axes.find(({ id }) => id === axisId) ?? null;
  const upAxis = axes.find(({ id }) => id === upId) ?? null;
  const laneList = upId.startsWith("list:") ? upId.slice(5) : null;

  const all = useMemo(() => (Object.keys(changes).length === 0 ? saved : calculate(graph, model.scopes, changes)), [changes, graph, model, saved]);
  // While something is dragged, only what the axes read is worked out.
  const shown = useMemo(() => {
    if (!held) return all.shown;
    const read = axis?.id === CALENDAR ? undefined : new Set([axis?.name, upAxis?.name, laneList].map((name) => (name ?? "").toLowerCase()));
    return calculate(graph, [], { ...changes, ...held }, read).shown;
  }, [all, axis, changes, graph, held, laneList, upAxis]);

  const places = useMemo(() => (axis ? placesOn(axis, shown, relations, borrow && !upAxis) : NONE), [axis, borrow, relations, shown, upAxis]);
  const savedPlaces = useMemo(() => (axis ? placesOn(axis, saved.shown, relations, false) : NONE), [axis, relations, saved]);
  const heights = useMemo(() => (upAxis ? placesOn(upAxis, shown, relations, false) : NONE), [relations, shown, upAxis]);
  const savedHeights = useMemo(() => (upAxis ? placesOn(upAxis, saved.shown, relations, false) : NONE), [relations, saved, upAxis]);
  const runs = useMemo(() => (axis ? runsOf(relations, places) : []), [axis, places, relations]);
  const empties = useMemo(() => (axis ? emptyOn(axis, shown) : []), [axis, shown]);
  const effects = useMemo(() => effectsOf(saved, all), [all, saved]);

  const standees = useMemo(
    () =>
      graph.elements.map((element): Standee => {
        const { name, type } = elements.get(element.id)!;
        const lane = laneList ? (shown.get(element.id)?.find((attribute) => attribute.type === "list" && attribute.name === laneList)?.value || `(no ${laneList})`) : type;
        return { id: element.id, name, type, lane };
      }),
    [elements, graph, laneList, shown],
  );

  const pointsOf = (found: ReadonlyMap<string, Place>) => Array.from(found.values()).flatMap(({ from, to }) => [from, to]);
  const wide = axis !== null && !axis.date && spreadsWide(pointsOf(savedPlaces));
  const onLog = wide && log !== false;

  const picture = useMemo((): { arrangement: Arrangement; sheets: Sheet[] | null } => {
    const none = { spots: new Map(), piles: [], lanes: [], x: null, y: null, waiting: null };
    if (width < 200 || height < 200) return { arrangement: none, sheets: null };
    if (!axis) {
      const { spots, sheets } = arrangeAsDrawn(width, height, model.views, model.looks);
      return { arrangement: { ...none, spots }, sheets };
    }
    const values = [...pointsOf(savedPlaces), ...pointsOf(places)];
    if (upAxis) {
      const x = frozen?.x ?? scaleFor(values, onLog, axisStart(false), width - 24);
      const levels = [...pointsOf(savedHeights), ...pointsOf(heights)];
      const y = frozen?.y ?? scaleFor(levels, !upAxis.date && spreadsWide(pointsOf(savedHeights)), height - AXIS_HEIGHT - WAITING_BELOW, 30);
      return { arrangement: arrangeOnTwo({ width, height: height - WAITING_BELOW, standees, places, heights, x, y }), sheets: null };
    }
    const x = frozen?.x ?? scaleFor(values, onLog, axisStart(someoneWaits(standees, places)), width - 24);
    return { arrangement: arrangeInLanes({ width, height, standees, places, x, open }), sheets: null };
  }, [axis, frozen, height, heights, model, onLog, open, places, savedHeights, savedPlaces, standees, upAxis, width]);
  const { arrangement, sheets } = picture;

  const against = useMemo(() => new Set<Relation>(runs.flatMap((run) => run.against)), [runs]);

  const entered = useCallback(
    (id: string) => {
      const list = laneList ? shown.get(id)?.some(({ type, name }) => type === "list" && name === laneList) : false;
      return list || [places, heights].some((found) => found.get(id)?.by.some(({ calculated }) => !calculated));
    },
    [heights, laneList, places, shown],
  );

  // Where the dragged elements stood when they were picked up: every move is counted from there.
  const pickedUp = useRef<{ places: ReadonlyMap<string, Place>; heights: ReadonlyMap<string, Place>; shown: Shown } | null>(null);
  const drag = (ids: string[], { dx, dy, y }: { dx: number; dy: number; y: number }, done: boolean) => {
    if (!axis || !arrangement.x) return;
    pickedUp.current ??= { places, heights, shown };
    const from = pickedUp.current;
    const scales = frozen ?? { x: arrangement.x, y: arrangement.y, lanes: arrangement.lanes };
    if (!frozen) setFrozen(scales);
    const next: Changes = {};
    const along = (found: ReadonlyMap<string, Place>, scale: Scale, by: number) => {
      for (const id of ids) {
        const place = found.get(id);
        if (!place) continue;
        const delta = toValue(scale, toPixel(scale, place.from) + by) - place.from;
        const step = scale.log ? roundStep(place.from, 20) : roundStep(scale.high - scale.low, 200);
        Object.assign(next, movedBy(id, place, delta, step) ?? {});
      }
    };
    along(from.places, scales.x, dx);
    if (scales.y) along(from.heights, scales.y, dy);
    const lane = laneList ? scales.lanes.find(({ top, height: tall }) => y >= top - 5 && y <= top + tall + 5) : undefined;
    if (lane && Math.abs(dy) > 14) {
      for (const id of ids) {
        const attribute = from.shown.get(id)?.find(({ type, name }) => type === "list" && name === laneList);
        const offered = attribute?.options ?? standees.map((standee) => standee.lane);
        if (attribute && offered.includes(lane.name)) next[keyOf(id, attribute.id)] = lane.name;
      }
    }
    if (!done) return setHeld(next);
    setHeld(null);
    setFrozen(null);
    pickedUp.current = null;
    // What is back at its saved value is no change.
    const kept = Object.entries({ ...changes, ...next }).filter(([key, value]) => valueOf(saved.shown, key)?.value !== value);
    setChanges(Object.fromEntries(kept));
    setSelected(ids[0]);
  };

  const ghosts = useMemo(() => {
    const { x, y } = arrangement;
    if (!x || (Object.keys(changes).length === 0 && !held)) return [];
    return graph.elements.flatMap(({ id }) => {
      const [was, is] = [savedPlaces.get(id), places.get(id)];
      const [low, high] = [savedHeights.get(id), heights.get(id)];
      if (!was || !is || is.by.length === 0) return [];
      const spot = arrangement.spots.get(id);
      if (!spot || spot.pile || spot.standing !== "own") return [];
      const across = toPixel(x, was.from);
      const up = y && low && high ? toPixel(y, low.from) : null;
      return Math.abs(across - spot.x) > 1.5 || (up !== null && Math.abs(up - spot.y) > 1.5) ? [{ id, x: across, y: up }] : [];
    });
  }, [arrangement, changes, graph, heights, held, places, savedHeights, savedPlaces]);

  // Escape lets go of what is picked.
  useEffect(() => {
    const letGo = (event: KeyboardEvent) => event.key === "Escape" && (setSelected(null), setOnlyName(null));
    window.addEventListener("keydown", letGo);
    return () => window.removeEventListener("keydown", letGo);
  }, []);

  const choose = (id: string | null) => {
    setAxisId(id);
    setLog(null);
    setOnlyName(null);
    setOpen(new Set());
    if (id === upId) setUpId(TYPE_LANES);
  };
  const nameOf = (id: string) => elements.get(id)?.name ?? "";
  const pile = arrangement.piles.find(({ id }) => id === selected);
  const picked = pile ? null : (elements.get(selected ?? "") ?? null);
  const changed = Object.keys(changes);

  return (
    <div className="flex min-h-0 flex-1">
      <aside className="w-[340px] shrink-0 space-y-5 overflow-y-auto border-r border-border p-4 text-sm">
        <section className="space-y-2">
          <label className="block font-semibold" htmlFor="line-up-axis">
            From left to right
          </label>
          <select id="line-up-axis" className={selectClass} value={axisId ?? ""} onChange={(event) => choose(event.target.value || null)} data-testid="select-axis">
            <option value="">as drawn: a place means nothing</option>
            {axes.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {axisLabel(entry)}: {entry.elements}
              </option>
            ))}
          </select>
          {!axis ? (
            <>
              <p className="text-muted-foreground">
                {axes.length === 0 ? "No date or number has different values on at least three elements, so there is nothing to line up by." : "In a diagram an element stands where there was room. Give its place a meaning:"}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {axes.slice(0, SUGGESTED).map((entry) => (
                  <Button key={entry.id} size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => choose(entry.id)} data-testid="button-suggested-axis">
                    {axisLabel(entry)}
                  </Button>
                ))}
              </div>
            </>
          ) : (
            <>
              <label className="block pt-1 font-semibold" htmlFor="line-up-lanes">
                From top to bottom
              </label>
              <select id="line-up-lanes" className={selectClass} value={upId} onChange={(event) => setUpId(event.target.value)} data-testid="select-lanes">
                <option value={TYPE_LANES}>one lane for each type</option>
                {lists.map((name) => (
                  <option key={name} value={`list:${name}`}>
                    one lane for each {name}
                  </option>
                ))}
                {axes.filter(({ id }) => id !== axisId && id !== CALENDAR).map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {axisLabel(entry)}: {entry.elements}
                  </option>
                ))}
              </select>
              {!upAxis ? (
                <label className="flex items-start gap-2 text-xs text-muted-foreground">
                  <input type="checkbox" className="mt-0.5" checked={borrow} onChange={(event) => setBorrow(event.target.checked)} />
                  Who has no value stands between the elements it is related to (dashed)
                </label>
              ) : null}
              {wide ? (
                <label className="flex items-start gap-2 text-xs text-muted-foreground">
                  <input type="checkbox" className="mt-0.5" checked={onLog} onChange={(event) => setLog(event.target.checked)} />
                  Each step is ten times the last (values are far apart)
                </label>
              ) : null}
            </>
          )}
        </section>

        {axis && (changed.length > 0 || held) ? (
          <section className="space-y-2 rounded-md border border-primary/40 bg-accent-subtle/40 p-3" data-testid="section-changes">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold">You moved</h2>
              <Button variant="ghost" size="sm" className="h-6 gap-1 px-1.5 text-xs" onClick={() => setChanges({})} data-testid="button-put-back">
                <RotateCcw className="h-3 w-3" /> Put back
              </Button>
            </div>
            <ul className="space-y-1">
              {Object.entries({ ...changes, ...held }).slice(0, 6).map(([key, value]) => {
                const before = valueOf(saved.shown, key);
                return before ? (
                  <li key={key}>
                    {before.name} of <strong>{nameOf(key.split("\t")[0])}</strong>: {valueText(before.value, "")} → {valueText(value, before.unit)}
                  </li>
                ) : null;
              })}
              {changed.length > 6 ? <li className="text-muted-foreground">and {changed.length - 6} more</li> : null}
            </ul>
            {!held ? (
              <>
                {effects.starts.map(({ rule, elementId }) => (
                  <p key={`+${rule}${elementId}`} className="text-destructive">
                    New issue: {rule} ({nameOf(elementId)})
                  </p>
                ))}
                {effects.stops.map(({ rule, elementId }) => (
                  <p key={`-${rule}${elementId}`} className="text-muted-foreground">
                    No longer an issue: {rule} ({nameOf(elementId)})
                  </p>
                ))}
                {effects.moved.length > 0 ? (
                  <ul className="space-y-1 text-xs" data-testid="list-effects">
                    {effects.moved.slice(0, SHOWN_EFFECTS).map((effect) => (
                      <li key={`${effect.elementId}${effect.name}`}>
                        {effect.name} of {nameOf(effect.elementId)}: {valueText(effect.before, "")} → <strong>{valueText(effect.after, effect.unit)}</strong>
                      </li>
                    ))}
                    {effects.moved.length > SHOWN_EFFECTS ? <li className="text-muted-foreground">and {effects.moved.length - SHOWN_EFFECTS} more</li> : null}
                  </ul>
                ) : (
                  <p className="text-xs text-muted-foreground">Nothing else in the model takes notice.</p>
                )}
              </>
            ) : null}
          </section>
        ) : null}

        {picked || pile ? (
          <section className="space-y-1.5" data-testid="section-picked">
            <h2 className="font-semibold">{picked?.name ?? `${pile!.members.length} × ${pile!.type}`}</h2>
            {picked ? (
              <Picked element={picked} place={places.get(picked.id)} height={heights.get(picked.id)} date={axis?.date ?? false} unit={axis?.unit ?? ""} nameOf={nameOf} movable={entered(picked.id)} onAxis={axis !== null} />
            ) : (
              <>
                <p className="text-xs text-muted-foreground">{pile!.members.map(nameOf).slice(0, 30).join(", ")}{pile!.members.length > 30 ? "…" : ""}</p>
                {pile!.standing !== "none" || pile!.id.includes("\tnone") ? (
                  <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setOpen(new Set([...Array.from(open), pile!.id]))}>
                    Show them one by one
                  </Button>
                ) : null}
              </>
            )}
            {picked && model.looks[picked.id] ? (
              <Link href={`/project/${projectId}/view/${model.looks[picked.id].viewId}`} className="inline-flex items-center gap-1 text-xs text-accent-text hover:underline">
                <ExternalLink className="h-3 w-3" /> Open its diagram
              </Link>
            ) : null}
          </section>
        ) : null}

        {axis && runs.length > 0 ? (
          <section className="space-y-1.5" data-testid="section-runs">
            <h2 className="font-semibold">Which way the relationships run</h2>
            <ul className="-mx-1.5 space-y-0.5">
              {runs.map((run) => (
                <li key={run.id}>
                  <button
                    type="button"
                    className={`w-full rounded px-1.5 py-1 text-left hover:bg-fg/5 ${onlyName === run.name ? "bg-fg/10" : ""}`}
                    aria-pressed={onlyName === run.name}
                    onClick={() => setOnlyName(onlyName === run.name ? null : run.name)}
                    data-testid="button-run"
                  >
                    “{run.name || "no name"}” {runText(run, axis.date)}
                    {run.compares[0] !== run.compares[1] ? (
                      <span className="block text-xs text-muted-foreground">
                        compared: {run.compares[0]} → {run.compares[1]}
                      </span>
                    ) : null}
                  </button>
                  {run.against.slice(0, 6).map(({ source, target }) => (
                    <button key={`${source}${target}`} type="button" className="block w-full rounded px-1.5 py-0.5 pl-4 text-left text-xs text-destructive hover:bg-fg/5" onClick={() => setSelected(source)} data-testid="button-against">
                      not here: {nameOf(source)} → {nameOf(target)}
                    </button>
                  ))}
                  {run.against.length > 6 ? <p className="pl-4 text-xs text-muted-foreground">and {run.against.length - 6} more</p> : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {axis && empties.length > 0 ? (
          <section className="space-y-1" data-testid="section-empty">
            <h2 className="font-semibold">
              {count(empties.length, "element")} without {axis.name}
            </h2>
            <p className="text-xs text-muted-foreground">
              {empties.slice(0, 12).map(nameOf).join(", ")}
              {empties.length > 12 ? " …" : ""}
            </p>
          </section>
        ) : null}

        {axis ? (
          <p className="border-t border-border pt-3 text-xs text-muted-foreground">
            Drag an element along the axis to see what follows. {Array.from(savedPlaces.values()).every(({ by }) => by.every(({ calculated }) => calculated)) ? "Here every value is calculated, so nobody can be dragged." : "Those with a calculated value cannot be dragged."} Double-click a pile to open it.
          </p>
        ) : null}
      </aside>
      <main ref={frame} className="min-w-0 flex-1 overflow-hidden">
        {width >= 200 && height >= 200 ? (
          <LineUpStage
            width={width}
            height={height}
            elements={elements}
            arrangement={arrangement}
            sheets={sheets}
            relations={relations}
            dates={{ x: axis?.date ?? false, y: upAxis?.date ?? false }}
            axisName={{ x: axis ? (axis.id === CALENDAR ? "time" : axisLabel(axis)) : "", y: upAxis ? axisLabel(upAxis) : "" }}
            against={against}
            onlyName={onlyName}
            selected={selected}
            ghosts={ghosts}
            canDrag={entered}
            dragging={held !== null}
            onSelect={setSelected}
            onDrag={drag}
            onOpenPile={(id) => setOpen(new Set([...Array.from(open), id]))}
          />
        ) : null}
      </main>
    </div>
  );
}

const valueOf = (shown: Shown, key: string) => {
  const [elementId, attributeId] = key.split("\t");
  return shown.get(elementId)?.find(({ id }) => id === attributeId);
};

interface PickedProps {
  element: StageElement;
  place?: Place;
  height?: Place;
  date: boolean;
  unit: string;
  nameOf: (id: string) => string;
  movable: boolean;
  onAxis: boolean;
}

/** Why an element stands where it stands. */
function Picked({ element, place, height, date, unit, nameOf, movable, onAxis }: PickedProps) {
  const reasons = [...(place?.by ?? []), ...(height?.by ?? [])];
  return (
    <div className="space-y-1 text-xs">
      <p className="text-muted-foreground">{element.type}</p>
      {!onAxis ? null : reasons.length > 0 ? (
        <>
          {reasons.map((attribute) => (
            <p key={attribute.id}>
              {reasonText(attribute)}
              {attribute.calculated ? <span className="text-muted-foreground"> (calculated)</span> : null}
            </p>
          ))}
          {!movable ? <p className="text-muted-foreground">It is calculated, so it moves when what stands behind it moves.</p> : null}
        </>
      ) : place ? (
        <p>
          No value of its own. It is related to {place.between.slice(0, 4).map(nameOf).join(", ")}
          {place.between.length > 4 ? ` and ${place.between.length - 4} more` : ""}, so it belongs {place.from === place.to ? `at ${pointText(place.from, date, unit)}` : `between ${pointText(place.from, date, unit)} and ${pointText(place.to, date, unit)}`}.
        </p>
      ) : (
        <p>No value here, and nothing it is related to has one.</p>
      )}
    </div>
  );
}
