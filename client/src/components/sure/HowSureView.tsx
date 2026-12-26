import { useMemo, useState } from "react";
import { Link } from "wouter";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowLeft, Check, Copy, ExternalLink, Search, X } from "lucide-react";
import type { Project } from "@shared/schema";
import { middleOf, type Ask, type Guess, type HowSureAnswer, type HowSureInput, type HowSureOverview, type Outcome, type SaidWidth } from "@shared/how-sure";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CaseDots } from "./CaseDots";
import { amount, caseTest, questionsText, spanText, turnText, valueText, widthText, withUnit } from "./words";

/*
 * Experiment: how sure is this number (shared/how-sure.ts). On the left what
 * the model says, in the middle one of these in 100 equally likely cases, and
 * below it the guesses in the order they are worth asking about. Reads the
 * saved model; what is said about the guesses stays in the browser.
 */

type Overview = HowSureOverview & { views: Record<string, number> };

const storageKey = (projectId: number) => `symlit-how-sure:${projectId}`;
const NOTHING_SAID: HowSureInput = { said: {}, rest: "written" };

function readSaid(projectId: number): HowSureInput {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey(projectId)) ?? "null") as HowSureInput | null;
    return stored && typeof stored.said === "object" ? stored : NOTHING_SAID;
  } catch {
    return NOTHING_SAID;
  }
}

const RESTS: Array<{ value: HowSureInput["rest"]; label: string }> = [
  { value: "written", label: "as written" },
  { value: 0.1, label: "±10 %" },
  { value: 0.25, label: "±25 %" },
];
const WIDTHS = [
  { by: 0, label: "exact" },
  { by: 0.1, label: "±10 %" },
  { by: 0.25, label: "±25 %" },
  { by: 0.5, label: "±50 %" },
];

const chip = (active: boolean) =>
  `rounded-md border px-2 py-0.5 text-xs ${active ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground hover:bg-fg/5 hover:text-fg"}`;

