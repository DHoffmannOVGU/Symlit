import { useEffect } from "react";
import { relationshipText, type CheckRelationship, type CheckResult } from "@shared/requirement-check";
import { failingText, undecidedText } from "@shared/requirement-check-issues";
import { nameAsWritten } from "@shared/related-formula";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type { NodeAttribute } from "../../types";
import { useRelatedCalculation } from "../../related/RelatedCalculationProvider";

/** The choice of the usual relationships; no relationship is called this. */
const USUAL = "\u0000usual";
/** Attributes offered to insert. */
const OFFERED = 10;

export interface CheckState {
  error?: string;
  note?: string;
  check?: CheckResult;
}

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

/** What a check gives, in one or two sentences. */
function describe(result: CheckResult): { text: string; tone: "good" | "bad" | "open" } {
  const { state, elements, leftOut, follows } = result;
  const left = leftOut.length > 0 ? ` Left out, because the check reads nothing they have: ${leftOut.map(({ name }) => name).join(", ")}.` : "";
  const open = undecidedText(result);
  switch (state) {
    case "passed":
      return { text: `Passed by ${elements.length === 1 ? elements[0].name : plural(elements.length - leftOut.length, "element")}.${left}`, tone: "good" };
    case "failed":
      return { text: `Failed: broken by ${failingText(result)}.${open ? ` Not decided yet: ${open}.` : ""}${left}`, tone: "bad" };
    case "undecided":
      return { text: `Not decided yet: ${open}.${left}`, tone: "open" };
    case "unallocated":
      return { text: `Nothing satisfies it yet: no element is joined to it by ${relationshipText(follows)}.`, tone: "open" };
    case "units":
      return { text: `Not decided, because the units do not fit: ${result.problems.join("; ")}.`, tone: "bad" };
    case "mistake":
      return { text: result.problems.map((problem) => `${problem[0]?.toUpperCase()}${problem.slice(1).replace(/\.$/, "")}${problem.endsWith("?") ? "" : "."}`).join(" "), tone: "bad" };
  }
}

/** The check of a requirement: a condition read on each element that satisfies it, and what it gives. */
export function CheckEditor({
  nodeId,
  index,
  attr,
  state,
  onFormulaChange,
  onChecksChange,
  onAutoResize,
}: {
  nodeId: string | undefined;
  index: number;
  attr: NodeAttribute;
  state: CheckState | undefined;
  onFormulaChange: (formula: string) => void;
  onChecksChange: (checks: CheckRelationship | undefined) => void;
  onAutoResize: (element: HTMLTextAreaElement) => void;
}) {
  const { relationshipsOf, requestGraph } = useRelatedCalculation();
  useEffect(requestGraph, [requestGraph]);
  const check = attr.formula ?? "";
  const key = ({ direction, relationship }: CheckRelationship) => `${direction}\u0000${relationship}`;
  const choices = new Map<string, CheckRelationship>();
  for (const given of [...(attr.checks ? [attr.checks] : []), ...(nodeId ? relationshipsOf(nodeId) : []).map(({ name, direction }) => ({ relationship: name, direction }))]) {
    if (!Array.from(choices.keys()).some((known) => known.toLowerCase() === key(given).toLowerCase())) choices.set(key(given), given);
  }
  const result = state?.check;
  const described = result && check.trim() ? describe(result) : null;
  // What the elements that satisfy it have, to pick from.
  const names = Array.from(new Set((result?.elements ?? []).flatMap((element) => element.attributes.map((attribute) => nameAsWritten(attribute).trim())))).filter(Boolean);
  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <Label className="text-xs" htmlFor={`check-${index}`}>
          What each element that satisfies it must keep
        </Label>
        <Textarea
          id={`check-${index}`}
          value={check}
          onChange={(event) => {
            onFormulaChange(event.target.value);
            onAutoResize(event.currentTarget);
          }}
          onInput={(event) => onAutoResize(event.currentTarget)}
          placeholder="[spacing] <= 500"
          className="min-h-10 h-auto resize-none font-mono text-sm"
          rows={2}
          data-testid={`input-attr-check-${index}`}
        />
        {names.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]" data-testid={`check-attributes-${index}`}>
            <span className="text-muted-foreground">Their attributes:</span>
            {names.slice(0, OFFERED).map((name) => (
              <button
                key={name}
                type="button"
                className="rounded-full border border-border bg-muted/40 px-2 py-0.5 font-mono hover:bg-muted"
                title={`Insert [${name}]`}
                onClick={() => onFormulaChange(`${check}${!check || /[\s(]$/.test(check) ? "" : " "}[${name}]`)}
              >
                [{name}]
              </button>
            ))}
            {names.length > OFFERED ? <span className="text-muted-foreground">and {names.length - OFFERED} more</span> : null}
          </div>
        ) : null}
        <p className="text-[11px] leading-4 text-muted-foreground" data-testid={`check-syntax-${index}`}>
          Read on <strong>each</strong> of the elements: <code>[mass] &lt;= 120</code> lets every one of them weigh 120. For all
          of them together, write <code>sum([mass] of {relationshipText(result?.follows ?? attr.checks ?? { relationship: "satisfied by", direction: "outgoing" })}) &lt;= 120</code>. <code>own [limit]</code> is an attribute
          of the requirement, <code>and</code> and <code>or</code> join conditions. The value is passed, failed or undecided, so
          that a status can follow it: <code>if([{attr.name.trim() || "check"}] = "failed", "failed", …)</code>.
        </p>
      </div>
      <div className="space-y-1">
        <Label className="text-xs">Read on the elements of</Label>
        {attr.inheritedFrom ? (
          // Which it is belongs to the type: its elements' copies follow it.
          <p className="text-sm" data-testid={`text-check-relationship-${index}`}>
            {attr.checks ? relationshipText(attr.checks) : '"satisfied by", or incoming "satisfies"'}, as its type says
          </p>
        ) : (
          <Select
            value={attr.checks ? key(Array.from(choices.values()).find((choice) => key(choice).toLowerCase() === key(attr.checks!).toLowerCase()) ?? attr.checks) : USUAL}
            onValueChange={(value) => onChecksChange(value === USUAL ? undefined : choices.get(value))}
          >
            <SelectTrigger className="h-9 text-sm" data-testid={`select-check-relationship-${index}`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={USUAL}>"satisfied by", or incoming "satisfies"</SelectItem>
              {Array.from(choices, ([id, choice]) => (
                <SelectItem key={id} value={id}>
                  {relationshipText(choice)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>
      <div
        className={cn("rounded-md border px-3 py-2 text-sm", described?.tone === "bad" || state?.error ? "border-destructive/50 bg-destructive/5" : "bg-muted/20")}
        data-testid={`check-result-${index}`}
      >
        {state?.error ? (
          <p className="text-destructive">Invalid check: {state.error}</p>
        ) : state?.note ? (
          <p className="text-muted-foreground">{state.note}</p>
        ) : described ? (
          <p className={described.tone === "open" ? "text-muted-foreground" : described.tone === "bad" ? "text-destructive" : undefined}>{described.text}</p>
        ) : (
          <p className="text-muted-foreground">{check.trim() ? "Decided once the project's relationships are loaded." : "No check yet."}</p>
        )}
      </div>
    </div>
  );
}
