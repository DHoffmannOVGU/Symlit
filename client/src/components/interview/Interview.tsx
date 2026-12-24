import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, Copy, Undo2 } from "lucide-react";
import { openQuestionsText, sayAnswer, type InterviewAnswer } from "@shared/interview";
import { Button } from "@/components/ui/button";
import { apiRequest } from "@/lib/queryClient";
import { AskCard } from "./AskCard";
import { InterviewPicture } from "./InterviewPicture";
import type { Effect, Turn } from "./turn";

/*
 * Experiment: the model asks, the answers build it (shared/interview.ts). The
 * question and what was said on the left, the picture it becomes on the
 * right. The answers are only a list in this browser until they are kept.
 */

const storageKey = (projectId: number) => `symlit:interview:${projectId}`;
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const number = (value: number) => value.toLocaleString("en-GB", { maximumSignificantDigits: Math.abs(value) >= 1000 ? 8 : 4 });

function readStored(projectId: number): InterviewAnswer[] {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(storageKey(projectId)) ?? "[]");
    return Array.isArray(stored) ? (stored as InterviewAnswer[]) : [];
  } catch {
    return [];
  }
}

export function Interview({ projectId, projectName }: { projectId: number; projectName: string }) {
  const queryClient = useQueryClient();
  const [answers, setAnswers] = useState<InterviewAnswer[]>(() => readStored(projectId));
  const [about, setAbout] = useState("");
  const [kept, setKept] = useState<{ viewId: number; viewName: string } | null>(null);
  const [keeping, setKeeping] = useState(false);
  const [problem, setProblem] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    try {
      window.localStorage.setItem(storageKey(projectId), JSON.stringify(answers));
    } catch {
      // Without storage the talk lasts as long as the page.
    }
  }, [projectId, answers]);

  // Who would know does not change what is asked next.
  const said = answers.map(({ ask: _ask, ...answer }) => answer);
  const turn = useQuery({
    queryKey: ["interview", projectId, said, about, kept?.viewId],
    queryFn: async () => (await (await apiRequest("POST", `/api/projects/${projectId}/interview`, { answers: said, ...(about ? { about } : {}) })).json()) as Turn,
    placeholderData: keepPreviousData,
    staleTime: Infinity,
  });
  const data = turn.data;
  const busy = turn.isPlaceholderData || turn.isFetching || keeping;
  const change = (next: InterviewAnswer[]) => {
    setAnswers(next);
    setKept(null);
    setProblem("");
  };

  const log = useRef<HTMLOListElement>(null);
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [answers.length]);

  const keep = async () => {
    setKeeping(true);
    setProblem("");
    try {
      const day = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long" });
      const result = await (await apiRequest("POST", `/api/projects/${projectId}/interview/keep`, { answers: said, viewName: `Interview, ${day}` })).json();
      // What is meant to be empty, and what somebody else has to say, is not in the model: it stays here.
      setAnswers(answers.filter((answer) => answer.reply === "none" || answer.reply === "unknown"));
      setKept(result);
      // The editor reads the diagrams, their contents and the project anew.
      await queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] !== "interview" });
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "The answers could not be kept.");
    } finally {
      setKeeping(false);
    }
  };

  const open = answers.filter((answer) => answer.reply === "unknown").length;
  const counts = data?.counts;
  const something = !!counts && counts.elements + counts.relationships + counts.values > 0;

  return (
    <div className="flex h-screen flex-col bg-background text-fg" data-testid="page-interview">
      <header className="flex flex-wrap items-center gap-2 border-b border-border bg-card px-4 py-2">
        <Button asChild variant="ghost" size="sm" className="gap-1.5">
          <Link href={`/project/${projectId}`}>
            <ArrowLeft className="h-4 w-4" /> Back to the model
          </Link>
        </Button>
        <h1 className="truncate text-sm font-semibold">{projectName}</h1>
        <span className="rounded-full border border-border px-2 py-0.5 text-[11px] uppercase tracking-wide text-muted-foreground">Experiment</span>
        <label className="ml-auto flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">Ask me about</span>
          <select className="h-8 max-w-[18rem] rounded-md border border-input bg-card px-2 text-sm" value={about} onChange={(event) => setAbout(event.target.value)} data-testid="select-about">
            <option value="">whatever matters most</option>
            <optgroup label="Types">
              {data?.subjects.types.map((type) => (
                <option key={type.id} value={type.id}>
                  {type.label} ({type.elements})
                </option>
              ))}
            </optgroup>
            <optgroup label="Elements">
              {data?.subjects.elements.map((element) => (
                <option key={element.id} value={element.id}>
                  {element.name}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
        <Button size="sm" className="gap-1.5" disabled={!something || busy} onClick={keep} data-testid="button-keep-interview">
          <Check className="h-3.5 w-3.5" /> Put it into the model
        </Button>
      </header>

      <main className="grid min-h-0 flex-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
        <div className="flex min-h-0 flex-col border-r border-border">
          <section className="px-8 pb-6 pt-7" aria-live="polite">
            {kept ? (
              <p className="mb-4 rounded-md border border-success/40 bg-success/10 px-3 py-2 text-sm" data-testid="text-kept">
                It is in the model now, as the diagram{" "}
                <Link href={`/project/${projectId}/view/${kept.viewId}`} className="font-medium text-accent-text underline underline-offset-2">
                  {kept.viewName}
                </Link>
                . We can go on.
              </p>
            ) : null}
            {problem ? <p className="mb-4 text-sm text-destructive">{problem}</p> : null}
            {data?.effect ? <EffectLine effect={data.effect} /> : null}
            {!data ? (
              <p className="text-sm text-muted-foreground">{turn.isError ? "The model could not be read." : "Thinking about what to ask…"}</p>
            ) : data.question ? (
              <AskCard key={data.question.key} question={data.question} busy={busy} onAnswer={(answer) => change([...answers, answer])} />
            ) : (
              <p className="text-xl" data-testid="text-no-question">
                {data.subjects.types.length === 0 ? "This model builds on no metamodel, so there is nothing to ask by." : "I have nothing left to ask. Pick something to talk about above, or look at what was said."}
              </p>
            )}
          </section>

          <section className="flex min-h-0 flex-1 flex-col border-t border-border bg-card px-8 py-3">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <h2 className="font-semibold uppercase tracking-wide">What you said</h2>
              {counts && something ? (
                <span data-testid="text-interview-counts">
                  {[counts.elements ? count(counts.elements, "new element") : "", counts.relationships ? count(counts.relationships, "relationship") : "", counts.values ? count(counts.values, "value") : ""].filter(Boolean).join(", ")}
                </span>
              ) : null}
              {data ? (
                <span className="ml-auto" title={`${data.open} things could be asked in all`}>
                  {data.worthAsking > 0 ? `${count(data.worthAsking, "question")} worth asking` : "Only small things left to ask"}
                </span>
              ) : null}
              {open > 0 ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-6 gap-1 px-2 text-xs"
                  onClick={async () => {
                    await navigator.clipboard.writeText(openQuestionsText(projectName, answers));
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  }}
                  data-testid="button-copy-open"
                >
                  {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />} {copied ? "Copied" : `Copy ${count(open, "open question")}`}
                </Button>
              ) : null}
            </div>
            <ol ref={log} className="mt-2 min-h-0 flex-1 overflow-y-auto" data-testid="list-said">
              {answers.length === 0 ? <li className="py-1 text-sm text-muted-foreground">Nothing yet. Nothing is written into the model until you say so.</li> : null}
              {answers.map((answer, index) => (
                <Said
                  key={answer.key}
                  answer={answer}
                  onStrike={() => change(answers.filter((_, other) => other !== index))}
                  onAsk={(ask) => setAnswers(answers.map((other, at) => (at === index ? { ...other, ask } : other)))}
                />
              ))}
            </ol>
          </section>
        </div>
        <div className="min-h-[320px] bg-canvas p-3">{data ? <InterviewPicture picture={data.picture} /> : null}</div>
      </main>
    </div>
  );
}

function Said({ answer, onStrike, onAsk }: { answer: InterviewAnswer; onStrike: () => void; onAsk: (ask: string) => void }) {
  const { before, filled, after } = sayAnswer(answer);
  const given = answer.reply === "given";
  return (
    <li className="group flex items-baseline gap-2 border-b border-border/60 py-1.5 text-sm">
      <span className={given ? "" : "text-muted-foreground"}>
        {before} <span className={answer.reply === "unknown" ? "font-semibold text-warning" : given ? "font-semibold text-accent-text" : ""}>{filled}</span> {after}
      </span>
      {answer.reply === "unknown" ? (
        <input
          value={answer.ask ?? ""}
          onChange={(event) => onAsk(event.target.value)}
          placeholder="Who would know?"
          aria-label="Who would know?"
          className="w-48 border-b border-dashed border-warning bg-transparent text-sm outline-none placeholder:text-subtle-foreground"
          data-testid="input-who-knows"
        />
      ) : null}
      <button type="button" onClick={onStrike} className="ml-auto shrink-0 rounded p-0.5 text-subtle-foreground hover:bg-fg/10 hover:text-fg" aria-label={`Take back: ${[before, filled, after].filter(Boolean).join(" ")}`} title="Take it back">
        <Undo2 className="h-3.5 w-3.5" />
      </button>
    </li>
  );
}

/** What the last answer did to the model's numbers and rules. */
function EffectLine({ effect }: { effect: Effect }) {
  const { moved, moreMoved, lost, came, went } = effect;
  if (moved.length + lost.length + came.length + went.length === 0) return null;
  return (
    <ul className="mb-5 space-y-0.5 border-l-2 border-accent-text/60 pl-3 text-sm" data-testid="list-effect">
      {moved.map((entry) => (
        <li key={`${entry.element} ${entry.attribute}`}>
          <span className="text-muted-foreground">
            {entry.attribute} of {entry.element}:
          </span>{" "}
          {entry.before === null ? "" : `${number(entry.before)} → `}
          <span className="font-semibold">{number(entry.value!)}</span> {entry.unit}
        </li>
      ))}
      {moreMoved > 0 ? <li className="text-muted-foreground">and {count(moreMoved, "more number")}</li> : null}
      {came.map((text) => (
        <li key={text} className="text-destructive">
          New issue: {text}
        </li>
      ))}
      {went.map((text) => (
        <li key={text} className="text-success">
          Solved: {text}
        </li>
      ))}
      {lost.length > 0 ? (
        <li className="text-warning">
          {lost[0]}
          {lost.length > 1 ? ` and ${count(lost.length - 1, "more number")}` : ""} cannot be calculated until more is known
        </li>
      ) : null}
    </ul>
  );
}
