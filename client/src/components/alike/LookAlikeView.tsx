import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, Puzzle } from "lucide-react";
import type { Project } from "@shared/schema";
import { api } from "@shared/routes";
import type { AlikeColumn, AlikeFinding, AlikeRow, AlikeTypes, NamedElement, TypeLikeness } from "@shared/look-alike";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { STANDING_COLOUR, UsualShape } from "./UsualShape";

/*
 * Experiment: these look alike (shared/look-alike.ts). On the left the types
 * with enough elements to compare, in the middle one type: the shape most of
 * its elements have, and every element against it. On the right what follows:
 * what the metamodel could say, which elements are different, and the usual
 * shape as a pattern. Reads the saved model; only "Save as a pattern" writes.
 */

interface Answer {
  project: { id: number; name: string };
  elements: number;
  types: TypeLikeness[];
  pairs: AlikeTypes[];
  patterns: Record<string, { from: string; copies: string[]; slots: string[] } | null>;
  views: Record<string, number>;
}

const MISSING = "#dc2626";
const PAIRS = "\u0000pairs";
/** A group of elements that are exactly alike is folded from this many on. */
const FOLD = 9;

/** A column as words, seen from an element of the type ("it"). */
function ColumnWords({ column }: { column: AlikeColumn }) {
  return column.direction === "out" ? (
    <span>
      <span className="text-muted-foreground">it → </span>
      <span className="font-medium">{column.relationship}</span>
      <span className="text-muted-foreground"> → </span>
      {column.otherType}
    </span>
  ) : (
    <span>
      {column.otherType}
      <span className="text-muted-foreground"> → </span>
      <span className="font-medium">{column.relationship}</span>
      <span className="text-muted-foreground"> → it</span>
    </span>
  );
}

const aOrAn = (word: string) => (/^[aeiou]/i.test(word) ? "an" : "a");

