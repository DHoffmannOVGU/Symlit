import { Trash2 } from "lucide-react";
import { closestFact, implications, kindsOf, type Distinction, type Fact } from "@shared/odd-one-out";
import type { GraphElement } from "@shared/related-formula";
import { cn } from "@/lib/utils";
import { count, listed } from "./session";

/*
 * What was said so far: each distinction with what the model has to say about
 * it, what always comes together, and the kinds of element that come out.
 */

interface Props {
  typeName: string;
  elements: Map<string, GraphElement>;
  facts: Fact[];
  distinctions: Distinction[];
  chosen: Set<string>;
  onChoose: (id: string, on: boolean) => void;
  onRemove: (id: string) => void;
}

/** Names shown per kind before the rest is counted. */
const MOST_NAMES = 9;
const MOST_IMPLICATIONS = 4;

export function Findings({ typeName, elements, facts, distinctions, chosen, onChoose, onRemove }: Props) {
  const ids = Array.from(elements.keys());
  const name = (id: string) => elements.get(id)?.name.trim() || "(no name)";
  if (distinctions.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        What you say sets the elements apart collects here, with whether the model knows it already. Nothing is written into the model until you say so.
      </p>
    );
  }
  const kinds = kindsOf(ids, distinctions);
  const together = implications(distinctions).slice(0, MOST_IMPLICATIONS);
  return (
    <div className="space-y-6">
      <ol className="space-y-3" data-testid="list-distinctions">
        {distinctions.map((distinction, index) => {
          const match = distinction.kept ? null : closestFact(facts, distinction.sides);
          const missed = match ? [...match.exceptions, ...match.silent] : [];
          const sides = Object.values(distinction.sides);
          return (
            <li key={distinction.id} className="group flex gap-2 text-sm">
              <span className="w-4 shrink-0 text-right tabular-nums text-muted-foreground">{index + 1}</span>
              <div className="min-w-0 flex-1">
                <p className="leading-snug">
                  <b className="text-accent-text">{distinction.a}</b> <span className="text-muted-foreground">({sides.filter((side) => side === "a").length}) or</span> <b className="text-warning">{distinction.b}</b>{" "}
                  <span className="text-muted-foreground">({sides.filter((side) => side === "b").length})</span>
                </p>
                {distinction.kept ? (
                  <p className="text-success">In the model now, as “{distinction.name}”.</p>
                ) : match && missed.length === 0 ? (
                  <p className="text-muted-foreground">{match.fact.chosen ? `The model knows it: “${match.a}”.` : `Fits “${match.a}”. The same thing, or a coincidence?`}</p>
                ) : match ? (
                  <p className="text-muted-foreground">
                    Nearly “{match.a}”. <span className="text-fg">Not so: {listed(missed.map(name))}.</span>
                  </p>
                ) : (
                  <p className="font-medium text-success">New: nothing in the model says this.</p>
                )}
                {!distinction.kept ? (
                  <label className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                    <input type="checkbox" checked={chosen.has(distinction.id)} onChange={(event) => onChoose(distinction.id, event.target.checked)} data-testid="check-keep" />
                    make it an attribute of {typeName}
                    {distinction.name ? `, “${distinction.name}”` : ""}
                  </label>
                ) : null}
              </div>
              <button type="button" onClick={() => onRemove(distinction.id)} className="self-start rounded p-1 text-subtle-foreground hover:bg-fg/10 hover:text-fg" aria-label={`Remove “${distinction.a} or ${distinction.b}”`}>
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </li>
          );
        })}
      </ol>
      {together.length > 0 ? (
        <section data-testid="list-together">
          <h3 className="mb-1.5 text-sm font-semibold">What goes together</h3>
          <ul className="space-y-1 text-sm">
            {together.map(({ from, to, count: many, both }) => (
              <li key={`${from} ${to}`}>
                <b>{from}</b>: always <b>{to}</b> too{both ? ", and the other way round" : ""} <span className="text-muted-foreground">({many} of {many})</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <section data-testid="list-kinds">
        <h3 className="text-sm font-semibold">
          {kinds.length === ids.length ? `Every ${typeName} is one of its own` : `${count(kinds.length, "kind")} of ${typeName}, the way you see them`}
        </h3>
        <div className="mt-2 space-y-1">
          <div className="flex gap-2 text-[11px] text-muted-foreground" aria-hidden>
            {distinctions.map((distinction, index) => (
              <span key={distinction.id} className="w-3.5 text-center">
                {index + 1}
              </span>
            ))}
          </div>
          {kinds.map((kind) => (
            <div key={kind.ids[0]} className="flex items-start gap-2 text-sm">
              {kind.sides.map((side, index) => (
                <span
                  key={distinctions[index].id}
                  title={side === "a" ? distinctions[index].a : side === "b" ? distinctions[index].b : "neither, or not said"}
                  className={cn("mt-0.5 h-3.5 w-3.5 shrink-0 rounded-sm", side === "a" ? "bg-accent-text" : side === "b" ? "bg-warning" : "border border-dashed border-subtle-foreground")}
                />
              ))}
              <span className="ml-1 leading-snug">{listed(kind.ids.map(name), MOST_NAMES)}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
