import { useEffect, useMemo, useRef, useState } from "react";
import { CornerDownLeft, X } from "lucide-react";
import type { InterviewAnswer, InterviewQuestion } from "@shared/interview";
import { Button } from "@/components/ui/button";
import { readNumber } from "./turn";

/*
 * Experiment ("the model asks you"): one question, as a sentence with a gap
 * to fill. Mounted anew for every question (its key is the question's).
 */

type Pick = NonNullable<InterviewAnswer["picks"]>[number];
const MOST_SHOWN = 9;

/** An answer to this question, with the question's own words in it. */
export const answerTo = (question: InterviewQuestion, reply: InterviewAnswer["reply"], said: Partial<Pick & { value: string }> & { picks?: Pick[] } = {}): InterviewAnswer => ({
  key: question.key,
  kind: question.kind,
  before: question.before,
  after: question.after,
  ...(question.elementId ? { elementId: question.elementId } : {}),
  ...(question.typeId ? { typeId: question.typeId } : {}),
  ...(question.relationId ? { relationId: question.relationId, ...(question.direction ? { direction: question.direction } : {}) } : {}),
  ...(question.linkTo ? { linkTo: question.linkTo } : {}),
  ...(question.attribute ? { attribute: question.attribute } : {}),
  reply,
  ...(said.picks ? { picks: said.picks } : {}),
  ...(said.value !== undefined ? { value: said.value } : {}),
});

