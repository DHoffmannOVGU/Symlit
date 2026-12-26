import { useMemo, useState } from "react";
import { Link } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Check, ExternalLink, Lightbulb } from "lucide-react";
import { readGuess, type Argument, type Question, type Way } from "@shared/guess-first";
import type { MetamodelSetup } from "@shared/metamodel-setup";
import type { Project } from "@shared/schema";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/hooks/use-auth";
import { useProjects } from "@/hooks/use-projects";
import { apiRequest } from "@/lib/queryClient";
import { GuessPicture, type Mark } from "./GuessPicture";
import { GuessScale } from "./GuessScale";
import { GuessSummary } from "./GuessSummary";
import { CLOSENESS, closeness, clueText, comparedWith, needsText, turnedText, withUnit, type Answered, type Verdict } from "./words";

/*
 * Experiment: "Guess first" (shared/guess-first.ts). One calculated number
 * after the other: a guess, then what the model says, then what would have to
 * be true for the guess to be right. Reads the saved model; what was guessed
 * stays in the browser.
 */

interface Asked {
  questions: Question[];
  diagrams: Array<{ id: number; name: string; elementIds: string[] }>;
}

interface State {
  at: number;
  /** By question id; null: skipped. */
  answers: Record<string, Answered | null>;
}
const START: State = { at: 0, answers: {} };

const storageKey = (projectId: number) => `symlit-guess-first:${projectId}`;
function readState(projectId: number): State {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey(projectId)) ?? "null") as State | null;
    return stored && typeof stored.at === "number" && stored.answers ? stored : START;
  } catch {
    return START;
  }
}

const count = (many: number, one: string, more = `${one}s`) => `${many} ${many === 1 ? one : more}`;

export function GuessFirstView({ project }: { project: Project }) {
  const [state, setState] = useState<State>(() => readState(project.id));
  const change = (next: State) => {
    setState(next);
    try {
      localStorage.setItem(storageKey(project.id), JSON.stringify(next));
    } catch {
      // Without storage it lasts as long as the page.
    }
  };
  const { data: asked, isError } = useQuery<Asked>({
    queryKey: ["guess-first", project.id],
    queryFn: async () => (await apiRequest("GET", `/api/projects/${project.id}/guess-first`)).json(),
  });
  const { userId } = useAuth();
  const { data: projects } = useProjects(userId);
  const metamodels = useMemo(() => {
    const ids = (project.referencedMetamodels as number[] | null) ?? [];
    return (projects ?? []).filter(({ id }) => ids.includes(id)).map(({ id, name, metamodelSetup }) => ({ id, name, metamodelSetup: metamodelSetup as MetamodelSetup | null }));
  }, [projects, project.referencedMetamodels]);
  const [pointed, setPointed] = useState<Way | null>(null);
  const answered = state.answers[asked?.questions[state.at]?.id ?? ""];
  const closeTo = useMemo(() => (answered ? [answered.question.elementId, ...answered.argument.ways.flatMap(({ elementIds }) => elementIds)] : null), [answered]);

  if (!asked) return <p className="py-24 text-center text-sm text-muted-foreground">{isError ? "The model could not be worked out." : "Looking for numbers worth a guess…"}</p>;

  const { questions, diagrams } = asked;
  const question = questions[state.at];
  const view = question ? diagramFor(question, diagrams) : undefined;
  const go = (at: number) => {
    setPointed(null);
    change({ ...state, at });
  };

  return (
    <div className="flex h-screen flex-col bg-background text-fg" data-testid="page-guess-first">
      <header className="flex items-center gap-2 border-b border-border px-4 py-2">
        <Button asChild variant="ghost" size="sm" className="gap-1.5">
          <Link href={`/project/${project.id}`}>
            <ArrowLeft className="h-4 w-4" /> Back to the model
          </Link>
        </Button>
        <h1 className="truncate text-sm font-semibold">Guess first: {project.name}</h1>
        <span className="rounded-full border border-border px-2 py-0.5 text-[11px] uppercase tracking-wide text-muted-foreground">Experiment</span>
        <nav className="ml-auto flex items-center gap-1.5" aria-label="Questions">
          {questions.map((entry, index) => {
            const done = state.answers[entry.id];
            return (
              <button
                key={entry.id}
                type="button"
                onClick={() => go(index)}
                aria-label={`Question ${index + 1}`}
                aria-current={index === state.at}
                className={`h-6 w-6 rounded-full border text-xs tabular-nums ${index === state.at ? "border-fg font-semibold" : "border-border"} ${done ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-fg/5"}`}
              >
                {index + 1}
              </button>
            );
          })}
        </nav>
      </header>

      {questions.length === 0 ? (
        <p className="py-24 text-center text-sm text-muted-foreground">This model calculates nothing yet, so there is nothing to guess.</p>
      ) : !question ? (
        <GuessSummary
          model={project.name}
          answered={questions.flatMap(({ id }) => state.answers[id] ?? [])}
          skipped={questions.filter(({ id }) => !state.answers[id]).length}
          onOpen={(id) => go(questions.findIndex((entry) => entry.id === id))}
          onAgain={() => change(START)}
        />
      ) : (
        <div className="flex min-h-0 flex-1">
          <aside className="w-[460px] shrink-0 overflow-y-auto border-r border-border p-5">
            <Round
              key={question.id}
              projectId={project.id}
              question={question}
              viewId={view?.id}
              answered={answered ?? null}
              last={state.at === questions.length - 1}
              onAnswer={(next) => change({ ...state, answers: { ...state.answers, [question.id]: next } })}
              onSkip={() => change({ at: state.at + 1, answers: { ...state.answers, [question.id]: null } })}
              onNext={() => go(state.at + 1)}
              onPoint={setPointed}
            />
          </aside>
          <main className="flex min-w-0 flex-1 flex-col">
            {view ? (
              <>
                <p className="border-b border-border px-4 py-1.5 text-xs text-muted-foreground">
                  {view.name}
                  {answered ? "" : ", shown without its values"}
                </p>
                <div className="min-h-0 flex-1">
                  <GuessPicture projectId={project.id} referencedMetamodels={metamodels} viewId={view.id} marks={marksOf(question, answered ?? null, pointed)} closeTo={closeTo} />
                </div>
              </>
            ) : null}
          </main>
        </div>
      )}
    </div>
  );
}

