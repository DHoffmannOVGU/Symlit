import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, Undo2, Wand2 } from "lucide-react";
import { closestFact, type Fact, type Side } from "@shared/odd-one-out";
import type { GraphElement } from "@shared/related-formula";
import { ElementIcon } from "@/components/symbols/ElementIcon";
import { Button } from "@/components/ui/button";
import { elementInk, elementTint } from "@/lib/element-colors";
import { cn } from "@/lib/utils";
import { count, listed, type Model, type Round } from "./session";
import { useFlip } from "./use-flip";

/*
 * The table the elements lie on: first three cards, of which one is pushed
 * away; then the words for both sides; then all the others, one by one, to
 * the left or to the right.
 */

interface Props {
  typeName: string;
  elements: Map<string, GraphElement>;
  looks: Model["looks"];
  facts: Fact[];
  round: Round;
  onChange: (round: Round) => void;
  onNext: () => void;
  onDone: (round: Round) => void;
}

export function Table(props: Props) {
  const { round } = props;
  const table = useRef<HTMLDivElement>(null);
  useFlip(table, `${round.id} ${round.step} ${round.odd} ${JSON.stringify(round.sides)}`);
  return (
    <div ref={table} className="flex min-h-0 flex-1 flex-col">
      {round.step === "sort" ? <Sort {...props} /> : <Compare {...props} />}
    </div>
  );
}

const shown = (value: string | number | undefined, fact: Fact) =>
  value === undefined ? "–" : fact.kind === "date" ? new Date(value).toISOString().slice(0, 10) : typeof value === "number" ? `${value.toLocaleString("en-GB", { maximumSignificantDigits: 4 })} ${fact.unit}`.trim() : value;

function Compare({ typeName, elements, looks, facts, round, onChange, onNext }: Props) {
  const [peek, setPeek] = useState(false);
  const { three, odd } = round;
  const pair = three.filter((id) => id !== odd);
  const differing = facts.filter((fact) => new Set(three.map((id) => fact.values.get(id))).size > 1).slice(0, 6);
  const name = (id: string) => elements.get(id)?.name.trim() || "(no name)";
  const card = (id: string) => {
    const element = elements.get(id);
    const look = looks[id] ?? {};
    const color = look.color ?? "#64748b";
    return (
      <button
        key={id}
        type="button"
        data-flip={id}
        data-testid="card-element"
        aria-pressed={odd === id}
        onClick={() => onChange({ ...round, odd: id, step: "name" })}
        className={cn(
          "relative flex min-h-[9.5rem] w-52 flex-col items-center gap-2 rounded-lg border-2 bg-node px-4 py-4 text-center shadow-sm transition-colors",
          odd === id ? "border-warning" : odd ? "border-accent-text" : "border-node-border hover:border-warning",
        )}
      >
        <span className="flex h-10 w-10 items-center justify-center rounded-md" style={{ background: elementTint(color), color: elementInk(color) }}>
          <ElementIcon name={look.icon} className="h-5 w-5" />
        </span>
        <span className="text-balance text-base font-semibold leading-tight">{name(id)}</span>
        {element?.description ? <span className="line-clamp-2 text-xs text-muted-foreground">{element.description}</span> : null}
        {peek && differing.length > 0 ? (
          <span className="w-full space-y-0.5 border-t border-border pt-2 text-left text-xs">
            {differing.map((fact) => (
              <span key={fact.key} className="flex justify-between gap-2">
                <span className="truncate text-muted-foreground">{fact.label}</span>
                <span className="max-w-[60%] shrink-0 truncate">{shown(fact.values.get(id), fact)}</span>
              </span>
            ))}
          </span>
        ) : null}
      </button>
    );
  };
  const ready = !!round.a.trim() && !!round.b.trim() && round.a.trim().toLowerCase() !== round.b.trim().toLowerCase();
  return (
    <div className="flex flex-1 flex-col items-center px-6 pt-10">
      <h2 className="text-balance text-center text-2xl font-semibold" data-testid="text-task">
        {odd ? `What do the two on the left have in common that ${name(odd)} does not?` : `Two of these are alike in a way the third is not. Which one is different?`}
      </h2>
      <p className="mt-2 text-sm text-muted-foreground">
        {odd ? "Say it in your own words. There is no right answer, only yours." : `Any difference counts, as long as it matters to you when you think of a ${typeName}.`}
      </p>
      <form
        className="mt-9 w-full"
        onSubmit={(event) => {
          event.preventDefault();
          if (!ready || !odd) return;
          onChange({ ...round, a: round.a.trim(), b: round.b.trim(), name: round.name.trim(), step: "sort", sides: { [pair[0]]: "a", [pair[1]]: "a", [odd]: "b" }, placed: [] });
        }}
      >
        <div className={cn("flex flex-wrap items-start justify-center", odd ? "gap-x-16 gap-y-8" : "gap-6")}>
          {odd ? (
            <>
              <div className="flex w-[27rem] flex-col gap-5">
                <div className="flex items-start gap-4">{pair.map(card)}</div>
                <Words key={odd} side="a" label="These two are …" value={round.a} onChange={(a) => onChange({ ...round, a })} placeholder="e.g. close to the water" focus />
              </div>
              <div className="flex w-52 flex-col gap-5">
                {card(odd)}
                <Words side="b" label="… and this one is …" value={round.b} onChange={(b) => onChange({ ...round, b })} placeholder="e.g. inland" />
              </div>
            </>
          ) : (
            three.map(card)
          )}
        </div>
        {odd ? (
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              So they differ in their
              <input
                value={round.name}
                onChange={(event) => onChange({ ...round, name: event.target.value })}
                placeholder="location"
                className="h-9 w-40 rounded-md border border-input bg-card px-2 text-sm text-fg"
                data-testid="input-difference-name"
              />
              (if there is a word for it)
            </label>
            <Button type="submit" disabled={!ready} data-testid="button-sort">
              Now the others <ArrowRight className="ml-1 h-4 w-4" />
            </Button>
          </div>
        ) : null}
      </form>
      <div className="mt-8 flex items-center gap-2">
        {odd ? (
          <Button variant="ghost" size="sm" onClick={() => onChange({ ...round, odd: undefined, step: "pick" })}>
            <Undo2 className="mr-1 h-3.5 w-3.5" /> Another one is different
          </Button>
        ) : (
          <Button variant="outline" size="sm" onClick={onNext} data-testid="button-other-three">
            Nothing comes to mind, show me three others
          </Button>
        )}
        <Button variant="ghost" size="sm" onClick={() => setPeek(!peek)} data-testid="button-peek">
          {peek ? "Hide what the model says" : "What does the model say?"}
        </Button>
      </div>
      {peek && differing.length === 0 ? <p className="mt-2 text-sm text-warning">Nothing. To the model these three are the same but for their names.</p> : null}
    </div>
  );
}

