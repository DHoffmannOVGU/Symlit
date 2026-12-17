import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Bookmark, RotateCcw, X } from "lucide-react";
import { api } from "@shared/routes";
import type { CheckState, ScenarioState, WhatIfCheck, WhatIfGrid, WhatIfNumber } from "@shared/what-if";
import { apiCall } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { cn } from "@/lib/utils";
import { DesignSpaceMap, MAP_STEPS, type MapPoint } from "./DesignSpaceMap";
import { SwingChart, type Swing } from "./SwingChart";
import {
  defaultAxes,
  defaultScope,
  effectOf,
  formatNumber,
  loadVariants,
  marginIn,
  nextVariantName,
  overridesOf,
  saveVariants,
  scoped,
  scopesOf,
  snap,
  spanOf,
  stepOf,
  valueIn,
  withUnit,
  type Values,
  type Variant,
} from "./desk-model";

/** The numbers whose ends are tried for "what moves it": two scenarios each. */
const SWING_NUMBERS = 24;
const RESULT_ROWS = 8;

const ISSUE = "#dc3c3d";
const ISSUE_TEXT = "#b42a2b";
const GOOD_TEXT = "#006c10";

type Selected = { kind: "check"; id: string } | { kind: "result"; key: string };

/** What the server worked out, with what was asked: a slower answer never shows under newer sliders' names. */
interface Evaluation {
  checkIndex: Map<string, number>;
  resultIndex: Map<string, number>;
  columns: ScenarioState[];
  variantIds: string[];
  swingKeys: string[];
  swings: ScenarioState[];
}

const selectClass =
  "h-8 max-w-full rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * The variants desk (an experiment). The numbers a model's rules rest on
 * become sliders; the rules and every calculated value follow at once; a
 * position of the sliders can be kept as a named variant and compared; and a
 * map shows, over two numbers, where the issues are. The model is only read.
 */
