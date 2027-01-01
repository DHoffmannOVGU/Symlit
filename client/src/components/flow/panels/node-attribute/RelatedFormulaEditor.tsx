import {
  displayRelatedFormula,
  storeRelatedFormula,
  unlinkedRelatedReferences,
  type AggregateExplanation,
} from "@shared/related-formula";
import type { ReactNode } from "react";
import { Sigma } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { NodeAttribute } from "../../types";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { SumOffer } from "../../utils/sum-offers";
import { useRelatedCalculation } from "../../related/RelatedCalculationProvider";
import { unusedDefaultOf } from "@shared/comparison-advice";
import { FormulaUnitNote } from "./FormulaUnitNote";
import { NewBalanceSpaceButton } from "./NewBalanceSpaceButton";

export interface RelatedFormulaState {
  value?: string;
  error?: string;
  pending?: string;
  explanations?: AggregateExplanation[];
  note?: string;
  /** The unit the formula works out, and units that do not fit (#56). */
  calculatedUnit?: string;
  unitProblems?: string[];
}

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

const percent = (share: number) => `${Number((share * 100).toFixed(share < 0.001 ? 3 : 1))} %`;
const amount = (value: number) => String(Number(value.toFixed(4)));

/** What one aggregate looked at, in a sentence. */
export function describeExplanation(explanation: AggregateExplanation): string {
  if (explanation.routes) {
    const { count, meeting, cutOff, listed } = explanation.routes;
    const parts = [`${plural(count, "route")}, ${meeting} of them ${meeting === 1 ? "meets" : "meet"} the comparison`];
    if (count > listed.length) parts.push(`the ${listed.length} that count most are listed`);
    if (cutOff > 0) parts.push(`routes round a loop were cut off once they counted for almost nothing (${cutOff < 0.00001 ? "under 0.001 %" : percent(cutOff)} in all)`);
    if (explanation.without) parts.push(`${plural(explanation.without, "element")} on them without the attribute (adds nothing)`);
    return parts.join("; ");
  }
  const parts = [
    explanation.used.length
      ? `${plural(explanation.used.length, "related element")}: ${explanation.used.join(", ")}`
      : "no related element",
  ];
  if (explanation.leftOut) parts.push(`${explanation.leftOut} left out by the condition`);
  if (explanation.without) parts.push(`${explanation.without} without the attribute`);
  return parts.join("; ");
}

/**
 * The formula of a Related Formula attribute: calculated over the elements
 * this one is related to, for example sum([mass] of "consists of"); or a
 * Stock's start and rate of change, which may read related elements too.
 */
