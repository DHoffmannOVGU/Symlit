import { useMemo, useState } from "react";
import { Link } from "wouter";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowLeft, Check, Copy, Undo2 } from "lucide-react";
import type { MetamodelSetup } from "@shared/metamodel-setup";
import type { Project } from "@shared/schema";
import { REACTIONS, sayMoved, type Fall, type Reaction, type Tried } from "@shared/without";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { useProjects } from "@/hooks/use-projects";
import { apiRequest } from "@/lib/queryClient";
import { marksOf, questionsOf } from "./marks";
import { WithoutPicture } from "./WithoutPicture";

/*
 * Experiment: "Take it away" (shared/without.ts). Click an element out of the
 * model and see what falls. The list says how the model reacts to each.
 */

interface Answer {
  elements: Array<{ id: string; name: string; type: string }>;
  diagrams: Array<{ id: number; name: string; elementIds: string[] }>;
  fall: Fall | null;
  tried: Tried[];
  notReached: number;
}

const WORDS: Record<Reaction, { title: string; hint: string; bar: string }> = {
  objects: { title: "The model objects", hint: "A rule reports an issue, or a number can no longer be calculated", bar: "bg-destructive" },
  feels: { title: "Numbers move", hint: "Calculated numbers change, and no rule minds", bar: "bg-warning" },
  splits: { title: "Only the picture falls apart", hint: "Something is cut off from the rest; no number and no rule changes", bar: "bg-fg/50" },
  silent: { title: "Nothing happens", hint: "No rule, no number and no other element is touched", bar: "bg-fg/15" },
};
/** Rows of a group before "more". */
const MOST_ROWS = 8;
const MOST_LINES = 6;

const count = (many: number, one: string, more = `${one}s`) => `${many} ${many === 1 ? one : more}`;