export function HowSureView({ project }: { project: Project }) {
  const projectId = project.id;
  const [input, setInput] = useState<HowSureInput>(() => readSaid(projectId));
  const change = (next: HowSureInput) => {
    setInput(next);
    try {
      localStorage.setItem(storageKey(projectId), JSON.stringify(next));
    } catch {
      // Without storage it lasts as long as the page.
    }
  };
  const say = (key: string, width: SaidWidth | null) => {
    const said = { ...input.said };
    if (width) said[key] = width;
    else delete said[key];
    change({ ...input, said });
  };

  const overview = useQuery({
    queryKey: ["how-sure", projectId, input],
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<Overview> => (await apiRequest("POST", `/api/projects/${projectId}/how-sure`, input)).json(),
  });
  const outcomes = useMemo(() => overview.data?.outcomes ?? [], [overview.data]);
  const guesses = useMemo(() => new Map((overview.data?.guesses ?? []).map((guess) => [guess.key, guess])), [overview.data]);

  const [search, setSearch] = useState("");
  const found = useMemo(() => {
    const words = search.trim().toLowerCase();
    return words ? outcomes.filter((outcome) => `${outcome.title} ${outcome.element} ${outcome.elementType}`.toLowerCase().includes(words)) : outcomes;
  }, [outcomes, search]);
  const open = found.filter((outcome) => outcome.kind === "rule" && outcome.chance! > 0 && outcome.chance! < 100).sort((a, b) => Math.abs(50 - a.chance!) - Math.abs(50 - b.chance!));
  const settled = found.filter((outcome) => outcome.kind === "rule" && (outcome.chance === 0 || outcome.chance === 100)).length;
  const values = found.filter((outcome) => outcome.kind === "value").sort((a, b) => b.guesses.length - a.guesses.length);

  const [picked, setPicked] = useState<string | null>(null);
  // What was picked stays, also when it is no longer in doubt.
  const currentId = picked ?? open[0]?.id ?? values[0]?.id ?? null;

  const answered = useQuery({
    queryKey: ["how-sure-answer", projectId, currentId, input],
    enabled: currentId !== null,
    placeholderData: (before: HowSureAnswer | undefined) => (before?.outcome.id === currentId ? before : undefined),
    queryFn: async (): Promise<HowSureAnswer> =>
      (await apiRequest("POST", `/api/projects/${projectId}/how-sure/answer?outcome=${encodeURIComponent(currentId!)}`, input)).json(),
  });
  const answer = answered.data;
  const [knownKey, setKnownKey] = useState<string | null>(null);
  const known = answer?.asks.find((ask) => ask.key === knownKey) ?? null;
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (!answer) return;
    await navigator.clipboard.writeText(questionsText(answer.outcome, answer.asks, guesses));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const said = Object.keys(input.said).flatMap((key) => guesses.get(key) ?? []);
  const viewOf = (elementId: string) => overview.data?.views[elementId];

  return (
    <div className="flex h-screen flex-col bg-background text-fg" data-testid="page-how-sure">
      <header className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
        <Button asChild variant="ghost" size="sm" className="gap-1.5">
          <Link href={`/project/${projectId}`}>
            <ArrowLeft className="h-4 w-4" /> Back to the model
          </Link>
        </Button>
        <h1 className="min-w-0 truncate text-base font-semibold">How sure is this number? · {project.name}</h1>
        <span className="rounded-full border border-border px-2 py-0.5 text-[11px] uppercase tracking-wide text-muted-foreground">Experiment</span>
        <div className="ml-auto flex items-center gap-1.5 text-sm" title="As written: a round number is a rough one. 90 is taken as 85 to 95, and 87.4 as 87.35 to 87.45.">
          <span className="text-muted-foreground">Take numbers nobody commented on</span>
          {RESTS.map((rest) => (
            <button key={rest.label} type="button" className={chip(input.rest === rest.value)} onClick={() => change({ ...input, rest: rest.value })} data-testid={`button-rest-${rest.value}`}>
              {rest.label}
            </button>
          ))}
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside className="flex w-80 shrink-0 flex-col border-r border-border">
          <div className="relative border-b border-border p-3">
            <Search className="pointer-events-none absolute left-5 top-5 h-4 w-4 text-muted-foreground" />
            <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Find a rule, a number or an element" className="h-9 pl-8" data-testid="input-how-sure-search" />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {overview.isLoading ? <p className="p-3 text-sm text-muted-foreground">Calculating the model 400 times…</p> : null}
            {overview.isError ? <p className="p-3 text-sm text-destructive">The model could not be worked out.</p> : null}
            {overview.data && outcomes.length === 0 ? (
              <p className="p-3 text-sm text-muted-foreground">Nothing in this model is calculated from numbers that could be otherwise.</p>
            ) : null}
            {open.length > 0 ? <ListTitle>Rules that could go either way</ListTitle> : null}
            {open.map((outcome) => (
              <OutcomeRow key={outcome.id} outcome={outcome} active={outcome.id === currentId} onPick={() => setPicked(outcome.id)} />
            ))}
            {settled > 0 ? (
              <p className="px-2.5 py-1.5 text-xs text-muted-foreground" data-testid="text-settled-rules">
                {open.length > 0 ? `${settled} other ${settled === 1 ? "rule result is" : "rule results are"}` : `All ${settled} rule results are`} the same in every case.
              </p>
            ) : null}
            {values.length > 0 ? <ListTitle>Calculated numbers</ListTitle> : null}
            {values.slice(0, 60).map((outcome) => (
              <OutcomeRow key={outcome.id} outcome={outcome} active={outcome.id === currentId} onPick={() => setPicked(outcome.id)} />
            ))}
            {values.length > 60 ? <p className="px-2.5 py-1.5 text-xs text-muted-foreground">{values.length - 60} more. Search to find one.</p> : null}
          </div>
        </aside>

        <main className="min-w-0 flex-1 overflow-y-auto">
          {answer ? (
            <>
              <section className="border-b border-border px-6 pb-2 pt-4">
                <Headline outcome={answer.outcome} viewId={viewOf(answer.outcome.elementId)} projectId={projectId} />
                <CaseDots outcome={answer.outcome} known={known?.cases ?? null} height={280} />
                <p className="min-h-10 text-sm text-muted-foreground" data-testid="text-known">
                  {known ? <Known ask={known} guess={guesses.get(known.key)} outcome={answer.outcome} /> : "Each dot is one of 100 equally likely cases. Point at a question below to see what knowing its answer would do."}
                </p>
              </section>
              <section className="px-6 py-4">
                <div className="flex items-center gap-3">
                  <h2 className="text-base font-semibold">Ask about this first</h2>
                  {answer.asks.length > 0 ? (
                    <Button variant="outline" size="sm" className="ml-auto gap-1.5" onClick={copy} data-testid="button-copy-questions">
                      {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} {copied ? "Copied" : "Copy the questions"}
                    </Button>
                  ) : null}
                </div>
                {answer.asks.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">No single number is worth asking about here.</p> : null}
                <ol className="mt-2 divide-y divide-border" data-testid="list-asks">
                  {answer.asks.map((ask) => {
                    const guess = guesses.get(ask.key);
                    return guess ? (
                      <AskRow
                        key={ask.key}
                        ask={ask}
                        guess={guess}
                        said={input.said[ask.key]}
                        href={viewOf(guess.elementId) ? `/project/${projectId}/view/${viewOf(guess.elementId)}` : undefined}
                        onKnown={(on) => setKnownKey(on ? ask.key : null)}
                        onSay={(width) => {
                          // The lists follow what is said; what is looked at stays.
                          setPicked(currentId);
                          say(ask.key, width);
                        }}
                      />
                    ) : null;
                  })}
                </ol>
                {answer.hardlyMatter > 0 ? (
                  <p className="mt-3 text-sm text-muted-foreground" data-testid="text-hardly-matter">
                    {answer.hardlyMatter} more rough {answer.hardlyMatter === 1 ? "number stands" : "numbers stand"} behind it and hardly {answer.hardlyMatter === 1 ? "changes" : "change"} it. No need to ask.
                  </p>
                ) : null}
                {said.length > 0 ? (
                  <div className="mt-5 flex flex-wrap items-center gap-1.5 text-xs" data-testid="list-said">
                    <span className="text-muted-foreground">You said:</span>
                    {said.map((guess) => (
                      <button key={guess.key} type="button" className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 hover:bg-fg/5" onClick={() => say(guess.key, null)} title="Take it back">
                        {guess.name} of {guess.of}: {guess.kind === "split" ? "changed" : guess.low === guess.high ? "exact" : `${amount(guess.low)} to ${withUnit(guess.high, guess.unit)}`}
                        <X className="h-3 w-3" />
                      </button>
                    ))}
                  </div>
                ) : null}
              </section>
            </>
          ) : (
            <p className="p-8 text-sm text-muted-foreground">
              {answered.isError ? "This could not be worked out." : currentId || overview.isLoading ? "Calculating…" : "Nothing to show yet."}
            </p>
          )}
        </main>
      </div>
    </div>
  );
}

const ListTitle = ({ children }: { children: React.ReactNode }) => (
  <div className="px-2.5 pb-1 pt-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">{children}</div>
);

function OutcomeRow({ outcome, active, onPick }: { outcome: Outcome; active: boolean; onPick: () => void }) {
  const middle = outcome.cases ? middleOf(outcome.cases) : null;
  return (
    <button type="button" onClick={onPick} className={`block w-full rounded-md px-2.5 py-1.5 text-left text-sm hover:bg-fg/5 ${active ? "bg-fg/10" : ""}`} data-testid={`button-outcome-${outcome.kind}`}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="truncate font-medium" title={outcome.title}>{outcome.title}</span>
        {outcome.kind === "rule" ? <span className="shrink-0 tabular-nums">{outcome.chance} in 100</span> : null}
      </div>
      <div className="flex items-baseline justify-between gap-2 text-xs text-muted-foreground">
        <span className="truncate">{outcome.element}</span>
        {outcome.kind === "value" && middle ? <span className="shrink-0 tabular-nums">{spanText(middle.low, middle.high, outcome.unit)}</span> : null}
      </div>
      {outcome.kind === "rule" ? (
        <div className="mt-1 h-1 overflow-hidden rounded-full bg-slate-300">
          <div className={`h-full ${outcome.gives === "tag" ? "bg-primary" : "bg-destructive"}`} style={{ width: `${outcome.chance}%` }} />
        </div>
      ) : null}
    </button>
  );
}

function Headline({ outcome, projectId, viewId }: { outcome: Outcome; projectId: number; viewId?: number }) {
  const middle = outcome.cases ? middleOf(outcome.cases) : null;
  return (
    <>
      <div className="flex flex-wrap items-baseline gap-x-3">
        <span className="text-2xl font-semibold tabular-nums" data-testid="text-how-sure-headline">
          {outcome.kind === "rule" ? `${outcome.chance} of 100 cases` : middle ? spanText(middle.low, middle.high, outcome.unit) : "No value"}
        </span>
        <span className="text-base">
          {outcome.title} · <span className="font-medium">{outcome.element}</span>
        </span>
        {viewId ? (
          <Link href={`/project/${projectId}/view/${viewId}`} className="text-muted-foreground hover:text-fg" title="Open its diagram">
            <ExternalLink className="h-3.5 w-3.5" />
          </Link>
        ) : null}
      </div>
      <p className="mt-1 text-sm text-muted-foreground">
        {outcome.kind === "rule"
          ? `As entered, this rule ${outcome.holdsAsWritten ? "holds" : "does not hold"}. With the numbers as rough as they are, it holds in ${outcome.chance} of 100 cases${outcome.subject && outcome.cases ? `. Shown: ${outcome.subject}${outcome.unit ? ` in ${outcome.unit}` : ""}` : ""}.`
          : `As entered, it is ${withUnit(outcome.asWritten ?? 0, outcome.unit)}. With the numbers as rough as they are, 8 of 10 cases lie at ${middle ? spanText(middle.low, middle.high, outcome.unit) : "no value"}.`}
      </p>
    </>
  );
}

function Known({ ask, guess, outcome }: { ask: Ask; guess?: Guess; outcome: Outcome }) {
  if (!guess) return null;
  if (!ask.cases || !outcome.cases) return <>This number carries about {Math.round(ask.narrows * 100)} % of the doubt.</>;
  const [before, after] = [middleOf(outcome.cases), middleOf(ask.cases)];
  const test = caseTest(outcome);
  return (
    <>
      If you knew the {guess.name} of {guess.of} were {valueText(guess)}: <span className="font-medium text-fg">{spanText(after.low, after.high, outcome.unit)}</span> instead of {spanText(before.low, before.high, outcome.unit)}
      {test ? `, and the rule would hold in ${ask.cases.filter(test.holds).length} of 100 cases instead of ${outcome.chance}` : ""}.
    </>
  );
}

function AskRow({ ask, guess, said, href, onKnown, onSay }: { ask: Ask; guess: Guess; said?: SaidWidth; href?: string; onKnown: (on: boolean) => void; onSay: (width: SaidWidth | null) => void }) {
  const [own, setOwn] = useState<{ low: string; high: string } | null>(null);
  const turn = turnText(ask, guess);
  const saveOwn = () => {
    if (!own) return;
    const [low, high] = [Number(own.low), Number(own.high)];
    if (own.low.trim() && own.high.trim() && Number.isFinite(low) && Number.isFinite(high) && low <= high) {
      onSay({ low, high, ...(said?.apart ? { apart: true } : {}) });
      setOwn(null);
    }
  };
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_9rem_19rem] items-center gap-x-5 gap-y-1 py-2.5" onMouseEnter={() => onKnown(true)} onMouseLeave={() => onKnown(false)} onFocus={() => onKnown(true)} onBlur={() => onKnown(false)} data-testid="row-ask">
      <div className="min-w-0">
        <div className="text-sm">
          <span className="font-medium">{guess.name}</span> of {guess.of}: <span className="font-medium tabular-nums">{valueText(guess)}</span>
          {href ? (
            <Link href={href} className="ml-1.5 inline-block align-middle text-muted-foreground hover:text-fg" title="Open its diagram">
              <ExternalLink className="h-3 w-3" />
            </Link>
          ) : null}
        </div>
        <div className="text-xs text-muted-foreground">
          {widthText(guess)}
          {guess.source ? ` (source: ${guess.source})` : ""}
        </div>
        {turn ? <div className="mt-0.5 text-sm text-accent-text" data-testid="text-turn">{turn} That alone would change the answer.</div> : null}
      </div>
      <div>
        <div className="h-1.5 overflow-hidden rounded-full bg-fg/10">
          <div className="h-full bg-primary" style={{ width: `${Math.max(2, ask.narrows * 100)}%` }} />
        </div>
        <div className="mt-1 text-xs tabular-nums text-muted-foreground">{ask.cases ? `${Math.round(ask.narrows * 100)} % narrower` : `${Math.round(ask.narrows * 100)} % of the doubt`}</div>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        {WIDTHS.map(({ by, label }) => (
          <button key={label} type="button" className={chip(said?.by === by)} onClick={() => onSay(said?.by === by ? null : { by, ...(said?.apart ? { apart: true } : {}) })}>
            {label}
          </button>
        ))}
        {guess.kind !== "split" ? (
          <button type="button" className={chip(said?.low !== undefined)} onClick={() => setOwn(own ? null : { low: String(guess.low), high: String(guess.high) })} data-testid="button-own-range">
            from … to
          </button>
        ) : null}
      </div>
      {own ? (
        <form
          className="col-span-3 flex items-center justify-end gap-2 text-sm"
          onSubmit={(event) => {
            event.preventDefault();
            saveOwn();
          }}
        >
          <Input aria-label="At least" value={own.low} onChange={(event) => setOwn({ ...own, low: event.target.value })} className="h-8 w-24" inputMode="decimal" data-testid="input-own-low" />
          to
          <Input aria-label="At most" value={own.high} onChange={(event) => setOwn({ ...own, high: event.target.value })} className="h-8 w-24" inputMode="decimal" data-testid="input-own-high" />
          {guess.unit}
          <Button size="sm" type="submit" data-testid="button-own-save">Take this</Button>
        </form>
      ) : null}
      {guess.kind === "alike" ? (
        <label className="col-span-3 flex items-center gap-1.5 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={guess.apart}
            onChange={(event) => {
              const { apart: _apart, ...rest } = said ?? {};
              const width = Object.keys(rest).length > 0 ? rest : {};
              onSay(event.target.checked ? { ...width, apart: true } : Object.keys(width).length > 0 ? width : null);
            }}
            data-testid="checkbox-apart"
          />
          Each of the {guess.places} is off by itself, not all together
        </label>
      ) : null}
    </li>
  );
}
