import { useState } from "react";
import { Check, Copy, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { closeness, comparedWith, needsText, toCheckText, withUnit, type Answered } from "./words";

/** The line of all guesses reaches from a fifth of the model's number to five times it; further ones stand at its ends. */
const WIDEST = 5;
const MARKS: Array<[number, string]> = [
  [1 / 5, "5 times less"],
  [1 / 2, "half"],
  [1, "the model"],
  [2, "twice"],
  [5, "5 times as much"],
];
const placeOf = (ratio: number) => 50 + 50 * Math.max(-1, Math.min(1, Math.log(ratio) / Math.log(WIDEST)));

/** What all the guesses say together: about who guessed, and about the model. */
export function GuessSummary({ model, answered, skipped, onOpen, onAgain }: { model: string; answered: Answered[]; skipped: number; onOpen: (questionId: string) => void; onAgain: () => void }) {
  const differ = answered.filter(({ argument }) => closeness(argument.guess, argument.value) !== "same");
  const low = differ.filter(({ argument }) => argument.guess < argument.value).length;
  const high = differ.length - low;
  const [some, many] = [Math.min(low, high), Math.max(low, high)];
  // Three to one is a habit, two to one is chance.
  const habit = many >= 3 && many >= some * 3 ? `You mostly expect ${low > high ? "less" : "more"} than the model says (${many} of ${answered.length}).` : null;
  const toCheck = answered.filter(({ verdict }) => verdict && verdict.kind !== "model");
  return (
    <main className="min-h-0 flex-1 overflow-y-auto" data-testid="guess-summary">
      <div className="mx-auto max-w-4xl space-y-8 p-8">
        <section>
          <h2 className="text-xl font-semibold">
            {answered.length === 0 ? "No guesses yet" : `You and the model agree on ${answered.length - differ.length} of ${answered.length} numbers`}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {habit} {skipped > 0 ? `${skipped} skipped.` : ""}
          </p>
          <div className="mt-5">
            {answered.map(({ question, argument }) => {
              const at = placeOf(argument.guess / argument.value);
              const same = closeness(argument.guess, argument.value) === "same";
              return (
                <button key={question.id} type="button" onClick={() => onOpen(question.id)} className="grid w-full grid-cols-[17rem_minmax(0,1fr)] items-center gap-4 rounded-md py-1.5 text-left hover:bg-fg/5" data-testid="row-guess">
                  <span className="min-w-0 pl-2">
                    <span className="block truncate text-sm font-medium">{question.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">{question.element}</span>
                  </span>
                  <span className="relative block h-9">
                    <span className="absolute inset-x-0 top-1/2 h-px bg-fg/15" />
                    <span className="absolute top-0 h-full w-px bg-fg/60" style={{ left: "50%" }} />
                    <span className={`absolute top-1/2 h-1 -translate-y-1/2 ${same ? "bg-primary" : "bg-warning"}`} style={{ left: `${Math.min(50, at)}%`, width: `${Math.abs(at - 50)}%` }} />
                    <span className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-primary bg-background" style={{ left: `${at}%` }} />
                    <span className={`absolute top-1/2 -translate-y-1/2 whitespace-nowrap px-2 text-xs ${at < 50 ? "" : "-translate-x-full"}`} style={{ left: "50%" }}>
                      <span className="bg-background px-1">{withUnit(argument.value, question.unit)}</span>
                    </span>
                  </span>
                </button>
              );
            })}
            {answered.length > 0 ? (
              <div className="grid grid-cols-[17rem_minmax(0,1fr)] gap-4 text-xs text-muted-foreground" aria-hidden>
                <span />
                <span className="relative block h-5">
                  {MARKS.map(([ratio, label]) => (
                    <span key={label} className="absolute whitespace-nowrap" style={{ left: `${placeOf(ratio)}%`, transform: `translateX(-${placeOf(ratio)}%)` }}>
                      {label}
                    </span>
                  ))}
                </span>
              </div>
            ) : null}
          </div>
        </section>

        {toCheck.length > 0 ? (
          <section>
            <div className="flex items-center gap-3">
              <h2 className="text-base font-semibold">Worth checking in the model</h2>
              <span className="ml-auto">
                <CopyButton text={toCheckText(model, answered)}>Copy as text</CopyButton>
              </span>
            </div>
            <ul className="mt-2 divide-y divide-border text-sm" data-testid="list-to-check">
              {toCheck.map(({ question, argument, verdict }) => (
                <li key={question.id} className="py-2.5">
                  <span className="font-medium">
                    {verdict?.kind === "way"
                      ? `${verdict.way.name} of ${verdict.way.of}: ${needsText(verdict.way)}?`
                      : verdict?.kind === "together"
                        ? `All numbers behind the ${question.name}: each ${Math.round(verdict.off * 100)} % off?`
                        : `Missing in the model${verdict?.kind === "missing" && verdict.what ? `: ${verdict.what}` : ""}`}
                  </span>
                  <span className="block text-muted-foreground">
                    Because you expected {withUnit(argument.guess, question.unit)} as {question.name} of {question.element}, {comparedWith(argument.guess, argument.value)} than the model&apos;s {withUnit(argument.value, question.unit)}.
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <Button variant="ghost" size="sm" className="gap-1.5" onClick={onAgain} data-testid="button-again">
          <RotateCcw className="h-3.5 w-3.5" /> Start again
        </Button>
      </div>
    </main>
  );
}

/** Copies a text, and says so for a moment. */
function CopyButton({ text, children }: { text: string; children: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="outline"
      size="sm"
      className="gap-1.5"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      data-testid="button-copy-to-check"
    >
      {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} {copied ? "Copied" : children}
    </Button>
  );
}