export function WithoutView({ project }: { project: Project }) {
  const [out, setOut] = useState<string[]>([]);
  const [chosenView, setChosenView] = useState<number | null>(null);
  const [opened, setOpened] = useState<Reaction[]>([]);
  const [copied, setCopied] = useState(false);
  const { data: answer, isError, isPlaceholderData } = useQuery<Answer>({
    queryKey: ["without", project.id, out],
    queryFn: async () => (await apiRequest("POST", `/api/projects/${project.id}/without`, { out })).json(),
    placeholderData: keepPreviousData,
  });

  const { userId } = useAuth();
  const { data: projects } = useProjects(userId);
  const metamodels = useMemo(() => {
    const ids = (project.referencedMetamodels as number[] | null) ?? [];
    return (projects ?? []).filter((candidate) => ids.includes(candidate.id)).map(({ id, name, metamodelSetup }) => ({ id, name, metamodelSetup: metamodelSetup as MetamodelSetup | null }));
  }, [projects, project.referencedMetamodels]);

  const elements = useMemo(() => new Map((answer?.elements ?? []).map((element) => [element.id, element])), [answer]);
  // While the next answer is on its way, the last one says nothing about what was just taken.
  const fall = out.length > 0 && !isPlaceholderData ? (answer?.fall ?? null) : null;
  const marks = useMemo(() => (fall ? marksOf(fall) : []), [fall]);
  const reactions = useMemo(() => new Map((answer?.tried ?? []).map((tried) => [tried.elementId, tried.reaction])), [answer]);

  if (!answer) {
    return <p className="py-24 text-center text-sm text-muted-foreground">{isError ? "This could not be worked out." : "Taking every element away once…"}</p>;
  }

  const { diagrams, tried } = answer;
  const view = diagrams.find((diagram) => diagram.id === chosenView) ?? diagrams[0];
  const toggle = (id: string) => {
    if (out.includes(id)) return setOut(out.filter((other) => other !== id));
    setOut([...out, id]);
    // Taken from the list: go to a diagram that shows it.
    if (!view?.elementIds.includes(id)) setChosenView(diagrams.find((diagram) => diagram.elementIds.includes(id))?.id ?? null);
  };
  const last = elements.get(out[out.length - 1]);
  const ofItsKind = last ? answer.elements.filter((element) => element.type === last.type) : [];
  const next = ofItsKind.find((element) => !out.includes(element.id));
  const groups = REACTIONS.map((reaction) => ({ reaction, rows: tried.filter((entry) => entry.reaction === reaction) }));
  const copy = async () => {
    await navigator.clipboard.writeText(questionsOf(project.name, groups[3].rows.flatMap((row) => elements.get(row.elementId) ?? [])));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="flex h-screen flex-col bg-background text-fg" data-testid="page-without">
      <header className="flex items-center gap-2 border-b border-border px-4 py-2">
        <Button asChild variant="ghost" size="sm" className="gap-1.5">
          <Link href={`/project/${project.id}`}>
            <ArrowLeft className="h-4 w-4" /> Back to the model
          </Link>
        </Button>
        <h1 className="truncate text-sm font-semibold">Take it away: {project.name}</h1>
        <span className="rounded-full border border-border px-2 py-0.5 text-[11px] uppercase tracking-wide text-muted-foreground">Experiment</span>
        <span className="ml-auto text-xs text-muted-foreground">Nothing is changed in the model</span>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside className="flex w-[330px] shrink-0 flex-col border-r border-border">
          <div className="border-b border-border p-3">
            <p className="text-sm">
              {out.length === 0 ? `Each of ${count(tried.length, "element")}, taken away once:` : `Of the ${tried.length} that are left, taken away next:`}
            </p>
            <div className="mt-2 flex h-2.5 gap-0.5 overflow-hidden rounded-full" aria-hidden>
              {groups.map(({ reaction, rows }) => (rows.length > 0 ? <div key={reaction} className={WORDS[reaction].bar} style={{ flexGrow: rows.length }} /> : null))}
            </div>
            {answer.notReached > 0 ? <p className="mt-2 text-xs text-muted-foreground">{count(answer.notReached, "element was", "elements were")} not tried: it took too long.</p> : null}
          </div>
          <div className={`min-h-0 flex-1 overflow-y-auto transition-opacity ${isPlaceholderData ? "opacity-50" : ""}`}>
            {groups.map(({ reaction, rows }) => {
              if (rows.length === 0) return null;
              const all = opened.includes(reaction);
              return (
                <section key={reaction} className="border-b border-border p-3" data-testid={`group-${reaction}`}>
                  <div className="flex items-center gap-2" title={WORDS[reaction].hint}>
                    <span className={`h-2.5 w-2.5 rounded-full ${WORDS[reaction].bar}`} aria-hidden />
                    <h2 className="text-sm font-semibold">{WORDS[reaction].title}</h2>
                    <span className="ml-auto text-xs tabular-nums text-muted-foreground">{rows.length}</span>
                  </div>
                  {reaction === "silent" ? (
                    <div className="mt-1 text-xs text-muted-foreground">
                      Not needed, or does the model just not know?
                      <Button variant="ghost" size="sm" className="text-accent-text h-auto gap-1 px-1 py-0 text-xs" onClick={copy} data-testid="button-copy-questions">
                        {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />} {copied ? "Copied" : "Copy as questions"}
                      </Button>
                    </div>
                  ) : null}
                  <ul className="mt-1">
                    {rows.slice(0, all ? undefined : MOST_ROWS).map((row) => (
                      <li key={row.elementId}>
                        <button type="button" className="w-full rounded px-1.5 py-1 text-left hover:bg-fg/5" onClick={() => toggle(row.elementId)} data-testid="row-element">
                          <span className="block truncate text-sm">
                            {elements.get(row.elementId)?.name} <span className="text-xs text-muted-foreground">{elements.get(row.elementId)?.type}</span>
                          </span>
                          {reaction !== "silent" ? <span className="line-clamp-2 text-xs text-muted-foreground">{row.says}</span> : null}
                        </button>
                      </li>
                    ))}
                  </ul>
                  {rows.length > MOST_ROWS ? (
                    <Button variant="ghost" size="sm" className="text-accent-text h-auto px-1.5 py-0.5 text-xs" onClick={() => setOpened(all ? opened.filter((other) => other !== reaction) : [...opened, reaction])}>
                      {all ? "Show fewer" : `${rows.length - MOST_ROWS} more`}
                    </Button>
                  ) : null}
                </section>
              );
            })}
          </div>
        </aside>

        <main className="flex min-w-0 flex-1 flex-col">
          <nav className="flex flex-wrap gap-1 border-b border-border px-3 py-2" aria-label="Diagrams">
            {diagrams.map((diagram) => {
              const touched = marks.filter((mark) => diagram.elementIds.includes(mark.elementId)).length;
              return (
                <Button key={diagram.id} variant={diagram.id === view?.id ? "secondary" : "ghost"} size="sm" className="h-7 gap-1.5 text-xs" onClick={() => setChosenView(diagram.id)}>
                  {diagram.name}
                  {touched > 0 ? <span className="rounded-full bg-fg px-1.5 text-[10px] leading-4 text-background">{touched}</span> : null}
                </Button>
              );
            })}
          </nav>
          <div className="min-h-0 flex-1">
            {view ? (
              <WithoutPicture projectId={project.id} referencedMetamodels={metamodels} viewId={view.id} out={out} marks={marks} reactions={reactions} onToggle={toggle} />
            ) : (
              <p className="p-8 text-sm text-muted-foreground">This model has no diagram yet.</p>
            )}
          </div>
          {/* As high with nothing to say, so that the picture keeps its place. */}
          <section className="h-[222px] shrink-0 overflow-y-auto border-t border-border p-3" data-testid="panel-fall">
            {out.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Click an element to take it out of the model. Outlined red: the model objects. Orange: numbers move. Dashed: something is cut off. Pale: nothing happens.
              </p>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-sm font-semibold">Without</span>
                  {out.slice(-8).map((id) => (
                    <button key={id} type="button" onClick={() => toggle(id)} title="Put it back" className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs hover:bg-fg/5" data-testid="chip-out">
                      {elements.get(id)?.name} <Undo2 className="h-3 w-3" />
                    </button>
                  ))}
                  {out.length > 8 ? <span className="text-xs text-muted-foreground">and {out.length - 8} more</span> : null}
                  <span className="ml-auto flex gap-1.5">
                    {next && last ? (
                      <Button variant="outline" size="sm" className="h-7 text-xs" disabled={isPlaceholderData} onClick={() => toggle(next.id)} data-testid="button-one-more">
                        One more {last.type} ({ofItsKind.filter((element) => out.includes(element.id)).length} of {ofItsKind.length} gone)
                      </Button>
                    ) : null}
                    <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => setOut([])} data-testid="button-put-back">
                      Put everything back
                    </Button>
                  </span>
                </div>
                {fall ? <FallText fall={fall} nameOf={(id) => elements.get(id)?.name ?? id} /> : <p className="mt-2 text-sm text-muted-foreground">Working it out…</p>}
              </>
            )}
          </section>
        </main>
      </div>
    </div>
  );
}