export function LookAlikeView({ project }: { project: Project }) {
  const projectId = project.id;
  const answer = useQuery({
    queryKey: ["look-alike", projectId],
    queryFn: async (): Promise<Answer> => (await apiRequest("GET", `/api/projects/${projectId}/alike`)).json(),
  });
  const types = useMemo(() => answer.data?.types ?? [], [answer.data]);
  const pairs = answer.data?.pairs ?? [];
  const [picked, setPicked] = useState<string | null>(null);
  const current = picked === PAIRS ? null : (types.find((entry) => entry.key === picked) ?? types[0]);
  const showPairs = picked === PAIRS || (!current && pairs.length > 0);

  const [lit, setLit] = useState<number | null>(null);
  const [unfolded, setUnfolded] = useState<Set<number>>(new Set());
  useEffect(() => {
    setLit(null);
    setUnfolded(new Set());
  }, [current?.key]);

  const stage = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(820);
  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const measure = () => setWidth(Math.max(560, Math.min(1000, element.clientWidth - 48)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [answer.data, showPairs]);

  const viewOf = (elementId: string) => answer.data?.views[elementId];
  const elementLink = (element: NamedElement, extra?: string) => {
    const viewId = viewOf(element.id);
    const words = `${element.name}${extra ?? ""}`;
    return viewId ? (
      <Link key={element.id} href={`/project/${projectId}/view/${viewId}`} className="text-accent-text hover:underline" title="Open its diagram">
        {words}
      </Link>
    ) : (
      <span key={element.id}>{words}</span>
    );
  };
  const listed = (elements: NamedElement[], extra?: (element: NamedElement) => string, most = 8) => (
    <>
      {elements.slice(0, most).map((element, index) => (
        <Fragment key={element.id}>
          {index > 0 ? ", " : ""}
          {elementLink(element, extra?.(element))}
        </Fragment>
      ))}
      {elements.length > most ? ` and ${elements.length - most} more` : ""}
    </>
  );

  return (
    <div className="flex h-screen flex-col bg-background text-fg" data-testid="page-look-alike">
      <header className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
        <Button asChild variant="ghost" size="sm" className="gap-1.5">
          <Link href={`/project/${projectId}`}>
            <ArrowLeft className="h-4 w-4" /> Back to the model
          </Link>
        </Button>
        <h1 className="min-w-0 truncate text-base font-semibold">These look alike · {project.name}</h1>
        <span className="rounded-full border border-border px-2 py-0.5 text-[11px] uppercase tracking-wide text-muted-foreground">Experiment</span>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside className="flex w-72 shrink-0 flex-col border-r border-border">
          <div className="border-b border-border p-3">
            <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Types with three or more elements</div>
            <p className="mt-1 text-xs text-muted-foreground">The bar says how far a type's elements agree on what they are related to.</p>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-1.5" data-testid="list-alike-types">
            {answer.isLoading ? <p className="p-3 text-sm text-muted-foreground">Comparing the elements…</p> : null}
            {!answer.isLoading && types.length === 0 ? (
              <p className="p-3 text-sm text-muted-foreground">No type of this model has three elements yet, so there is nothing to compare.</p>
            ) : null}
            {types.map((entry) => {
              const active = current?.key === entry.key && !showPairs;
              return (
                <button
                  key={entry.key}
                  type="button"
                  onClick={() => setPicked(entry.key)}
                  className={`block w-full rounded-md px-2.5 py-1.5 text-left text-sm hover:bg-fg/5 ${active ? "bg-fg/10" : ""}`}
                  data-testid="button-alike-type"
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate font-medium">
                      {entry.type}
                      {entry.kinds ? <span className="font-normal text-muted-foreground"> and its kinds</span> : null}
                    </span>
                    <span className="shrink-0 tabular-nums text-muted-foreground">{entry.elements}</span>
                  </div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-fg/10">
                    <div className="h-full rounded-full" style={{ width: `${Math.round(entry.regularity * 100)}%`, background: "hsl(var(--accent-text))" }} />
                  </div>
                  <div className="mt-0.5 flex justify-between text-xs text-muted-foreground">
                    <span>{entry.shapes.length === 1 ? "all alike" : `${entry.shapes.length} shapes`}</span>
                    {entry.odd > 0 ? <span style={{ color: MISSING }}>{entry.odd} lack something</span> : null}
                  </div>
                </button>
              );
            })}
          </div>
          {pairs.length > 0 ? (
            <button
              type="button"
              onClick={() => setPicked(PAIRS)}
              className={`border-t border-border px-4 py-3 text-left text-sm hover:bg-fg/5 ${showPairs ? "bg-fg/10" : ""}`}
              data-testid="button-alike-pairs"
            >
              <div className="font-medium">Types that look alike</div>
              <div className="text-xs text-muted-foreground">
                {pairs.length} {pairs.length === 1 ? "pair" : "pairs"} of types whose elements have the same things
              </div>
            </button>
          ) : null}
        </aside>

        {showPairs ? (
          <main ref={stage} className="min-w-0 flex-1 overflow-y-auto p-6" data-testid="panel-alike-pairs">
            <h2 className="text-lg font-semibold">Types that look alike</h2>
            <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
              Two types whose elements carry the same values and are related to the same things. They may be one type, or two kinds of a type the metamodel does not name yet.
            </p>
            <div className="mt-4 grid max-w-5xl gap-3 xl:grid-cols-2">
              {circlesOf(pairs).map((circle) => (
                <CircleCard key={circle.types.map((entry) => entry.key).join("\u0000")} circle={circle} />
              ))}
              {/* A pair inside a circle is said by the circle's card already. */}
              {pairs
                .filter((pair) => !circlesOf(pairs).some((circle) => circle.types.some((entry) => entry.key === pair.a.key)))
                .map((pair) => (
                  <PairCard key={`${pair.a.key}\u0000${pair.b.key}`} pair={pair} />
                ))}
            </div>
          </main>
        ) : current ? (
          <>
            <main ref={stage} className="min-w-0 flex-1 overflow-y-auto" data-testid="panel-alike-type">
              <div className="border-b border-border px-6 py-4">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className="text-2xl font-semibold tabular-nums">{current.elements}</span>
                  <span className="text-base">
                    elements of the type <span className="font-medium">{current.type}</span>
                    {current.kinds ? ` and the ${current.kinds} types that are a kind of it` : ""}
                  </span>
                </div>
                <p className="mt-1 text-sm text-muted-foreground" data-testid="text-alike-summary">
                  {summaryOf(current)}
                </p>
              </div>

              <section className="px-6 py-5">
                <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">The usual shape</h2>
                {current.columns.length === 0 ? (
                  <p className="mt-3 text-sm text-muted-foreground">No element of this type is related to anything.</p>
                ) : (
                  <>
                    <div className="mt-3">
                      <UsualShape likeness={current} width={width} lit={lit} onLight={setLit} />
                    </div>
                    <Legend likeness={current} />
                  </>
                )}
              </section>

              {current.columns.length > 0 ? (
                <section className="border-t border-border px-6 py-5">
                  <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Element by element</h2>
                  <p className="mt-1 text-xs text-muted-foreground">A row is an element, a column something elements of this type are related to. Elements that are exactly alike stand together.</p>
                  <Comb likeness={current} lit={lit} onLight={setLit} unfolded={unfolded} onUnfold={(shape) => setUnfolded((before) => new Set(before).add(shape))} nameOf={(row) => elementLink({ id: row.elementId, name: row.name })} />
                </section>
              ) : null}
            </main>

            <aside className="flex w-[23rem] shrink-0 flex-col overflow-y-auto border-l border-border" data-testid="panel-alike-findings">
              <Findings likeness={current} onLight={setLit} listed={listed} />
              <PatternCard key={current.key} projectId={projectId} likeness={current} pattern={answer.data?.patterns[current.key] ?? null} />
            </aside>
          </>
        ) : (
          <div ref={stage} className="flex flex-1 items-center justify-center p-8 text-sm text-muted-foreground">
            {answer.isLoading ? "Comparing the elements…" : "Nothing to compare yet."}
          </div>
        )}
      </div>
    </div>
  );
}

function summaryOf(likeness: TypeLikeness): string {
  const first = likeness.shapes[0]?.elements ?? 0;
  const parts: string[] = [];
  if (likeness.columns.length === 0) return "None of them is related to anything, so there is nothing to compare.";
  if (likeness.shapes.length === 1) parts.push("All of them are related to the same things in the same numbers.");
  else if (first > 1) parts.push(`${first} of them are related to the same things in the same numbers; there are ${likeness.shapes.length} shapes in all.`);
  else parts.push("No two of them are related to the same things in the same numbers.");
  if (likeness.odd > 0) parts.push(`${likeness.odd} ${likeness.odd === 1 ? "lacks" : "lack"} something most of the others have.`);
  return parts.join(" ");
}

function Legend({ likeness }: { likeness: TypeLikeness }) {
  const rare = likeness.columns.filter((column) => column.standing === "rare").length;
  const some = likeness.columns.some((column) => column.standing === "some");
  return (
    <p className="mt-3 text-xs text-muted-foreground">
      Solid: all or most elements have it.{some ? " Dashed: only a part of them." : ""}
      {rare > 0 ? ` Not drawn: ${rare} ${rare === 1 ? "thing" : "things"} that hardly any element has (orange below).` : ""}
    </p>
  );
}

function Comb({
  likeness,
  lit,
  onLight,
  unfolded,
  onUnfold,
  nameOf,
}: {
  likeness: TypeLikeness;
  lit: number | null;
  onLight: (column: number | null) => void;
  unfolded: ReadonlySet<number>;
  onUnfold: (shape: number) => void;
  nameOf: (row: AlikeRow) => ReactNode;
}) {
  const groups = useMemo(() => {
    const byShape = new Map<number, AlikeRow[]>();
    for (const row of likeness.rows) {
      const list = byShape.get(row.shape);
      if (list) list.push(row);
      else byShape.set(row.shape, [row]);
    }
    return Array.from(byShape.entries()).sort((a, b) => a[0] - b[0]);
  }, [likeness]);

  const cell = (row: AlikeRow, index: number) => {
    const column = likeness.columns[index];
    const count = row.counts[index];
    if (count === 0) {
      return row.missing.includes(index) ? (
        <span className="inline-block h-3.5 w-3.5 rounded-full border-2 border-dashed" style={{ borderColor: MISSING }} title="Most of the others have this" />
      ) : null;
    }
    const colour = row.extra.includes(index) ? STANDING_COLOUR.rare : column.standing === "some" ? STANDING_COLOUR.some : STANDING_COLOUR.always;
    if (count === 1) return <span className="inline-block h-3.5 w-3.5 rounded-full" style={{ background: colour }} />;
    const differs = row.differs.includes(index);
    return (
      <span
        className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-[11px] font-semibold tabular-nums"
        style={differs ? { color: colour, boxShadow: `inset 0 0 0 2px ${colour}` } : { background: colour, color: "hsl(var(--background))" }}
        title={differs ? `Most have ${column.usualCount}` : undefined}
      >
        {count}
      </span>
    );
  };

  return (
    <div className="mt-2 overflow-x-auto pb-2">
      <table className="border-separate border-spacing-0 text-sm" data-testid="table-alike-comb">
        <thead>
          <tr>
            <th className="min-w-[14rem]" />
            {likeness.columns.map((column, index) => (
              <th key={column.key} className="h-36 w-9 p-0 align-bottom font-normal" onMouseEnter={() => onLight(index)} onMouseLeave={() => onLight(null)}>
                <div className="relative mx-auto h-full w-9">
                  <div
                    className={`absolute bottom-1 left-1/2 w-44 origin-bottom-left -rotate-[52deg] truncate text-left text-xs ${lit === index ? "font-semibold" : ""}`}
                    style={{ color: column.standing === "rare" ? STANDING_COLOUR.rare : undefined }}
                    title={`${column.have} of ${likeness.elements}`}
                  >
                    {column.direction === "out" ? `${column.relationship} → ${column.otherType}` : `${column.otherType} → ${column.relationship}`}
                  </div>
                </div>
              </th>
            ))}
            <th className="w-40" />
          </tr>
        </thead>
        <tbody>
          {groups.map(([shape, rows]) => {
            const folded = rows.length >= FOLD && !unfolded.has(shape);
            const shown = folded ? rows.slice(0, 3) : rows;
            return (
              <Fragment key={shape}>
                {shown.map((row, position) => (
                  <tr key={row.elementId} className="hover:bg-fg/5" data-testid="row-alike-element">
                    <td className={`max-w-[18rem] truncate py-0.5 pr-3 ${position === 0 ? "border-t border-border" : ""}`}>{nameOf(row)}</td>
                    {likeness.columns.map((column, index) => (
                      <td key={column.key} className={`h-7 w-9 p-0 text-center align-middle ${position === 0 ? "border-t border-border" : ""} ${lit === index ? "bg-fg/5" : ""}`}>
                        {cell(row, index)}
                      </td>
                    ))}
                    <td className={`whitespace-nowrap pl-3 text-xs text-muted-foreground ${position === 0 ? "border-t border-border" : ""}`}>
                      {position === 0 && rows.length > 1 ? `${rows.length} alike` : ""}
                    </td>
                  </tr>
                ))}
                {folded ? (
                  <tr>
                    <td colSpan={likeness.columns.length + 2} className="py-0.5 text-xs">
                      <button type="button" className="text-accent-text hover:underline" onClick={() => onUnfold(shape)} data-testid="button-alike-unfold">
                        and {rows.length - shown.length} more that are exactly alike
                      </button>
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Findings({
  likeness,
  onLight,
  listed,
}: {
  likeness: TypeLikeness;
  onLight: (column: number | null) => void;
  listed: (elements: NamedElement[], extra?: (element: NamedElement) => string, most?: number) => ReactNode;
}) {
  const all = likeness.elements;
  const column = (index: number) => likeness.columns[index];
  const ownKind = (index: number) => column(index).otherTypeKey === likeness.key || `family:${column(index).otherTypeKey}` === likeness.key;
  const item = (key: string, light: number | null, body: ReactNode) => (
    <li key={key} className="rounded-md px-1.5 py-1 text-sm leading-snug hover:bg-fg/5" onMouseEnter={() => onLight(light)} onMouseLeave={() => onLight(null)}>
      {body}
    </li>
  );

  const metamodel: ReactNode[] = [];
  const odd: ReactNode[] = [];
  const few: ReactNode[] = [];
  likeness.findings.forEach((finding: AlikeFinding, position) => {
    const key = `${finding.kind}-${position}`;
    switch (finding.kind) {
      case "always":
        metamodel.push(
          item(
            key,
            finding.column,
            <>
              <ColumnWords column={column(finding.column)} />
              <div className="text-xs text-muted-foreground">
                {finding.count !== null
                  ? `All ${all} have exactly ${finding.count}. The metamodel could require it.`
                  : `All ${all} have at least one (${column(finding.column).least} to ${column(finding.column).most}). The metamodel could require one.`}
              </div>
            </>,
          ),
        );
        break;
      case "same-value":
        metamodel.push(
          item(
            key,
            null,
            <>
              <span className="font-medium">{finding.attribute}</span> is{" "}
              <span className="tabular-nums">
                {finding.value.length > 48 ? `${finding.value.slice(0, 47)}…` : finding.value}
                {finding.unit ? ` ${finding.unit}` : ""}
              </span>
              <div className="text-xs text-muted-foreground">The same on all {all}. It could be a value of the type.</div>
            </>,
          ),
        );
        break;
      case "never-filled":
        metamodel.push(
          item(
            key,
            null,
            <>
              <span className="font-medium">{finding.attribute}</span> has no value
              <div className="text-xs text-muted-foreground">On none of the {all}. Is it needed?</div>
            </>,
          ),
        );
        break;
      case "split": {
        const smaller = finding.with.length <= finding.without.length ? finding.with : finding.without;
        metamodel.push(
          item(
            key,
            finding.columns[0],
            <>
              {finding.columns.map((index, at) => (
                <div key={index}>
                  {at > 0 ? <span className="text-muted-foreground">and </span> : null}
                  <ColumnWords column={column(index)} />
                </div>
              ))}
              <div className="text-xs text-muted-foreground">
                {finding.with.length} have it, {finding.without.length} do not. Maybe two kinds of {likeness.type}. {smaller === finding.with ? "With" : "Without"}: {listed(smaller, undefined, 6)}.
              </div>
            </>,
          ),
        );
        break;
      }
      case "missing":
        odd.push(
          item(
            key,
            finding.column,
            <>
              <ColumnWords column={column(finding.column)} />
              <div className="text-xs">
                <span style={{ color: MISSING }}>{finding.elements.length === 1 ? "One has none: " : `${finding.elements.length} have none: `}</span>
                {listed(finding.elements)}
                <span className="text-muted-foreground">{ownKind(finding.column) ? ". The ends of a chain?" : ". Forgotten, or different on purpose?"}</span>
              </div>
            </>,
          ),
        );
        break;
      case "unfilled":
        odd.push(
          item(
            key,
            null,
            <>
              <span className="font-medium">{finding.attribute}</span> has no value
              <div className="text-xs">
                <span style={{ color: MISSING }}>On {finding.elements.length === 1 ? "one" : finding.elements.length}: </span>
                {listed(finding.elements)}
                <span className="text-muted-foreground">. The other {all - finding.elements.length} have one.</span>
              </div>
            </>,
          ),
        );
        break;
      case "count":
        few.push(
          item(
            key,
            finding.column,
            <>
              <ColumnWords column={column(finding.column)} />
              <div className="text-xs text-muted-foreground">
                Mostly {finding.usual}. Another number: {listed(finding.elements, (element) => ` (${(element as NamedElement & { count: number }).count})`)}.
              </div>
            </>,
          ),
        );
        break;
      case "extra":
        few.push(
          item(
            key,
            finding.column,
            <>
              <ColumnWords column={column(finding.column)} />
              <div className="text-xs text-muted-foreground">Only {listed(finding.elements)}.</div>
            </>,
          ),
        );
        break;
    }
  });

  const group = (title: string, hint: string, items: ReactNode[], testId: string) =>
    items.length > 0 ? (
      <div className="border-b border-border p-4" data-testid={testId}>
        <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{title}</div>
        <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
        <ul className="mt-2 space-y-1">{items}</ul>
      </div>
    ) : null;

  return (
    <>
      {group("Different from the rest", "Elements that lack what most of their kind have.", odd, "list-alike-odd")}
      {group("What the metamodel could say", "What holds for every element here, and where the type seems to be two.", metamodel, "list-alike-metamodel")}
      {group("Only a few", "What single elements have that the others do not.", few, "list-alike-few")}
      {odd.length + metamodel.length + few.length === 0 ? <p className="p-4 text-sm text-muted-foreground">Nothing stands out among these elements.</p> : null}
    </>
  );
}

function PatternCard({ projectId, likeness, pattern }: { projectId: number; likeness: TypeLikeness; pattern: Answer["patterns"][string] }) {
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: async () => {
      const proposed = await (await apiRequest("GET", `/api/projects/${projectId}/alike/pattern?type=${encodeURIComponent(likeness.key)}`)).json();
      if (!proposed.pattern) throw new Error("The usual shape could not be read.");
      await apiRequest(api.patterns.create.method, api.patterns.create.path.replace(":projectId", String(projectId)), proposed.pattern);
      return proposed.pattern.name as string;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [api.patterns.list.path, projectId] }),
  });
  if (!pattern) return null;
  const counted = (names: string[]) => {
    const times = new Map<string, number>();
    for (const name of names) times.set(name, (times.get(name) ?? 0) + 1);
    return Array.from(times.entries()).map(([name, count]) => (count > 1 ? `${count} × ${name}` : `${aOrAn(name)} ${name}`));
  };
  return (
    <div className="p-4" data-testid="card-alike-pattern">
      <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">The usual shape as a pattern</div>
      <p className="mt-2 text-sm leading-snug">
        A new <span className="font-medium">{likeness.type}</span>
        {pattern.copies.length > 0 ? (
          <>
            , with {pattern.copies.length === 1 ? "an element" : `${pattern.copies.length} elements`} of its own (like {pattern.copies.slice(0, 3).map((name) => `"${name}"`).join(", ")})
          </>
        ) : null}
        {pattern.slots.length > 0 ? <>, related to {counted(pattern.slots).join(", ")} that {pattern.slots.length === 1 ? "is" : "are"} there already</> : null}.
      </p>
      <p className="mt-1 text-xs text-muted-foreground">Taken from "{pattern.from}", an element with nothing unusual about it. Values that are the same on every {likeness.type} are kept, the others left empty.</p>
      {save.isSuccess ? (
        <p className="mt-3 flex items-start gap-1.5 text-sm" data-testid="text-alike-pattern-saved">
          <Check className="mt-0.5 h-4 w-4 shrink-0 text-accent-text" />
          <span>
            Saved as "{save.data}". It is in the pattern list of this model: drag it into a diagram for the next {likeness.type}.
          </span>
        </p>
      ) : (
        <Button className="mt-3 gap-1.5" size="sm" onClick={() => save.mutate()} disabled={save.isPending} data-testid="button-alike-save-pattern">
          <Puzzle className="h-4 w-4" /> {save.isPending ? "Saving…" : "Save as a pattern"}
        </Button>
      )}
      {save.isError ? <p className="mt-2 text-xs" style={{ color: MISSING }}>{save.error instanceof Error ? save.error.message : "It could not be saved."}</p> : null}
    </div>
  );
}

interface Circle {
  types: Array<AlikeTypes["a"]>;
  /** What every pair among them shares. */
  shared: string[];
  /** What some of them have and others do not. */
  apart: string[];
  commonParent?: string;
}

/** Three or more types that look alike among each other, read off the pairs. */
function circlesOf(pairs: AlikeTypes[]): Circle[] {
  const circleOf = new Map<string, string>();
  const find = (key: string): string => {
    const parent = circleOf.get(key) ?? key;
    if (parent === key) return key;
    const top = find(parent);
    circleOf.set(key, top);
    return top;
  };
  for (const pair of pairs) circleOf.set(find(pair.a.key), find(pair.b.key));
  const circles = new Map<string, { types: Map<string, AlikeTypes["a"]>; pairs: AlikeTypes[] }>();
  for (const pair of pairs) {
    const top = find(pair.a.key);
    const circle = circles.get(top) ?? { types: new Map<string, AlikeTypes["a"]>(), pairs: [] as AlikeTypes[] };
    circle.types.set(pair.a.key, pair.a).set(pair.b.key, pair.b);
    circle.pairs.push(pair);
    circles.set(top, circle);
  }
  return Array.from(circles.values())
    .filter((circle) => circle.types.size >= 3)
    .map((circle) => {
      const shared = circle.pairs[0].shared.filter((label) => circle.pairs.every((pair) => pair.shared.includes(label)));
      const apart = Array.from(new Set(circle.pairs.flatMap((pair) => [...pair.onlyA, ...pair.onlyB])));
      const parents = new Set(circle.pairs.map((pair) => pair.commonParent));
      const parent = parents.size === 1 ? circle.pairs[0].commonParent : undefined;
      return { types: Array.from(circle.types.values()), shared, apart, ...(parent ? { commonParent: parent } : {}) };
    });
}

function CircleCard({ circle }: { circle: Circle }) {
  const elements = circle.types.reduce((total, entry) => total + entry.elements, 0);
  return (
    <div className="rounded-lg border-2 border-border p-4 xl:col-span-2" data-testid="card-alike-circle">
      <div className="text-base font-semibold">{circle.types.map((entry) => entry.type).join(", ")}</div>
      <p className="mt-1 text-xs text-muted-foreground">
        {circle.types.length} types with {elements} elements between them that all look alike.{" "}
        {circle.commonParent
          ? `All are a kind of ${circle.commonParent} already: would ${elements} elements of the type ${circle.commonParent} say the same?`
          : "They could be kinds of one type that has no name yet."}
      </p>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {circle.shared.map((label) => (
          <span key={label} className="rounded-full bg-fg/10 px-2 py-0.5 text-xs">
            {label}
          </span>
        ))}
      </div>
      {circle.apart.length > 0 ? (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          only some of them:
          {circle.apart.map((label) => (
            <span key={label} className="rounded-full border border-dashed border-border px-2 py-0.5">
              {label}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function PairCard({ pair }: { pair: AlikeTypes }) {
  const chips = (labels: string[], tone: "shared" | "only") =>
    labels.map((label) => (
      <span key={label} className={`rounded-full px-2 py-0.5 text-xs ${tone === "shared" ? "bg-fg/10" : "border border-dashed border-border text-muted-foreground"}`}>
        {label}
      </span>
    ));
  const same = pair.onlyA.length + pair.onlyB.length === 0;
  return (
    <div className="rounded-lg border border-border p-4" data-testid="card-alike-pair">
      <div className="flex items-baseline justify-between gap-3">
        <div className="min-w-0 text-base font-semibold">
          {pair.a.type} <span className="font-normal text-muted-foreground">and</span> {pair.b.type}
        </div>
        <div className="shrink-0 text-sm tabular-nums text-muted-foreground">{Math.round(pair.likeness * 100)} % alike</div>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        {pair.a.elements} and {pair.b.elements} {pair.a.elements + pair.b.elements === 2 ? "element" : "elements"}.{" "}
        {pair.commonParent
          ? same
            ? `Both are a kind of ${pair.commonParent}, and nothing tells them apart. Are two types needed?`
            : `Both are a kind of ${pair.commonParent} already.`
          : same
            ? "Nothing tells them apart. One type, or two kinds of a type that has no name yet?"
            : "They could be two kinds of a type that has no name yet."}
      </p>
      <div className="mt-3 flex flex-wrap gap-1.5">{chips(pair.shared, "shared")}</div>
      {pair.onlyA.length > 0 ? (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          only {pair.a.type}: {chips(pair.onlyA, "only")}
        </div>
      ) : null}
      {pair.onlyB.length > 0 ? (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          only {pair.b.type}: {chips(pair.onlyB, "only")}
        </div>
      ) : null}
    </div>
  );
}