function Words({ side, label, value, onChange, placeholder, focus }: { side: "a" | "b"; label: string; value: string; onChange: (value: string) => void; placeholder: string; focus?: boolean }) {
  return (
    <label className="block text-sm font-medium">
      <span className={side === "a" ? "text-accent-text" : "text-warning"}>{label}</span>
      <input
        autoFocus={focus}
        value={value}
        maxLength={120}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className={cn("mt-1 h-11 w-full border-b-2 bg-transparent text-lg outline-none placeholder:text-subtle-foreground", side === "a" ? "border-accent-text" : "border-warning")}
        data-testid={`input-words-${side}`}
      />
    </label>
  );
}

/** So many must be at each side before the model offers to go on by itself. */
const BEFORE_OFFER = 3;

function Sort({ typeName, elements, looks, facts, round, onChange, onDone }: Props) {
  const ids = useMemo(() => Array.from(elements.keys()), [elements]);
  const heap = ids.filter((id) => !round.sides[id]);
  const current = heap[0];
  const at = (side: Side) => [...round.three, ...round.placed].filter((id, index, all) => all.indexOf(id) === index && round.sides[id] === side);
  const name = (id: string) => elements.get(id)?.name.trim() || "(no name)";
  const match = useMemo(() => closestFact(facts, round.sides), [facts, round.sides]);
  const offer = match && match.exceptions.length + match.silent.length === 0 && Math.min(at("a").length, at("b").length) >= BEFORE_OFFER && heap.some((id) => match.sideOf(id)) ? match : null;

  const place = (side: Side) => {
    if (current) onChange({ ...round, sides: { ...round.sides, [current]: side }, placed: [...round.placed, current] });
  };
  const back = (id: string | undefined) => {
    if (!id) return;
    const { [id]: _taken, ...sides } = round.sides;
    onChange({ ...round, sides, placed: round.placed.filter((other) => other !== id) });
  };
  const turn = (id: string) => onChange({ ...round, sides: { ...round.sides, [id]: round.sides[id] === "a" ? "b" : "a" } });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === "ArrowLeft") place("a");
      else if (event.key === "ArrowRight") place("b");
      else if (event.key === "ArrowDown") place("none");
      else if (event.key === "Backspace") back(round.placed[round.placed.length - 1]);
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const pile = (side: "a" | "b") => (
    <section className={cn("flex min-h-0 flex-col rounded-lg border-2 p-3", side === "a" ? "border-accent-text/50 bg-accent-subtle/50" : "border-warning/50 bg-warning/5")} data-testid={`pile-${side}`}>
      <h3 className={cn("text-balance text-lg font-semibold leading-tight", side === "a" ? "text-accent-text" : "text-warning")}>{side === "a" ? round.a : round.b}</h3>
      <p className="mb-2 text-xs text-muted-foreground">{at(side).length}</p>
      <div className="flex min-h-0 flex-wrap content-start gap-1.5 overflow-y-auto">
        {at(side).map((id) => (
          <button key={id} type="button" data-flip={id} onClick={() => turn(id)} title="Click to put it on the other side" className="relative rounded-md border border-node-border bg-node px-2 py-1 text-left text-sm hover:border-fg/40">
            {name(id)}
          </button>
        ))}
      </div>
    </section>
  );
  const look = (current && looks[current]) || {};
  const color = look.color ?? "#64748b";
  const unsure = at("none");
  return (
    <div className="flex min-h-0 flex-1 flex-col px-6 pb-5 pt-6">
      <h2 className="text-center text-xl font-semibold" data-testid="text-task">
        {current ? `And the other ${ids.length - round.three.length} ${typeName} elements?` : "All of them have a place."}
      </h2>
      <div className="mt-5 grid min-h-0 flex-1 grid-cols-[1fr_minmax(15rem,1fr)_1fr] gap-5">
        {pile("a")}
        <div className="flex min-h-0 flex-col items-center gap-3">
          {current ? (
            <>
              <div key={current} data-flip={current} className="relative flex min-h-[10rem] w-full max-w-[17rem] flex-col items-center justify-center gap-2 rounded-lg border-2 border-node-border bg-node px-4 py-5 text-center shadow-md" data-testid="card-current">
                <span className="flex h-10 w-10 items-center justify-center rounded-md" style={{ background: elementTint(color), color: elementInk(color) }}>
                  <ElementIcon name={look.icon} className="h-5 w-5" />
                </span>
                <span className="text-balance text-lg font-semibold leading-tight">{name(current)}</span>
              </div>
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => place("a")} aria-label={round.a} title={round.a} data-testid="button-side-a">
                  <ArrowLeft className="h-4 w-4 text-accent-text" />
                </Button>
                <Button variant="outline" onClick={() => place("none")} title="Neither, or I do not know" data-testid="button-side-none">
                  <ArrowDown className="mr-1 h-4 w-4" /> neither
                </Button>
                <Button variant="outline" onClick={() => place("b")} aria-label={round.b} title={round.b} data-testid="button-side-b">
                  <ArrowRight className="h-4 w-4 text-warning" />
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">{count(heap.length, "element")} left. The arrow keys work too.</p>
            </>
          ) : null}
          {offer ? (
            <div className="w-full max-w-[17rem] rounded-md border border-border bg-card p-3 text-sm" data-testid="box-offer">
              <p>
                So far this is the same as <b>“{offer.a}”</b>.
              </p>
              <Button
                size="sm"
                variant="outline"
                className="mt-2 h-auto whitespace-normal py-1 text-left"
                onClick={() => {
                  const rest = heap.filter((id) => offer.sideOf(id));
                  onChange({ ...round, sides: { ...round.sides, ...Object.fromEntries(rest.map((id) => [id, offer.sideOf(id)!])) }, placed: [...round.placed, ...rest] });
                }}
                data-testid="button-sort-rest"
              >
                <Wand2 className="mr-1.5 h-3.5 w-3.5 shrink-0" /> Sort the rest by it, I will check
              </Button>
            </div>
          ) : null}
          {unsure.length > 0 ? (
            <div className="flex min-h-0 w-full flex-wrap justify-center gap-1.5 overflow-y-auto">
              {unsure.map((id) => (
                <button key={id} type="button" data-flip={id} onClick={() => back(id)} title="Click to decide again" className="relative rounded-md border border-dashed border-border px-2 py-0.5 text-xs text-muted-foreground hover:text-fg">
                  {name(id)}
                </button>
              ))}
            </div>
          ) : null}
          <div className="mt-auto flex flex-col items-center gap-2">
            {!current && match ? (
              <p className="text-balance text-center text-sm" data-testid="text-match">
                {match.exceptions.length + match.silent.length === 0 ? (
                  match.fact.chosen ? (
                    <>
                      The model knows this already: <b>“{match.a}”</b>.
                    </>
                  ) : (
                    <>
                      The model has something that fits, <b>“{match.a}”</b>. The same thing, or a coincidence?
                    </>
                  )
                ) : (
                  <>
                    Nearly the same as <b>“{match.a}”</b>. Except {listed([...match.exceptions, ...match.silent].map(name))}.
                  </>
                )}
              </p>
            ) : !current ? (
              <p className="text-balance text-center text-sm" data-testid="text-match">
                Nothing in the model says this. It is <b>new</b>.
              </p>
            ) : null}
            <Button onClick={() => onDone(round)} variant={current ? "ghost" : "default"} data-testid="button-done">
              {current ? "Enough, leave the rest open" : "Three others"}
            </Button>
            {round.placed.length > 0 ? (
              <Button variant="ghost" size="sm" onClick={() => back(round.placed[round.placed.length - 1])}>
                <Undo2 className="mr-1 h-3.5 w-3.5" /> Take the last one back
              </Button>
            ) : (
              <Button variant="ghost" size="sm" onClick={() => onChange({ ...round, step: "name" })}>
                <Undo2 className="mr-1 h-3.5 w-3.5" /> Other words
              </Button>
            )}
          </div>
        </div>
        {pile("b")}
      </div>
    </div>
  );
}