/** The diagram that shows the element asked about, with as many as possible of those its number rests on. */
function diagramFor(question: Question, diagrams: Asked["diagrams"]) {
  const shows = (ids: string[]) => question.clues.filter(({ elementId }) => ids.includes(elementId)).length;
  return diagrams.filter(({ elementIds }) => elementIds.includes(question.elementId)).sort((a, b) => shows(b.elementIds) - shows(a.elementIds))[0];
}

/** More elements than this are outlined without a text. */
const MOST_LABELS = 24;

function marksOf(question: Question, answered: Answered | null, pointed: Way | null): Mark[] {
  const marks = new Map<string, Mark>();
  const { verdict, argument } = answered ?? {};
  const ways = pointed ? [pointed] : verdict?.kind === "way" ? [verdict.way] : verdict ? [] : (argument?.ways ?? []);
  for (const way of ways) {
    // Of a relationship, the number stands on the element it leads to; of many elements only while they are pointed at.
    const many = way.each || way.elementIds.length > 2;
    const text = !many ? needsText(way) : way.elementIds.length <= MOST_LABELS && ways.length === 1 ? comparedWith(way.needs, way.value) : undefined;
    way.elementIds.forEach((elementId, index) => {
      const before = marks.get(elementId)?.text;
      marks.set(elementId, { elementId, tone: "needs", text: before ?? (many || index === way.elementIds.length - 1 ? text : undefined) });
    });
  }
  const own = marks.get(question.elementId)?.text;
  const says = argument ? withUnit(argument.value, question.unit) : "?";
  marks.set(question.elementId, { elementId: question.elementId, tone: "asked", text: own ? `${says} · ${own}` : `${question.name}: ${says}` });
  return Array.from(marks.values());
}

interface RoundProps {
  projectId: number;
  question: Question;
  viewId?: number;
  answered: Answered | null;
  last: boolean;
  onAnswer: (answered: Answered) => void;
  onSkip: () => void;
  onNext: () => void;
  onPoint: (way: Way | null) => void;
}

