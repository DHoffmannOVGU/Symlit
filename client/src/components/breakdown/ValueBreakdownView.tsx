import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ChevronRight, ExternalLink, Search } from "lucide-react";
import type { Project } from "@shared/schema";
import {
  alikeSources,
  collapseChains,
  condenseBreakdown,
  findPart,
  sourcesOf,
  type BreakdownCandidate,
  type BreakdownPart,
} from "@shared/value-breakdown";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { BreakdownBands, colourOf, partTitle, sameNumberKey } from "./BreakdownBands";
import { cutBelow, formatAmount } from "./layout";

/*
 * Experiment: where a calculated number comes from (shared/value-breakdown.ts).
 * On the left the calculated numbers of the model, in the middle one of them
 * taken apart as bars and bands, on the right the entered numbers it rests on.
 * Reads the saved model and changes nothing.
 */

/** How many formulas deep the picture goes before a part has to be opened. */
const LEVELS = 4;

interface Candidates {
  project: { id: number; name: string };
  candidates: BreakdownCandidate[];
}
interface Taken {
  part: BreakdownPart | null;
  views: Record<string, number>;
}

const keyOf = (candidate: { elementId: string; attributeId: string }) => `${candidate.elementId}\u0000${candidate.attributeId}`;

const withUnit = (value: number, unit?: string) => `${formatAmount(value)}${unit ? ` ${unit}` : ""}`;

const percent = (share: number) => {
  const value = share * 100;
  return `${Math.abs(value) >= 10 ? value.toFixed(0) : value.toFixed(1)} %`;
};