export function RelatedFormulaEditor({
  nodeId,
  index,
  attr,
  attributes,
  draft,
  state,
  onDraftChange,
  onStoredChange,
  onAutoResize,
  entries = null,
  sums = [],
  onNewBalanceSpace,
}: {
  nodeId: string | undefined;
  index: number;
  attr: NodeAttribute;
  /** The element's attributes, as edited. */
  attributes: NodeAttribute[];
  /** What is being typed; undefined when nothing was typed since it opened. */
  draft: string | undefined;
  state: RelatedFormulaState | undefined;
  onDraftChange: (text: string) => void;
  /** The formula as stored: references by id where they name one attribute. */
  onStoredChange: (formula: string) => void;
  onAutoResize: (element: HTMLTextAreaElement) => void;
  /** With a value for each entry of a list: what it gives for each, shown in place of one value. */
  entries?: ReactNode;
  /** Totals that can be written from what is drawn, offered while the formula is empty (#496). */
  sums?: SumOffer[];
  onNewBalanceSpace?: () => void;
}) {
  const stock = attr.type === "stock";
  const { relationshipsOf, formulaContext } = useRelatedCalculation();
  const relationships = nodeId ? relationshipsOf(nodeId) : [];
  const context = formulaContext(nodeId ?? "", attributes, attr.id);
  // Shown by the attributes' names now, so a rename shows here.
  const formula = draft ?? displayRelatedFormula(attr.formula ?? "", context);
  // As Apply stores it: text typed before the project's relationships loaded is linked with them now.
  const unlinked = unlinkedRelatedReferences(storeRelatedFormula(formula, context), context);
  const unusedDefault = unusedDefaultOf(formula);
  const change = (text: string) => {
    onDraftChange(text);
    onStoredChange(storeRelatedFormula(text, context));
  };
  const insert = (text: string) => change(formula ? `${formula}${/\s$/.test(formula) ? "" : " "}${text}` : text);
  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <Label className="text-xs" htmlFor={`related-formula-${index}`}>
          {stock ? "Start and change" : "Formula over related elements"}
        </Label>
        <Textarea
          id={`related-formula-${index}`}
          value={formula}
          onChange={(event) => {
            change(event.target.value);
            onAutoResize(event.currentTarget);
          }}
          onInput={(event) => onAutoResize(event.currentTarget)}
          placeholder={stock ? "starts at 0 changes by [inflow] - [outflow] per h" : 'sum([mass] of "consists of")'}
          className="min-h-10 h-auto resize-none font-mono text-sm"
          rows={2}
          data-testid={`input-attr-formula-${index}`}
        />
        {!stock && !formula.trim() && sums.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground" data-testid={`formula-sums-${index}`}>
            <span>Add up its related elements:</span>
            {sums.map((sum) => (
              <Button key={sum.attribute.id} type="button" variant="outline" size="sm" className="h-6 px-2 text-xs" title={sum.formula} onClick={() => change(sum.formula)}>
                <Sigma className="mr-1 h-3 w-3" />
                Sum of {sum.attribute.name.trim()}
              </Button>
            ))}
          </div>
        ) : null}
        {stock ? (
          <p className="text-[11px] leading-4 text-muted-foreground" data-testid={`stock-syntax-${index}`}>
            An amount that builds up and runs down: what there is at the start, and how fast it changes, per s, min, h, d, wk
            or a. The rate may read this element, its relationships and the time:{" "}
            <code>sum([flow] of incoming "feeds") - [outflow]</code>, <code>if(time &lt; 6, 10, 0)</code>.{" "}
            <code>starts at steady</code> starts where nothing changes. The element belongs in a balance space: with a time
            span the stock is followed over it and shows its value at the end, without one it is where its rate is 0.
            Something that is on or off, 1 or 0, says when it turns:{" "}
            <code>starts off turns on when [level] &lt; 20 turns off when [level] &gt; 80</code>.
          </p>
        ) : (
          <p className="text-[11px] leading-4 text-muted-foreground" data-testid={`related-formula-syntax-${index}`}>
            count, sum, avg, min, max, list or only of the elements a relationship leads to:{" "}
            <code>sum([mass] of "consists of")</code>, <code>count(of incoming "feeds")</code>,{" "}
            <code>count(of all)</code>. <code>along</code> instead of <code>of</code> goes on from element to element, however
            many steps, and takes each once: <code>max([nitrate] along incoming "feeds")</code>. Add <code>where</code> to keep some:{" "}
            <code>where [status] = "released" and [mass] &gt; 1</code>. Inside, attributes are those of the related
            element; outside, those of this one. References follow renames, as in a Derived Formula. Each relationship
            counts once, from all diagrams of the project. <code>instances</code> is how many an element stands for, by the
            quantity on the relationship to its whole: <code>sum([power] * instances of "cools")</code>. <code>share</code> follows a relationship to its end and gives the
            percentage of routes whose total meets a comparison:{" "}
            <code>share(sum([duration]) &lt;= 240 along "followed by" by [share])</code>; <code>by</code> weights each
            branch. <code>divisor([votes] of "contests", 630, "sainte-lague")</code> finds the number to divide by so
            that <code>round([votes] / [divisor])</code> adds up to 630 (<code>"dhondt"</code> for <code>floor</code>).
          </p>
        )}
        {relationships.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]" data-testid={`related-formula-relationships-${index}`}>
            <span className="text-muted-foreground">Its relationships:</span>
            {relationships.map((relationship) => {
              const text =
                relationship.direction === "outgoing"
                  ? `of "${relationship.name}"`
                  : `of incoming "${relationship.name}"`;
              return (
                <button
                  key={`${relationship.direction}-${relationship.name}`}
                  type="button"
                  className="rounded-full border border-border bg-muted/40 px-2 py-0.5 font-mono hover:bg-muted"
                  title={`Insert ${text}`}
                  onClick={() => insert(text)}
                >
                  {text} · {relationship.count}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>
      {unlinked.length > 0 ? (
        <p className="text-[11px] leading-4 text-muted-foreground" data-testid={`related-formula-by-name-${index}`}>
          Matched by name, so a rename is not followed: {unlinked.join(", ")}. An attribute is linked when the related
          elements share it (they got it from one type); a relationship when its name stands for one relationship of
          the metamodel. After <code>along</code> names always stay names, as they stand for the elements of every step.
        </p>
      ) : null}
      <div className="rounded-md border bg-muted/20 px-3 py-2 text-sm" data-testid={`related-formula-result-${index}`}>
        {state?.error ? (
          <p className="text-destructive">Invalid formula: {state.error}</p>
        ) : state?.note ? (
          <p className="text-muted-foreground">{state.note}</p>
        ) : entries ? (
          entries
        ) : state?.pending ? (
          <>
            <p className="text-muted-foreground">Not calculated yet: {state.pending}</p>
            <NewBalanceSpaceButton pending={stock ? state.pending : undefined} onClick={onNewBalanceSpace} />
          </>
        ) : state?.value !== undefined ? (
          <p>
            Calculated value: <span className="font-medium">{state.value}</span>
          </p>
        ) : (
          <p className="text-muted-foreground">Calculated from the project's relationships once they are loaded.</p>
        )}
        {(state?.explanations ?? []).map((explanation, position) => (
          <div key={position} className="mt-1 text-xs text-muted-foreground">
            <p data-testid={`related-formula-used-${index}`}>{describeExplanation(explanation)}</p>
            {explanation.uncounted ? (
              <p className="mt-1 text-amber-700 dark:text-amber-400" data-testid={`related-formula-uncounted-${index}`}>
                {explanation.uncounted}.
              </p>
            ) : null}
            {explanation.routes ? (
              <ol className="mt-1 space-y-0.5" data-testid={`related-formula-routes-${index}`}>
                {explanation.routes.listed.map((route, place) => (
                  <li key={place} className="flex gap-2">
                    <span className={route.meets ? "text-emerald-600" : "text-destructive"} aria-hidden>
                      {route.meets ? "✓" : "✗"}
                    </span>
                    <span className="w-12 shrink-0 text-right tabular-nums">{percent(route.share)}</span>
                    <span className="w-12 shrink-0 text-right tabular-nums text-foreground">{amount(route.total)}</span>
                    <span className="min-w-0 break-words">
                      <span className="sr-only">{route.meets ? "meets: " : "does not meet: "}</span>
                      {route.steps.join(" → ")}
                    </span>
                  </li>
                ))}
              </ol>
            ) : null}
          </div>
        ))}
        {unusedDefault ? (
          <p className="mt-1 text-[11px] text-amber-700" data-testid={`related-formula-unused-default-${index}`}>
            {unusedDefault}.
          </p>
        ) : null}
        <div className="mt-1">
          <FormulaUnitNote state={state} unit={attr.unit} index={index} />
        </div>
      </div>
    </div>
  );
}