function Round({ projectId, question, viewId, answered, last, onAnswer, onSkip, onNext, onPoint }: RoundProps) {
  const [text, setText] = useState("");
  const [clues, setClues] = useState(0);
  const guess = readGuess(text);
  const argue = useMutation({
    mutationFn: async (value: number): Promise<Argument> => {
      const attributeId = question.id.slice(question.elementId.length + 1);
      return (await apiRequest("POST", `/api/projects/${projectId}/guess-first`, { elementId: question.elementId, attributeId, guess: value })).json();
    },
    onSuccess: (argument) => onAnswer({ question, argument, clues, verdict: null }),
  });

  return (
    <div className="space-y-4">
      <div>
        <p className="text-sm text-muted-foreground">{question.elementType}</p>
        <h2 className="text-xl font-semibold leading-snug" data-testid="text-question">
          {question.name} of {question.element}
        </h2>
        <p className="mt-1.5 text-sm text-muted-foreground">
          {question.inputs > 0 ? `The model works it out from ${count(question.inputs, "entered number")}.` : "The model works it out from what is drawn in it, not from entered numbers."}
          {question.rules.length > 0 ? ` ${question.rules.length === 1 ? "A rule looks" : `${question.rules.length} rules look`} at it: ${question.rules.map((rule) => `“${rule}”`).join(", ")}.` : ""}
        </p>
      </div>

      {answered ? (
        <Reveal answered={answered} projectId={projectId} viewId={viewId} last={last} onVerdict={(verdict) => onAnswer({ ...answered, verdict })} onNext={onNext} onPoint={onPoint} />
      ) : (
        <>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (guess !== null) argue.mutate(guess);
            }}
          >
            <label htmlFor="guess" className="text-sm font-medium">
              What would you expect{question.unit ? `, in ${question.unit}` : ""}?
            </label>
            <div className="mt-1.5 flex items-center gap-2">
              <Input id="guess" autoFocus autoComplete="off" inputMode="decimal" value={text} onChange={(event) => setText(event.target.value)} className="h-11 w-40 text-lg tabular-nums" data-testid="input-guess" />
              <span className="text-sm">{question.unit}</span>
              <Button type="submit" className="ml-auto h-11" disabled={guess === null || argue.isPending} data-testid="button-guess">
                {argue.isPending ? "Working backwards…" : "Now show me"}
              </Button>
            </div>
            <p className="mt-1 min-h-5 text-xs text-muted-foreground">
              {text.trim() === "" ? "A rough number will do." : guess === null ? "Type a number above zero." : guess >= 1000 || /[.,]/.test(text) ? `= ${withUnit(guess, question.unit)}` : ""}
            </p>
            {argue.isError ? <p className="text-sm text-destructive">The model could not be worked out. Try again.</p> : null}
          </form>
          {clues > 0 ? (
            <ul className="space-y-1 text-sm" data-testid="list-clues">
              {question.clues.slice(0, clues).map((clue) => (
                <li key={`${clue.name}${clue.of}`} className="rounded-md bg-fg/5 px-3 py-1.5">
                  {clueText(clue)}
                </li>
              ))}
            </ul>
          ) : null}
          <div className="flex gap-2">
            {clues < question.clues.length ? (
              <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setClues(clues + 1)} data-testid="button-clue">
                <Lightbulb className="h-3.5 w-3.5" /> {clues === 0 ? "Give me a clue" : "Another clue"}
              </Button>
            ) : null}
            <Button variant="ghost" size="sm" onClick={onSkip} data-testid="button-skip">
              No idea, skip
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

const choice = (active: boolean) =>
  `block w-full rounded-md border px-3 py-2 text-left text-sm ${active ? "border-primary bg-primary/10" : "border-border hover:bg-fg/5"}`;

function Reveal({ answered, projectId, viewId, last, onVerdict, onNext, onPoint }: { answered: Answered; projectId: number; viewId?: number; last: boolean; onVerdict: (verdict: Verdict) => void; onNext: () => void; onPoint: (way: Way | null) => void }) {
  const { question, argument, verdict } = answered;
  const { value, guess, ways, further, cannot, together, movable } = argument;
  const near = closeness(guess, value);
  const wayActive = (way: Way) => verdict?.kind === "way" && verdict.way.key === way.key;
  return (
    <>
      <GuessScale argument={argument} unit={question.unit} />
      <p className="text-base font-medium" data-testid="text-closeness">
        {CLOSENESS[near]} {near === "same" ? "" : `You expected ${comparedWith(guess, value)}.`}
        {viewId ? (
          <Link href={`/project/${projectId}/view/${viewId}`} className="ml-1.5 inline-block align-middle text-muted-foreground hover:text-fg" title="Open its diagram">
            <ExternalLink className="h-3.5 w-3.5" />
          </Link>
        ) : null}
      </p>

      {near !== "same" ? (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">
            {ways.length > 0 ? "For you to be right, one of these would have to be true" : question.inputs > 0 ? "No single number can make you right" : "No number can make you right"}
          </h3>
          {question.inputs === 0 ? (
            <p className="text-sm text-muted-foreground">This is counted from the elements in the model. For you to be right, some must be missing from it, or be too many.</p>
          ) : null}
          {ways.map((way) => (
            <button
              key={way.key}
              type="button"
              className={choice(wayActive(way))}
              onClick={() => onVerdict({ kind: "way", way })}
              onMouseEnter={() => onPoint(way)}
              onMouseLeave={() => onPoint(null)}
              onFocus={() => onPoint(way)}
              onBlur={() => onPoint(null)}
              aria-pressed={wayActive(way)}
              data-testid="button-way"
            >
              <span className="flex items-baseline justify-between gap-3">
                <span className="font-medium">{way.name}</span>
                <span className="shrink-0 font-semibold tabular-nums">{needsText(way)}</span>
              </span>
              <span className="flex items-baseline justify-between gap-3 text-xs text-muted-foreground">
                <span>
                  {way.of}
                  {way.share ? ", the others share the rest" : ""}
                </span>
                {way.each ? null : <span className="shrink-0">{comparedWith(way.needs, way.value)}</span>}
              </span>
              {withUnit(way.gives) !== withUnit(guess) ? <span className="block text-xs text-muted-foreground">Gives {withUnit(way.gives, question.unit)}, the nearest it gets</span> : null}
              {way.starts.length > 0 ? <span className="mt-0.5 block text-xs">Then also {way.starts.map(turnedText).join(", ")}</span> : null}
              {way.stops.length > 0 ? <span className="mt-0.5 block text-xs">Then no longer {way.stops.map(turnedText).join(", ")}</span> : null}
            </button>
          ))}
          {together !== null && movable > 1 && !ways.some((way) => way.each && way.elementIds.length === movable) ? (
            <button type="button" className={choice(verdict?.kind === "together")} onClick={() => onVerdict({ kind: "together", off: together })} aria-pressed={verdict?.kind === "together"} data-testid="button-together">
              <span className="font-medium">All {movable} together, each {together < 0.25 ? "only " : ""}{together < 0.01 ? "less than 1" : Math.round(together * 100)} % off</span>
              <span className="block text-xs text-muted-foreground">Every one of them in your favour</span>
            </button>
          ) : null}
          {further + cannot > 0 ? (
            <p className="text-xs text-muted-foreground" data-testid="text-cannot">
              {further > 0 ? `${count(further, "other number")} behind it would have to be further off. ` : ""}
              {cannot > 0 ? `${count(cannot, "number")} behind it cannot do it alone, not even ten times larger or smaller.` : ""}
            </p>
          ) : null}
        </div>
      ) : null}

      {near !== "same" ? (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">Or</h3>
          <button type="button" className={choice(verdict?.kind === "missing")} onClick={() => onVerdict({ kind: "missing", what: verdict?.kind === "missing" ? verdict.what : "" })} aria-pressed={verdict?.kind === "missing"} data-testid="button-missing">
            The model leaves something out
          </button>
          {verdict?.kind === "missing" ? (
            <Input aria-label="What is missing" placeholder="What is it?" value={verdict.what} onChange={(event) => onVerdict({ kind: "missing", what: event.target.value })} data-testid="input-missing" />
          ) : null}
          <button type="button" className={choice(verdict?.kind === "model")} onClick={() => onVerdict({ kind: "model" })} aria-pressed={verdict?.kind === "model"} data-testid="button-model-right">
            The model is right, I learned something
          </button>
        </div>
      ) : null}

      <div className="sticky -bottom-5 -mx-5 -mb-5 border-t border-border bg-background px-5 py-3">
      <Button className="gap-1.5" onClick={onNext} data-testid="button-next">
        {near === "same" ? <Check className="h-4 w-4" /> : null}
        {last ? "To the summary" : "Next number"} <ArrowRight className="h-4 w-4" />
      </Button>
      </div>
    </>
  );
}