export function VariantsDesk({ projectId, projectName }: { projectId: number; projectName: string }) {
  const deskQuery = useQuery({
    queryKey: [api.projects.whatIf.path, projectId],
    queryFn: () => apiCall(api.projects.whatIf, { params: { id: projectId } }),
    staleTime: 0,
    gcTime: 0,
  });
  const desk = deskQuery.data;

  const scopes = useMemo(() => (desk ? scopesOf(desk) : []), [desk]);
  const [scopeChoice, setScopeChoice] = useState<string | null | undefined>(undefined);
  const scopeId = scopeChoice === undefined ? (desk ? defaultScope(desk, scopes) : null) : scopeChoice;
  const { checks, numbers } = useMemo(() => (desk ? scoped(desk, scopeId) : { checks: [], numbers: [] }), [desk, scopeId]);
  const allNumbers = useMemo(() => new Map((desk?.numbers ?? []).map((number) => [number.key, number])), [desk]);

  const [now, setNow] = useState<Values>({});
  const [variants, setVariants] = useState<Variant[]>(() => loadVariants(projectId));
  useEffect(() => saveVariants(projectId, variants), [projectId, variants]);
  const [selected, setSelected] = useState<Selected | null>(null);
  const [axes, setAxes] = useState<[string, string] | null>(null);
  const [showAllResults, setShowAllResults] = useState(false);

  const setValue = useCallback(
    (number: WhatIfNumber, value: number) =>
      setNow((current) => {
        const next = { ...current };
        if (value === number.value) delete next[number.key];
        else next[number.key] = value;
        return next;
      }),
    [],
  );

  // --- The scenarios: the model, the sliders, each variant, and each number at both its ends.
  const swingNumbers = useMemo(() => numbers.slice(0, SWING_NUMBERS), [numbers]);
  const [evaluation, setEvaluation] = useState<Evaluation | null>(null);
  const asked = useRef(0);
  useEffect(() => {
    if (!desk) return;
    const sequence = ++asked.current;
    const swings = swingNumbers.flatMap((number) => {
      const span = spanOf(number);
      return [
        overridesOf({ ...now, [number.key]: span.lo }, allNumbers),
        overridesOf({ ...now, [number.key]: span.hi }, allNumbers),
      ];
    });
    const scenarios = [[], overridesOf(now, allNumbers), ...variants.map((variant) => overridesOf(variant.values, allNumbers)), ...swings];
    const timer = window.setTimeout(async () => {
      try {
        const answer = await apiCall(api.projects.whatIfScenarios, { params: { id: projectId }, body: { scenarios } });
        if (sequence !== asked.current) return;
        const columns = 2 + variants.length;
        setEvaluation({
          checkIndex: new Map(answer.checkIds.map((id, index) => [id, index])),
          resultIndex: new Map(answer.resultKeys.map((key, index) => [key, index])),
          columns: answer.scenarios.slice(0, columns),
          variantIds: variants.map((variant) => variant.id),
          swingKeys: swingNumbers.map((number) => number.key),
          swings: answer.scenarios.slice(columns),
        });
      } catch {
        // The last answer stays; the next move asks again.
      }
    }, 30);
    return () => window.clearTimeout(timer);
  }, [desk, projectId, now, variants, swingNumbers, allNumbers]);

  const columns = useMemo(
    () => [
      { id: "model", name: "Model", values: {} as Values },
      { id: "now", name: "Sliders", values: now },
      ...variants.map((variant) => ({ id: variant.id, name: variant.name, values: variant.values })),
    ],
    [now, variants],
  );
  /** A column's scenario, once the server has answered for it. */
  const stateOf = (columnIndex: number): ScenarioState | undefined => {
    if (!evaluation) return undefined;
    if (columnIndex < 2) return evaluation.columns[columnIndex];
    const at = evaluation.variantIds.indexOf(columns[columnIndex].id);
    return at < 0 ? undefined : evaluation.columns[2 + at];
  };
  const checkIn = (state: ScenarioState | undefined, check: WhatIfCheck): CheckState | undefined =>
    state && evaluation ? state.checks[evaluation.checkIndex.get(check.id) ?? -1] : undefined;
  const resultIn = (state: ScenarioState | undefined, key: string): number | null =>
    state && evaluation ? (state.results[evaluation.resultIndex.get(key) ?? -1] ?? null) : null;

  // --- What is selected for "what moves it": the first rule that holds in the model, until a row is clicked.
  const modelState = stateOf(0);
  const nowState = stateOf(1);
  const selectedCheck = useMemo(() => {
    if (selected?.kind === "result") return null;
    const chosen = selected ? checks.find((check) => check.id === selected.id) : undefined;
    if (chosen) return chosen;
    const comparing = checks.filter((check) => check.operator);
    return comparing.find((check) => checkIn(modelState, check)?.holds) ?? comparing[0] ?? checks[0] ?? null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, checks, modelState]);
  const selectedResult = selected?.kind === "result" ? (desk?.results.find((result) => result.key === selected.key) ?? null) : null;

  // --- The map's two numbers: chosen, or (once each number's ends are worked out) the two that turn the most rules.
  const swingsFit = !!evaluation && evaluation.swingKeys.length === swingNumbers.length && evaluation.swingKeys.every((key, index) => key === swingNumbers[index].key);
  const [suggested, setSuggested] = useState<{ scope: string | null; axes: [string, string] | null } | null>(null);
  useEffect(() => {
    if (!evaluation || !swingsFit || (suggested && suggested.scope === scopeId)) return;
    const stateAt = (index: number) => (check: WhatIfCheck) => evaluation.swings[index]?.checks[evaluation.checkIndex.get(check.id) ?? -1];
    setSuggested({ scope: scopeId, axes: defaultAxes(swingNumbers.map((number, index) => effectOf(number, checks, stateAt(2 * index), stateAt(2 * index + 1)))) });
  }, [evaluation, swingsFit, suggested, scopeId, swingNumbers, checks]);
  const mapAxes = useMemo(() => {
    const known = (pair: [string, string] | null | undefined) => !!pair && numbers.some((number) => number.key === pair[0]) && numbers.some((number) => number.key === pair[1]);
    const chosen = known(axes) ? axes : suggested?.scope === scopeId && known(suggested.axes) ? suggested.axes : null;
    if (!chosen) return null;
    const x = allNumbers.get(chosen[0])!;
    const y = allNumbers.get(chosen[1])!;
    return { x, y, xSpan: spanOf(x), ySpan: spanOf(y) };
  }, [axes, suggested, scopeId, numbers, allNumbers]);
  const gridChecks = useMemo(
    () => (mapAxes ? checks.filter((check) => check.reads.includes(mapAxes.x.key) || check.reads.includes(mapAxes.y.key)).slice(0, 60) : []),
    [checks, mapAxes],
  );
  const gridCheckMap = useMemo(() => new Map(gridChecks.map((check) => [check.id, check])), [gridChecks]);
  const [grid, setGrid] = useState<{ grid: WhatIfGrid; x: string; y: string } | null>(null);
  const [gridPending, setGridPending] = useState(false);
  const gridAsked = useRef(0);
  // The rest of the sliders, as a text: moving along the map's own axes does not ask again.
  const restText = useMemo(() => {
    if (!mapAxes) return "";
    const rest = { ...now };
    delete rest[mapAxes.x.key];
    delete rest[mapAxes.y.key];
    return JSON.stringify(overridesOf(rest, allNumbers));
  }, [now, mapAxes, allNumbers]);
  useEffect(() => {
    if (!mapAxes) return;
    const sequence = ++gridAsked.current;
    setGridPending(true);
    const timer = window.setTimeout(async () => {
      try {
        const answer = await apiCall(api.projects.whatIfGrid, {
          params: { id: projectId },
          body: {
            base: JSON.parse(restText),
            x: { elementId: mapAxes.x.elementId, attributeId: mapAxes.x.attributeId, from: mapAxes.xSpan.lo, to: mapAxes.xSpan.hi, steps: MAP_STEPS },
            y: { elementId: mapAxes.y.elementId, attributeId: mapAxes.y.attributeId, from: mapAxes.ySpan.lo, to: mapAxes.ySpan.hi, steps: MAP_STEPS },
            checkIds: gridChecks.map((check) => check.id),
          },
        });
        if (sequence !== gridAsked.current) return;
        setGrid({ grid: answer, x: mapAxes.x.key, y: mapAxes.y.key });
        setGridPending(false);
      } catch {
        if (sequence === gridAsked.current) setGridPending(false);
      }
    }, 140);
    return () => window.clearTimeout(timer);
  }, [projectId, mapAxes, gridChecks, restText]);

  if (deskQuery.isLoading) {
    return <Shell projectId={projectId} projectName={projectName}><p className="p-8 text-sm text-muted-foreground" role="status">Working out the model…</p></Shell>;
  }
  if (deskQuery.isError || !desk) {
    return (
      <Shell projectId={projectId} projectName={projectName}>
        <p className="p-8 text-sm" data-testid="variants-unavailable">{(deskQuery.error as Error | null)?.message ?? "The model could not be read."}</p>
      </Shell>
    );
  }
  if (desk.numbers.length === 0) {
    return (
      <Shell projectId={projectId} projectName={projectName}>
        <div className="max-w-xl p-8 text-sm" data-testid="variants-empty">
          <p className="font-medium">No rule of this model rests on an entered number yet.</p>
          <p className="mt-2 text-muted-foreground">
            The desk turns the numbers that rules are calculated from into sliders. Give the model or its metamodel a rule that compares a number, such as
            {" "}<code className="rounded bg-muted px-1">[total mass] &gt; [permissible total weight]</code>, and come back.
          </p>
        </div>
      </Shell>
    );
  }

  const changedKeys = Object.keys(now).filter((key) => allNumbers.has(key));
  const scopeName = scopeId === null ? null : (scopes.find((scope) => scope.elementId === scopeId)?.name ?? null);
  const showElement = scopeId === null || numbers.some((number) => number.elementId !== scopeId);

  // Numbers that any column changes, and calculated values that differ from the model in any column.
  const movedNumbers = (desk.numbers ?? []).filter((number) => columns.some((column) => valueIn(number, column.values) !== number.value));
  const movedResults = desk.results
    .map((result) => {
      const base = resultIn(modelState, result.key);
      const change = Math.max(
        0,
        ...columns.slice(1).map((_, index) => {
          const value = resultIn(stateOf(index + 1), result.key);
          if (base === null || value === null) return base === value ? 0 : Infinity;
          return Math.abs(value - base) / (Math.abs(base) || 1);
        }),
      );
      return { result, change };
    })
    .filter((entry) => entry.change > 1e-9)
    .sort((a, b) => b.change - a.change);
  const shownResults = showAllResults ? movedResults : movedResults.slice(0, RESULT_ROWS);

  const issueCount = (state: ScenarioState | undefined) => (state ? checks.filter((check) => check.outcome === "issue" && checkIn(state, check)?.holds).length : null);

  // --- What moves the selected row.
  const swingStates = (key: string): [ScenarioState, ScenarioState] | null => {
    const at = evaluation?.swingKeys.indexOf(key) ?? -1;
    return at < 0 || !evaluation?.swings[2 * at + 1] ? null : [evaluation.swings[2 * at], evaluation.swings[2 * at + 1]];
  };
  const moves = (() => {
    if (!evaluation || !nowState) return null;
    let quantity: (state: ScenarioState) => number | null;
    let title: string;
    let unit: string | undefined;
    let limit: number | null = null;
    if (selectedResult) {
      quantity = (state) => resultIn(state, selectedResult.key);
      title = `${selectedResult.name} of ${selectedResult.elementName}`;
      unit = selectedResult.unit;
    } else if (selectedCheck) {
      const check = selectedCheck;
      const current = checkIn(nowState, check);
      if (!check.operator || current?.left === undefined || current.right === undefined) {
        // No distance to show: which numbers turn it at one of their ends.
        const turning = swingNumbers.flatMap((number) => {
          const ends = swingStates(number.key);
          if (!ends || !current) return [];
          const span = spanOf(number);
          const at = [span.lo, span.hi].filter((_, index) => checkIn(ends[index], check)?.holds !== current.holds);
          return at.length > 0 ? [{ number, at }] : [];
        });
        return { title: check.ruleName, holds: !!current?.holds, turning, plain: true as const };
      }
      const right = current.right;
      const steady = swingNumbers.every((number) => {
        const ends = swingStates(number.key);
        return !ends || ends.every((state) => Math.abs((checkIn(state, check)?.right ?? right) - right) < 1e-9);
      });
      unit = check.unit;
      if (steady) {
        quantity = (state) => checkIn(state, check)?.left ?? null;
        title = check.leftName ? `${check.leftName} of ${check.elementName}` : `What "${check.ruleName}" compares`;
        limit = right;
      } else {
        // Both sides move: what is left to the limit, 0 where the rule starts to hold.
        quantity = (state) => marginIn(check, checkIn(state, check));
        title = `Room before "${check.ruleName}" holds`;
        limit = 0;
      }
    } else return null;
    const swings: Swing[] = swingNumbers.flatMap((number) => {
      const ends = swingStates(number.key);
      if (!ends) return [];
      const span = spanOf(number);
      return [{ number, atLo: quantity(ends[0]), atHi: quantity(ends[1]), lo: span.lo, hi: span.hi }];
    });
    return { title, unit, limit, swings, now: quantity(nowState), plain: false as const };
  })();

  const mapPoints: MapPoint[] = mapAxes
    ? [
        { kind: "model", label: "Model", x: mapAxes.x.value, y: mapAxes.y.value },
        ...variants.map((variant): MapPoint => ({ kind: "variant", label: variant.name, x: valueIn(mapAxes.x, variant.values), y: valueIn(mapAxes.y, variant.values) })),
        { kind: "now", label: "Sliders", x: valueIn(mapAxes.x, now), y: valueIn(mapAxes.y, now) },
      ]
    : [];
  const gridFits = grid && mapAxes && grid.x === mapAxes.x.key && grid.y === mapAxes.y.key ? grid.grid : null;
  const issuesElsewhere = checks.filter((check) => check.outcome === "issue" && !gridCheckMap.has(check.id) && checkIn(nowState, check)?.holds).length;

  const groups = new Map<string, WhatIfNumber[]>();
  for (const number of numbers) groups.set(number.elementId, [...(groups.get(number.elementId) ?? []), number]);

  return (
    <Shell
      projectId={projectId}
      projectName={projectName}
      tools={
        <label className="flex min-w-0 items-center gap-2 text-sm">
          <span className="shrink-0 text-muted-foreground">Looking at</span>
          <select
            className={selectClass}
            value={scopeId ?? ""}
            onChange={(event) => {
              setScopeChoice(event.target.value || null);
              setSelected(null);
              setAxes(null);
            }}
            data-testid="variants-scope"
          >
            <option value="">The whole model ({desk.checks.filter((check) => check.reads.length > 0).length} rules on elements)</option>
            {scopes.map((scope) => (
              <option key={scope.elementId} value={scope.elementId}>
                {scope.name} ({scope.checks} {scope.checks === 1 ? "rule" : "rules"})
              </option>
            ))}
          </select>
        </label>
      }
    >
      <div className="flex min-h-0 flex-1">
        {/* The numbers the rules rest on. */}
        <aside className="flex w-[21rem] shrink-0 flex-col border-r bg-card" data-testid="variants-numbers">
          <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold">Numbers the rules rest on</h2>
              <p className="text-xs text-muted-foreground">
                {numbers.length} entered {numbers.length === 1 ? "number" : "numbers"}
                {scopeName ? ` behind ${scopeName}` : ""}
              </p>
            </div>
            <Button variant="ghost" size="sm" className="h-7 shrink-0 px-2 text-xs" disabled={changedKeys.length === 0} onClick={() => setNow({})} data-testid="variants-reset">
              <RotateCcw className="mr-1 h-3.5 w-3.5" />
              Reset
            </Button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6">
            {Array.from(groups.entries()).map(([elementId, group]) => (
              <section key={elementId} className="pt-4">
                <h3 className="mb-2 truncate text-[11px] font-semibold uppercase tracking-wider text-muted-foreground" title={group[0].elementName}>
                  {group[0].elementName}
                </h3>
                <div className="space-y-3.5">
                  {group.map((number) => (
                    <NumberSlider key={number.key} number={number} value={valueIn(number, now)} onChange={(value) => setValue(number, value)} />
                  ))}
                </div>
              </section>
            ))}
          </div>
        </aside>

        <main className="min-w-0 flex-1 overflow-auto p-5">
          {/* The rules and values, side by side. */}
          <section className="rounded-lg border bg-card" data-testid="variants-compare">
            <div className="flex items-center justify-between gap-3 border-b px-4 py-2.5">
              <div>
                <h2 className="text-sm font-semibold">Side by side</h2>
                <p className="text-xs text-muted-foreground">The model as saved, the sliders, and the variants kept from them. Click a row to see what moves it.</p>
              </div>
              <Button
                size="sm"
                className="h-8 shrink-0"
                disabled={changedKeys.length === 0}
                onClick={() => setVariants((current) => [...current, { id: `v${Date.now().toString(36)}`, name: nextVariantName(current), values: { ...now } }])}
                data-testid="variants-keep"
              >
                <Bookmark className="mr-1.5 h-3.5 w-3.5" />
                Keep as a variant
              </Button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr className="border-b text-left align-bottom">
                    <th className="w-[34%] min-w-[15rem] px-4 py-2 text-xs font-medium text-muted-foreground" />
                    {columns.map((column, index) => {
                      const count = issueCount(stateOf(index));
                      return (
                        <th key={column.id} className={cn("min-w-[11rem] px-3 py-2 font-medium", index > 1 && "min-w-[12.5rem]", index === 1 && "bg-primary/5")} data-testid={`variants-column-${index}`}>
                          {index < 2 ? (
                            <div className="h-7 leading-7">{column.name}</div>
                          ) : (
                            <div className="flex h-7 items-center gap-1">
                              <input
                                className="h-7 w-full min-w-0 rounded border border-transparent bg-transparent px-1 font-medium hover:border-input focus-visible:border-input focus-visible:outline-none"
                                value={column.name}
                                aria-label="Variant name"
                                onChange={(event) => setVariants((current) => current.map((variant) => (variant.id === column.id ? { ...variant, name: event.target.value } : variant)))}
                              />
                              <button type="button" className="shrink-0 rounded px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground" title="Set the sliders to this variant" onClick={() => setNow({ ...column.values })}>
                                Use
                              </button>
                              <button type="button" className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground" title="Remove this variant" aria-label={`Remove ${column.name}`} onClick={() => setVariants((current) => current.filter((variant) => variant.id !== column.id))}>
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          )}
                          <div className="mt-0.5 flex items-center gap-1.5 text-xs font-normal" data-testid={`variants-issues-${index}`}>
                            {count === null ? (
                              <span className="text-muted-foreground">…</span>
                            ) : count === 0 ? (
                              <span style={{ color: GOOD_TEXT }} className="dark:!text-emerald-400">✓ no issue</span>
                            ) : (
                              <span style={{ color: ISSUE_TEXT }} className="dark:!text-red-400">● {count} {count === 1 ? "issue" : "issues"}</span>
                            )}
                          </div>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  <SectionRow span={columns.length + 1}>Rules</SectionRow>
                  {checks.map((check) => {
                    const isSelected = !selectedResult && selectedCheck?.id === check.id;
                    const base = checkIn(modelState, check);
                    return (
                      <tr
                        key={check.id}
                        className={cn("cursor-pointer border-b last:border-b-0 hover:bg-muted/50", isSelected && "bg-primary/10 hover:bg-primary/10")}
                        onClick={() => setSelected({ kind: "check", id: check.id })}
                        aria-selected={isSelected}
                        data-testid="variants-check-row"
                      >
                        <td className="px-4 py-2 align-top">
                          <div className="font-medium leading-snug">{check.ruleName}</div>
                          <div className="text-xs text-muted-foreground">
                            {check.outcome === "issue" ? "an issue" : `a tag: ${check.label}`}
                            {scopeId === null ? ` · ${check.elementName}` : ""}
                          </div>
                        </td>
                        {columns.map((column, index) => {
                          const state = checkIn(stateOf(index), check);
                          return (
                            <td key={column.id} className={cn("px-3 py-2 align-top", index === 1 && "bg-primary/5")}>
                              <CheckCell check={check} state={state} turned={index > 0 && !!state && !!base && state.holds !== base.holds} />
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                  {movedNumbers.length > 0 && <SectionRow span={columns.length + 1}>Numbers that differ</SectionRow>}
                  {movedNumbers.map((number) => (
                    <tr key={number.key} className="border-b last:border-b-0">
                      <td className="px-4 py-1.5">
                        {number.name} <span className="text-xs text-muted-foreground">· {number.elementName}</span>
                      </td>
                      {columns.map((column, index) => {
                        const value = valueIn(number, column.values);
                        return (
                          <td key={column.id} className={cn("whitespace-nowrap px-3 py-1.5 tabular-nums", index === 1 && "bg-primary/5", value !== number.value ? "font-semibold" : "text-muted-foreground")}>
                            {withUnit(formatNumber(value), number.unit)}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                  {movedResults.length > 0 && <SectionRow span={columns.length + 1}>Calculated values that follow ({movedResults.length})</SectionRow>}
                  {shownResults.map(({ result }) => {
                    const base = resultIn(modelState, result.key);
                    const isSelected = selectedResult?.key === result.key;
                    return (
                      <tr
                        key={result.key}
                        className={cn("cursor-pointer border-b last:border-b-0 hover:bg-muted/50", isSelected && "bg-primary/10 hover:bg-primary/10")}
                        onClick={() => setSelected({ kind: "result", key: result.key })}
                        aria-selected={isSelected}
                        data-testid="variants-result-row"
                      >
                        <td className="px-4 py-1.5">
                          {result.name} <span className="text-xs text-muted-foreground">· {result.elementName}</span>
                        </td>
                        {columns.map((column, index) => {
                          const value = resultIn(stateOf(index), result.key);
                          const differs = index > 0 && value !== null && base !== null && Math.abs(value - base) > 1e-9 * (Math.abs(base) || 1);
                          return (
                            <td key={column.id} className={cn("whitespace-nowrap px-3 py-1.5 tabular-nums", index === 1 && "bg-primary/5", differs ? "font-semibold" : "text-muted-foreground")}>
                              {withUnit(formatNumber(value), result.unit)}
                              {differs && base !== 0 && (
                                <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                                  {value! > base! ? "▲" : "▼"} {percentText(Math.abs((value! - base!) / base!) * 100)}
                                </span>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                  {movedResults.length > RESULT_ROWS && (
                    <tr>
                      <td colSpan={columns.length + 1} className="px-4 py-1.5">
                        <button type="button" className="text-xs text-primary hover:underline" onClick={() => setShowAllResults((shown) => !shown)}>
                          {showAllResults ? "Show the largest changes only" : `Show all ${movedResults.length}`}
                        </button>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {changedKeys.length === 0 && variants.length === 0 && (
              <p className="border-t px-4 py-2.5 text-xs text-muted-foreground">Move a slider on the left, or click into the map below: the rules and every calculated value follow. The model itself is not changed.</p>
            )}
          </section>

          <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,36rem)_minmax(0,1fr)]">
            <section className="rounded-lg border bg-card p-4">
              <h2 className="text-sm font-semibold">Where the issues are</h2>
              {mapAxes ? (
                <>
                  <p className="mb-3 text-xs text-muted-foreground">Two numbers across their whole range, the other numbers as the sliders have them. Click or drag to take the sliders there.</p>
                  <div className="mb-3 flex flex-wrap gap-x-4 gap-y-2 text-xs">
                    {(["x", "y"] as const).map((axis, axisIndex) => (
                      <label key={axis} className="flex min-w-0 items-center gap-1.5">
                        <span className="text-muted-foreground">{axis === "x" ? "Across" : "Up"}</span>
                        <select
                          className={cn(selectClass, "h-7 max-w-[14rem] text-xs")}
                          value={mapAxes[axis].key}
                          data-testid={`variants-axis-${axis}`}
                          onChange={(event) => {
                            const other = axisIndex === 0 ? mapAxes.y.key : mapAxes.x.key;
                            const chosen = event.target.value;
                            // Choosing the other axis' number swaps them.
                            const rest = chosen === other ? mapAxes[axis].key : other;
                            setAxes(axisIndex === 0 ? [chosen, rest] : [rest, chosen]);
                          }}
                        >
                          {numbers.map((number) => (
                            <option key={number.key} value={number.key}>
                              {number.name}
                              {showElement ? ` · ${number.elementName}` : ""}
                            </option>
                          ))}
                        </select>
                      </label>
                    ))}
                  </div>
                  <DesignSpaceMap
                    x={mapAxes.x}
                    y={mapAxes.y}
                    showElement={showElement}
                    xSpan={mapAxes.xSpan}
                    ySpan={mapAxes.ySpan}
                    grid={gridFits}
                    checks={gridCheckMap}
                    issuesElsewhere={issuesElsewhere}
                    points={mapPoints}
                    selectedCheckId={selectedResult ? null : (selectedCheck?.id ?? null)}
                    pending={gridPending}
                    onPick={(x, y) => {
                      setNow((current) => {
                        const next = { ...current };
                        for (const [number, span, raw] of [[mapAxes.x, mapAxes.xSpan, x], [mapAxes.y, mapAxes.ySpan, y]] as const) {
                          const value = snap(raw, span, stepOf(span, number.value));
                          if (value === number.value) delete next[number.key];
                          else next[number.key] = value;
                        }
                        return next;
                      });
                    }}
                  />
                </>
              ) : (
                <p className="mt-1 text-xs text-muted-foreground">{numbers.length < 2 ? "The map needs two numbers; here the rules rest on one." : "…"}</p>
              )}
            </section>

            <section className="rounded-lg border bg-card p-4">
              <h2 className="text-sm font-semibold">What moves it</h2>
              {!moves ? (
                <p className="mt-1 text-xs text-muted-foreground">…</p>
              ) : moves.plain ? (
                <div className="mt-1 text-xs text-muted-foreground">
                  <p>
                    "{moves.title}" is not one comparison of two numbers, so there is no distance to show.{" "}
                    {moves.turning.length === 0
                      ? "None of the numbers turns it on its own between its ends."
                      : `It ${moves.holds ? "holds" : "does not hold"} now. On its own, each of these turns it:`}
                  </p>
                  <ul className="mt-2 space-y-1 text-foreground">
                    {moves.turning.map(({ number, at }) => (
                      <li key={number.key}>
                        <span className="font-medium">{number.name}</span>
                        {showElement ? <span className="text-muted-foreground"> · {number.elementName}</span> : null} at {at.map((value) => withUnit(formatNumber(value), number.unit)).join(" and at ")}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <>
                  <p className="mb-3 text-xs text-muted-foreground" data-testid="variants-moves-title">{moves.title}</p>
                  <SwingChart swings={moves.swings} now={moves.now} limit={moves.limit} unit={moves.unit} showElement={showElement} />
                </>
              )}
            </section>
          </div>
        </main>
      </div>
    </Shell>
  );
}

/** A change in per cent, to one decimal; a change too small for that still reads as one. */
const percentText = (percent: number) => (percent < 0.05 ? "< 0.1 %" : `${formatNumber(Math.round(percent * 10) / 10)} %`);

function Shell({ projectId, projectName, tools, children }: { projectId: number; projectName: string; tools?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex h-screen flex-col bg-background text-foreground" data-testid="variants-desk">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b bg-card px-4">
        <Button asChild variant="ghost" size="sm" className="h-8 shrink-0 px-2">
          <Link href={`/project/${projectId}`} data-testid="variants-back">
            <ArrowLeft className="mr-1.5 h-4 w-4" />
            Model
          </Link>
        </Button>
        <span className="min-w-0 shrink truncate text-sm font-semibold">{projectName}</span>
        <span className="text-muted-foreground">/</span>
        <h1 className="shrink-0 text-sm text-muted-foreground">Variants desk</h1>
        <span className="shrink-0 rounded-full bg-violet-100 px-2 py-0.5 text-[10px] uppercase tracking-wider text-violet-700">Experiment</span>
        <div className="ml-auto min-w-0">{tools}</div>
      </header>
      {children}
    </div>
  );
}

function SectionRow({ span, children }: { span: number; children: React.ReactNode }) {
  return (
    <tr className="border-b bg-muted/40">
      <td colSpan={span} className="px-4 py-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        {children}
      </td>
    </tr>
  );
}

/** A rule in one column: whether it holds, what it compares, and how far that is from the limit. */
function CheckCell({ check, state, turned }: { check: WhatIfCheck; state: CheckState | undefined; turned: boolean }) {
  if (!state) return <span className="text-muted-foreground">…</span>;
  const margin = marginIn(check, state);
  const issue = check.outcome === "issue";
  return (
    <div className={cn("-mx-1.5 -my-1 rounded px-1.5 py-1", turned && "ring-1 ring-inset", turned && (state.holds ? "ring-red-300" : "ring-emerald-300"))}>
      <div className="flex items-center gap-1.5">
        {issue ? (
          state.holds ? (
            <span aria-hidden className="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: ISSUE }} />
          ) : (
            <span aria-hidden className="shrink-0 text-xs font-bold dark:!text-emerald-400" style={{ color: GOOD_TEXT }}>✓</span>
          )
        ) : state.holds ? (
          <span aria-hidden className="inline-block h-2.5 w-2.5 shrink-0 rounded-[2px] bg-amber-500" />
        ) : (
          <span aria-hidden className="inline-block h-2.5 w-2.5 shrink-0 rounded-[2px] border border-muted-foreground/50" />
        )}
        <span className="font-medium tabular-nums">
          {state.left !== undefined ? withUnit(formatNumber(state.left), check.unit) : issue ? (state.holds ? "issue" : "fine") : state.holds ? "tagged" : "not tagged"}
        </span>
      </div>
      {margin !== null && state.right !== undefined && (
        <div className="pl-4 text-xs tabular-nums text-muted-foreground">
          {state.holds
            ? `${formatNumber(Math.abs(margin))} past the limit of ${formatNumber(state.right)}`
            : `${formatNumber(Math.abs(margin))} to the limit of ${formatNumber(state.right)}`}
        </div>
      )}
      <span className="sr-only">{issue ? (state.holds ? "issue" : "no issue") : state.holds ? "tag applies" : "tag does not apply"}</span>
    </div>
  );
}

/** One entered number as a slider over its range, with the model's value marked. */
function NumberSlider({ number, value, onChange }: { number: WhatIfNumber; value: number; onChange: (value: number) => void }) {
  const span = spanOf(number);
  const step = stepOf(span, number.value);
  const changed = value !== number.value;
  const [text, setText] = useState<string | null>(null);
  const modelAt = ((number.value - span.lo) / (span.hi - span.lo)) * 100;
  const ranged = number.min !== undefined || number.max !== undefined;
  return (
    <div data-testid="variants-number" data-number={number.name}>
      <div className="flex items-baseline justify-between gap-2">
        <label className={cn("min-w-0 truncate text-sm", changed && "font-semibold")} title={number.name}>
          {number.name}
        </label>
        <div className="flex shrink-0 items-baseline gap-1">
          <input
            type="number"
            className={cn("h-6 w-[5.5rem] rounded border border-input bg-background px-1 text-right text-sm tabular-nums focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring", changed && "border-primary font-semibold")}
            value={text ?? String(value)}
            step={step}
            aria-label={number.name}
            onChange={(event) => {
              setText(event.target.value);
              const typed = Number(event.target.value);
              if (event.target.value.trim() !== "" && Number.isFinite(typed)) onChange(typed);
            }}
            onBlur={() => setText(null)}
          />
          <span className="w-14 truncate text-xs text-muted-foreground" title={number.unit}>{number.unit}</span>
        </div>
      </div>
      <div className="relative mt-1.5">
        <Slider
          value={[Math.min(span.hi, Math.max(span.lo, value))]}
          min={span.lo}
          max={span.hi}
          step={step}
          onValueChange={([next]) => {
            setText(null);
            onChange(Number(next.toPrecision(10)));
          }}
          aria-label={`${number.name} of ${number.elementName}`}
          className="[&_[role=slider]]:h-4 [&_[role=slider]]:w-4"
        />
        {/* The model's value: where the slider started. */}
        <span aria-hidden className="pointer-events-none absolute top-full mt-0.5 h-1.5 w-px bg-foreground/60" style={{ left: `calc(8px + (100% - 16px) * ${modelAt / 100})` }} />
      </div>
      <div className="mt-2 flex items-center justify-between text-[11px] tabular-nums text-muted-foreground">
        <span>{formatNumber(span.lo)}</span>
        <span className="truncate px-1">
          {changed ? (
            <button type="button" className="text-primary hover:underline" onClick={() => onChange(number.value)}>
              back to {formatNumber(number.value)}
            </button>
          ) : ranged ? (
            "range from the model"
          ) : (
            "no range in the model: ±50 %"
          )}
        </span>
        <span>{formatNumber(span.hi)}</span>
      </div>
    </div>
  );
}