export function ValueBreakdownView({ project }: { project: Project }) {
  const projectId = project.id;
  const candidates = useQuery({
    queryKey: ["value-breakdowns", projectId],
    queryFn: async (): Promise<Candidates> => (await apiRequest("GET", `/api/projects/${projectId}/breakdowns`)).json(),
  });

  const [picked, setPicked] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const all = useMemo(() => candidates.data?.candidates ?? [], [candidates.data]);
  const current = all.find((candidate) => keyOf(candidate) === picked) ?? all[0];

  const taken = useQuery({
    queryKey: ["value-breakdown", projectId, current?.elementId, current?.attributeId],
    enabled: Boolean(current),
    queryFn: async (): Promise<Taken> =>
      (
        await apiRequest(
          "GET",
          `/api/projects/${projectId}/breakdown?element=${encodeURIComponent(current!.elementId)}&attribute=${encodeURIComponent(current!.attributeId)}`,
        )
      ).json(),
  });

  // The part the picture starts from (the number itself, or a part that was opened), and the parts shown whole.
  const [opened, setOpened] = useState<string[]>([]);
  const [whole, setWhole] = useState<Set<string>>(new Set());
  const [hovered, setHovered] = useState<string | null>(null);
  const [sourceKey, setSourceKey] = useState<string | null>(null);
  useEffect(() => {
    setOpened([]);
    setWhole(new Set());
    setHovered(null);
    setSourceKey(null);
  }, [current?.elementId, current?.attributeId]);

  const tree = useMemo(() => (taken.data?.part ? collapseChains(taken.data.part) : null), [taken.data]);
  const way = useMemo(() => {
    if (!tree) return [];
    const last = opened[opened.length - 1];
    return (last ? findPart(tree, last) : null) ?? [tree];
  }, [tree, opened]);
  const focus = way[way.length - 1];

  const stage = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 900, height: 600 });
  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const measure = () => setSize({ width: Math.max(320, element.clientWidth - 32), height: Math.max(240, element.clientHeight - 32) });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [tree]);

  const shown = useMemo(() => {
    if (!focus) return null;
    const most = Math.max(6, Math.min(22, Math.floor(size.height / 30)));
    return cutBelow(condenseBreakdown(focus, most, whole), LEVELS);
  }, [focus, size.height, whole]);

  const distinct = useMemo(() => (focus ? sourcesOf(focus) : []), [focus]);
  const sources = useMemo(() => alikeSources(distinct), [distinct]);
  const focusValue = focus?.value ?? 0;

  const pick = (part: BreakdownPart) => {
    if (!shown) return;
    if (part.kind === "group") {
      // A group opens where it stands: its parent shows every part.
      const parent = findPart(shown.part, part.id)?.slice(-2, -1)[0];
      if (!parent) return;
      setWhole((before) => new Set(before).add(parent.id));
      if (parent.id !== focus.id) setOpened((before) => [...before, parent.id]);
      return;
    }
    setOpened((before) => [...before, part.id]);
  };

  const detail = useMemo(() => {
    if (!shown) return null;
    const found = hovered ? findPart(shown.part, hovered) : null;
    return found ? found[found.length - 1] : (focus ?? null);
  }, [shown, hovered, focus]);

  const listed = useMemo(() => {
    const words = search.trim().toLowerCase();
    return words ? all.filter((candidate) => `${candidate.attribute} ${candidate.element} ${candidate.elementType}`.toLowerCase().includes(words)) : all;
  }, [all, search]);

  const largest = distinct.filter((source) => source.kind === "entered" || source.kind === "counted");
  const three = largest.slice(0, 3).reduce((total, source) => total + source.value, 0);
  const allAlike = sources.length < distinct.length && sources.length <= 3;

  return (
    <div className="flex h-screen flex-col bg-background text-fg" data-testid="page-value-breakdown">
      <header className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
        <Button asChild variant="ghost" size="sm" className="gap-1.5">
          <Link href={`/project/${projectId}`}>
            <ArrowLeft className="h-4 w-4" /> Back to the model
          </Link>
        </Button>
        <h1 className="min-w-0 truncate text-base font-semibold">Where a number comes from · {project.name}</h1>
        <span className="rounded-full border border-border px-2 py-0.5 text-[11px] uppercase tracking-wide text-muted-foreground">Experiment</span>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside className="flex w-72 shrink-0 flex-col border-r border-border">
          <div className="border-b border-border p-3">
            <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Calculated numbers</div>
            <div className="relative mt-2">
              <Search className="pointer-events-none absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Find a number or an element" className="h-9 pl-8" data-testid="input-breakdown-search" />
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-1.5" data-testid="list-breakdown-candidates">
            {candidates.isLoading ? <p className="p-3 text-sm text-muted-foreground">Reading the model…</p> : null}
            {!candidates.isLoading && all.length === 0 ? (
              <p className="p-3 text-sm text-muted-foreground">
                This model has no calculated number that adds up other numbers yet. Give an element a Related Formula such as{" "}
                <code className="rounded bg-muted px-1">sum([mass] of "consists of")</code> and come back.
              </p>
            ) : null}
            {listed.map((candidate) => {
              const active = current && keyOf(candidate) === keyOf(current);
              return (
                <button
                  key={keyOf(candidate)}
                  type="button"
                  onClick={() => setPicked(keyOf(candidate))}
                  className={`block w-full rounded-md px-2.5 py-1.5 text-left text-sm hover:bg-fg/5 ${active ? "bg-fg/10" : ""}`}
                  data-testid="button-breakdown-candidate"
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate font-medium">{candidate.attribute}</span>
                    <span className="shrink-0 tabular-nums text-muted-foreground">{withUnit(candidate.value, candidate.unit)}</span>
                  </div>
                  <div className="flex items-baseline justify-between gap-2 text-xs text-muted-foreground">
                    <span className="truncate">{candidate.element}</span>
                    <span className="shrink-0">{candidate.entered} numbers</span>
                  </div>
                </button>
              );
            })}
          </div>
        </aside>

        <main className="flex min-w-0 flex-1 flex-col">
          {current && tree && focus && shown ? (
            <>
              <div className="border-b border-border px-5 py-3">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className="text-2xl font-semibold tabular-nums" data-testid="text-breakdown-value">
                    {withUnit(tree.value, current.unit)}
                  </span>
                  <span className="text-base">
                    {current.attribute} of <span className="font-medium">{current.element}</span>
                  </span>
                </div>
                <p className="mt-1 text-sm text-muted-foreground" data-testid="text-breakdown-summary">
                  {largest.length} entered {largest.length === 1 ? "number" : "numbers"} stand behind {way.length > 1 ? "this part" : "it"}
                  {largest.length > 3 && focusValue !== 0 && !allAlike ? `. The three largest make up ${percent(three / focusValue)}.` : "."} Bars are as high as what they add.
                  Click a part to open it.
                </p>
                {way.length > 1 ? (
                  <nav className="mt-2 flex flex-wrap items-center gap-1 text-sm" aria-label="The part that is open">
                    {way.map((part, index) => (
                      <span key={part.id} className="flex items-center gap-1">
                        {index > 0 ? <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" /> : null}
                        <button
                          type="button"
                          className={index === way.length - 1 ? "font-medium" : "text-accent-text hover:underline"}
                          onClick={() => setOpened(index === 0 ? [] : [part.id])}
                          data-testid="button-breakdown-crumb"
                        >
                          {partTitle(part)}
                          {part.attribute ? ` · ${part.attribute}` : ""}
                        </button>
                      </span>
                    ))}
                  </nav>
                ) : null}
              </div>
              <div ref={stage} className="min-h-0 flex-1 overflow-hidden p-4">
                <BreakdownBands
                  root={shown.part}
                  unit={current.unit}
                  width={size.width}
                  height={size.height}
                  cut={shown.cut}
                  hovered={hovered}
                  highlightKey={sourceKey}
                  onHover={setHovered}
                  onPick={pick}
                />
              </div>
            </>
          ) : (
            <div ref={stage} className="flex flex-1 items-center justify-center p-8 text-sm text-muted-foreground">
              {taken.isLoading || candidates.isLoading ? "Taking the number apart…" : all.length === 0 ? "Nothing to take apart yet." : "This number has no value at the moment."}
            </div>
          )}
        </main>

        {current && tree && focus ? (
          <aside className="flex w-80 shrink-0 flex-col overflow-y-auto border-l border-border">
            {detail ? (
              <PartDetail part={detail} top={tree} unit={current.unit} projectId={projectId} viewId={detail.elementId ? taken.data?.views[detail.elementId] : undefined} />
            ) : null}
            <div className="border-t border-border p-4">
              <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">What it rests on</div>
              <p className="mt-1 text-xs text-muted-foreground">Each entered number once, over every way that leads to it.</p>
              <ol className="mt-3 space-y-2" data-testid="list-breakdown-sources">
                {sources.slice(0, 12).map((source) => {
                  const share = focusValue !== 0 ? source.value / focusValue : 0;
                  const entered = source.kind === "entered" || source.kind === "counted";
                  return (
                    <li
                      key={source.key}
                      className="cursor-default rounded-md px-1.5 py-1 hover:bg-fg/5"
                      onMouseEnter={() => setSourceKey(source.elementId ? `${source.elementId}\u0000${source.key.split("\u0000")[1]}` : null)}
                      onMouseLeave={() => setSourceKey(null)}
                    >
                      <div className="flex items-baseline justify-between gap-2 text-sm">
                        <span className="min-w-0 truncate">
                          <span className="font-medium">{source.label || source.kind}</span>
                          {source.attribute ? <span className="text-muted-foreground"> · {source.attribute}</span> : null}
                        </span>
                        <span className="shrink-0 tabular-nums">{percent(share)}</span>
                      </div>
                      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-fg/10">
                        <div
                          className="h-full rounded-full"
                          style={{ width: `${Math.min(100, Math.abs(share) * 100)}%`, background: share < 0 ? "#dc2626" : entered ? "hsl(var(--accent-text))" : "#94a3b8" }}
                        />
                      </div>
                      <div className="mt-0.5 flex justify-between text-xs text-muted-foreground">
                        <span>
                          {source.own !== undefined && source.kind === "entered" ? `entered ${withUnit(source.own, source.unit)}${source.count ? " each" : ""}` : source.kind === "counted" ? "counted" : source.kind === "calculated" ? "calculated, not a sum" : source.kind}
                          {source.ways > 1 ? ` · ${source.ways} ways` : ""}
                        </span>
                        <span className="tabular-nums">{withUnit(source.value, current.unit)}</span>
                      </div>
                    </li>
                  );
                })}
              </ol>
              {sources.length > 12 ? <p className="mt-2 text-xs text-muted-foreground">and {sources.length - 12} more</p> : null}
            </div>
          </aside>
        ) : null}
      </div>
    </div>
  );
}