function FallText({ fall, nameOf }: { fall: Fall; nameOf: (id: string) => string }) {
  const better = fall.went.length > 0 && fall.came.length + fall.lost.length === 0;
  return (
    <div className="mt-2">
      <p className="text-base font-semibold" data-testid="text-verdict">
        {better ? "The model thinks it is better off." : { objects: "The model objects.", feels: "Numbers move, and no rule minds.", splits: "Only the picture falls apart.", silent: "Nothing happens. The model does not notice." }[fall.reaction]}
      </p>
      <div className="mt-2 grid gap-x-6 gap-y-3 [grid-template-columns:repeat(auto-fit,minmax(210px,1fr))]">
        <Lines title="New issues" lines={fall.came.map((turn) => turn.text)} />
        <Lines title="No value any more" lines={fall.lost.map((number) => `${number.attribute} of ${number.element}`)} />
        <Lines title="Issues that are gone" lines={fall.went.map((turn) => turn.text)} />
        <Lines title="Numbers that moved" lines={fall.moved.map((number) => `${number.attribute} of ${number.element}: ${sayMoved(number)}`)} />
        <Lines title="Cut off from the rest" lines={fall.cutOff.map(nameOf)} />
      </div>
    </div>
  );
}

function Lines({ title, lines }: { title: string; lines: string[] }) {
  if (lines.length === 0) return null;
  return (
    <div className="min-w-0">
      <h3 className="text-xs font-semibold text-muted-foreground">
        {title} ({lines.length})
      </h3>
      <ul className="mt-0.5 text-[13px] leading-5">
        {lines.slice(0, MOST_LINES).map((line, index) => (
          <li key={index} className="truncate" title={line}>
            {line}
          </li>
        ))}
        {lines.length > MOST_LINES ? <li className="text-xs text-muted-foreground">and {lines.length - MOST_LINES} more</li> : null}
      </ul>
    </div>
  );
}