export function AskCard({ question, busy, onAnswer }: { question: InterviewQuestion; busy: boolean; onAnswer: (answer: InterviewAnswer) => void }) {
  const [text, setText] = useState("");
  const [picks, setPicks] = useState<Pick[]>([]);
  const [newType, setNewType] = useState(question.newTypes[0]?.id ?? "");
  const [problem, setProblem] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);

  const typed = text.trim();
  const isValue = question.kind === "value";
  const typeLabel = question.newTypes.find((type) => type.id === newType)?.label ?? question.typeName;
  const matches = useMemo(() => {
    const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
    return question.candidates.filter((candidate) => !picks.some((pick) => pick.id === candidate.id) && words.every((word) => candidate.name.toLowerCase().includes(word)));
  }, [question.candidates, picks, typed]);
  const exact = matches.find((candidate) => candidate.name.toLowerCase() === typed.toLowerCase());
  // Two elements of one name are possible, but not made by accident here.
  const canBeNew = typed !== "" && !exact && question.newTypes.length > 0 && !picks.some((pick) => pick.name.toLowerCase() === typed.toLowerCase());

  const give = (given: Pick[]) => onAnswer(answerTo(question, "given", { picks: given }));
  const take = (pick: Pick) => {
    if (busy) return;
    if (!question.many) return give([pick]);
    setPicks([...picks, pick]);
    setText("");
    input.current?.focus();
  };
  const typedPick = (): Pick | null => {
    if (exact) return { id: exact.id, name: exact.name, typeId: exact.typeId };
    return canBeNew ? { id: `node_${crypto.randomUUID()}`, name: typed, typeId: newType } : null;
  };
  const say = (value: string) => {
    if (!busy) onAnswer(answerTo(question, "given", { value }));
  };
  const enter = () => {
    if (busy) return;
    if (isValue) {
      if (!typed) return;
      const value = question.input === "number" ? readNumber(typed) : typed;
      if (value === null) setProblem("That is not a number. Write it like 450 or 12.5.");
      else say(value);
      return;
    }
    const pick = typedPick();
    if (pick) take(pick);
    else if (!typed && picks.length > 0) give(picks);
  };
  const next = () => {
    if (isValue) return enter();
    const pick = typedPick();
    const all = pick ? [...picks, pick] : picks;
    if (all.length > 0) give(all);
  };

  const choices = question.input === "boolean" ? [{ value: "true", label: "Yes" }, { value: "false", label: "No" }] : question.input === "list" ? (question.options ?? []).map((option) => ({ value: option, label: option })) : null;
  const gap = (
    <span className="inline-flex max-w-full flex-wrap items-center gap-1.5 align-middle">
      {picks.map((pick) => (
        <span key={pick.id} className="inline-flex items-center gap-1 rounded-lg bg-accent-subtle px-2 py-0.5 text-accent-text">
          {pick.name}
          <button type="button" aria-label={`Take ${pick.name} out`} onClick={() => setPicks(picks.filter((other) => other.id !== pick.id))} className="rounded p-0.5 hover:bg-fg/10">
            <X className="h-3.5 w-3.5" />
          </button>
        </span>
      ))}
      {choices ? (
        <span className="inline-block w-28 border-b-2 border-dashed border-warning" aria-hidden>
          &nbsp;
        </span>
      ) : (
        <input
          ref={input}
          type={question.input === "date" ? "date" : "text"}
          inputMode={question.input === "number" ? "decimal" : undefined}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setProblem("");
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            enter();
          }}
          aria-label={[question.before, "…", question.after].filter(Boolean).join(" ")}
          placeholder={isValue ? "" : picks.length > 0 ? "and … or Enter" : question.typeName}
          className={`${question.input === "number" ? "w-36" : "w-64"} max-w-full border-b-2 border-dashed border-warning bg-transparent px-1 pb-0.5 font-semibold outline-none placeholder:font-normal placeholder:text-subtle-foreground focus:border-solid`}
          data-testid="input-gap"
        />
      )}
    </span>
  );

  return (
    <div data-testid="ask-card">
      <p className="text-[1.65rem] font-medium leading-[1.55] tracking-tight" data-testid="text-question">
        {question.before} {gap} {question.after}
      </p>
      <p className="mt-2 text-sm text-muted-foreground" data-testid="text-why">
        {question.why}
        {question.others ? <span> Among the others: {question.others}</span> : null}
      </p>
      {problem ? <p className="mt-2 text-sm text-destructive">{problem}</p> : null}

      <div className="mt-4 flex min-h-[2.25rem] flex-wrap items-center gap-1.5" data-testid="list-choices">
        {choices?.map((choice) => (
          <Button key={choice.value} variant="outline" size="sm" disabled={busy} onClick={() => say(choice.value)}>
            {choice.label}
          </Button>
        ))}
        {canBeNew ? (
          <span className="inline-flex items-center rounded-md border border-accent-text/40 bg-accent-subtle text-sm text-accent-text">
            <button type="button" className="px-2.5 py-1.5 font-medium" onClick={() => take(typedPick()!)} data-testid="button-new-element">
              New: {typed}
            </button>
            {question.newTypes.length > 1 ? (
              <select value={newType} onChange={(event) => setNewType(event.target.value)} className="mr-1 rounded bg-transparent py-1 text-sm" aria-label="Its type" data-testid="select-new-type">
                {question.newTypes.map((type) => (
                  <option key={type.id} value={type.id}>
                    {type.label}
                  </option>
                ))}
              </select>
            ) : (
              <span className="pr-2.5 text-xs">{typeLabel}</span>
            )}
          </span>
        ) : null}
        {!isValue
          ? matches.slice(0, MOST_SHOWN).map((candidate) => (
              <button
                key={candidate.id}
                type="button"
                disabled={busy}
                onClick={() => take({ id: candidate.id, name: candidate.name, typeId: candidate.typeId })}
                className="rounded-md border border-border bg-card px-2.5 py-1.5 text-sm hover:border-accent-text/50 hover:bg-accent"
              >
                {candidate.name}
              </button>
            ))
          : null}
        {!isValue && matches.length > MOST_SHOWN ? <span className="px-1 text-xs text-muted-foreground">and {matches.length - MOST_SHOWN} more, type to find them</span> : null}
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-2">
        {choices ? null : (
          <Button onClick={next} disabled={busy || (!typed && picks.length === 0)} className="gap-1.5" data-testid="button-next-question">
            Next <CornerDownLeft className="h-3.5 w-3.5" />
          </Button>
        )}
        {question.kind === "name" ? null : (
          <Button variant="outline" disabled={busy} onClick={() => onAnswer(answerTo(question, "none"))} data-testid="button-answer-none">
            {isValue ? "Does not apply" : "Nothing"}
          </Button>
        )}
        <Button variant="outline" disabled={busy} onClick={() => onAnswer(answerTo(question, "unknown"))} data-testid="button-answer-unknown">
          I don’t know
        </Button>
        <Button variant="ghost" disabled={busy} onClick={() => onAnswer(answerTo(question, "later"))} data-testid="button-answer-later">
          Something else
        </Button>
      </div>
    </div>
  );
}