function PartDetail({ part, top, unit, projectId, viewId }: { part: BreakdownPart; top: BreakdownPart; unit?: string; projectId: number; viewId?: number }) {
  const share = top.value !== 0 ? part.value / top.value : 0;
  const ends = sourcesOf(part).length;
  const lines: Array<[string, string]> = [];
  if (part.attribute && part.own !== undefined) lines.push([part.attribute, withUnit(part.own, part.unit)]);
  if (part.through?.length) lines.push(["by way of", part.through.join(", then ")]);
  if (part.kind === "group" && part.alike && part.own !== undefined) lines.push(["each", withUnit(part.own, part.unit)]);
  if (part.id !== top.id) lines.push(["adds", `${withUnit(part.value, unit)} (${percent(share)})`]);
  if (part.factor !== undefined) lines.push(["counts", `× ${formatAmount(part.factor)}`]);
  if (part.via) lines.push(["reached by", `"${part.via}"`]);
  if (part.note) lines.push(["picked as", part.note]);
  const kind: Record<string, string> = {
    entered: "An entered number",
    calculated: part.parts.length > 0 ? `Calculated from ${ends} ${ends === 1 ? "number" : "numbers"}` : "Calculated",
    counted: "Counted as one",
    constant: "A number written in the formula",
    rest: part.label === "rounding" ? "What rounding adds or takes" : "What the parts do not add up to",
    group: part.alike ? "Parts that are alike, shown as one" : "The smallest parts, shown as one",
  };
  return (
    <div className="p-4" data-testid="panel-breakdown-detail">
      <div className="flex items-start gap-2">
        <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: part.kind === "entered" ? "hsl(var(--accent-text))" : colourOf(-1) }} />
        <div className="min-w-0">
          <div className="break-words text-base font-semibold leading-snug">{partTitle(part)}</div>
          <div className="text-xs text-muted-foreground">
            {part.elementType && part.kind !== "group" ? `${part.elementType} · ` : ""}
            {kind[part.kind]}
          </div>
        </div>
      </div>
      <dl className="mt-3 grid grid-cols-[auto,1fr] gap-x-3 gap-y-1 text-sm">
        {lines.map(([name, value]) => (
          <div key={name} className="contents">
            <dt className="text-muted-foreground">{name}</dt>
            <dd className="break-words tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {part.formula ? <code className="mt-3 block break-words rounded-md bg-muted px-2 py-1.5 text-xs">{part.formula}</code> : null}
      {part.reads?.length ? (
        <p className="mt-2 text-xs text-muted-foreground">Not a sum, so it stays whole. It reads {part.reads.map((name) => `"${name}"`).join(", ")}.</p>
      ) : null}
      {part.stopped === "loop" ? <p className="mt-2 text-xs text-muted-foreground">The formulas come round to this value again here; the picture stops.</p> : null}
      {part.stopped === "small" ? <p className="mt-2 text-xs text-muted-foreground">Too small a part to take apart further here. Pick it in the list on the left to see it on its own.</p> : null}
      {part.stopped === "depth" ? <p className="mt-2 text-xs text-muted-foreground">The picture stops here; there are more formulas below.</p> : null}
      {viewId ? (
        <Link href={`/project/${projectId}/view/${viewId}`} className="mt-3 inline-flex items-center gap-1 text-sm text-accent-text hover:underline">
          <ExternalLink className="h-3.5 w-3.5" /> Open its diagram
        </Link>
      ) : null}
      {sameNumberKey(part) === null && part.kind === "rest" && !part.reads?.length && part.label !== "rounding" ? (
        <p className="mt-2 text-xs text-muted-foreground">The formula above multiplies or divides calculated values, so its parts cannot simply be added.</p>
      ) : null}
    </div>
  );
}
