import { useMemo, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Check, Copy, Printer } from "lucide-react";
import type { MetamodelSetup } from "@shared/metamodel-setup";
import { decimalsFor, newsAsText, sayEffect, sayNumber, withUnit, type ModelNews, type Moved, type Notice, type Story } from "@shared/model-news";
import type { Project } from "@shared/schema";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { useProjects } from "@/hooks/use-projects";
import { useTimeline } from "@/hooks/use-timeline";
import { apiRequest } from "@/lib/queryClient";
import { editionsOf, type Edition } from "./editions";
import { NewsPicture } from "./NewsPicture";

/*
 * Experiment: the model's front page (shared/model-news.ts). What changed in
 * a saved model since an earlier session of its timeline, the most important
 * first, with what caused it. Reads only.
 */

const PRESS = { fontFamily: 'Georgia, "Times New Roman", "Liberation Serif", serif' };
/** Rows of the table of numbers before "more". */
const MOST_NUMBERS = 12;

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
const moment = (iso: string) => `${day(iso)}, ${new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;

type ReferencedMetamodels = Array<{ id: number; name: string; metamodelSetup?: MetamodelSetup | null }>;

export function FrontPage({ project }: { project: Project }) {
  const projectId = project.id;
  const timeline = useTimeline(projectId);
  const editions = useMemo(() => (timeline.data ? editionsOf(timeline.data) : []), [timeline.data]);
  const [chosen, setChosen] = useState<number | null>(null);
  const edition = editions.find((candidate) => candidate.since === chosen) ?? editions[0];
  const latest = timeline.data?.steps[timeline.data.steps.length - 1];
  const news = useQuery<ModelNews>({
    // The newest step is part of the key: after a change the page is another one.
    queryKey: ["model-news", projectId, edition?.since, latest?.id],
    queryFn: async () => (await apiRequest("GET", `/api/projects/${projectId}/news?since=${edition!.since}`)).json(),
    enabled: !!edition,
  });

  const { userId } = useAuth();
  const { data: projects } = useProjects(userId);
  const metamodels = useMemo<ReferencedMetamodels>(() => {
    const ids = (project.referencedMetamodels as number[] | null) ?? [];
    return (projects ?? []).filter((candidate) => ids.includes(candidate.id)).map(({ id, name, metamodelSetup }) => ({ id, name, metamodelSetup: metamodelSetup as MetamodelSetup | null }));
  }, [projects, project.referencedMetamodels]);

  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (!news.data || !edition) return;
    await navigator.clipboard.writeText(newsAsText(project.name, `“${edition.name}” (${moment(edition.startedAt)})`, news.data));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="min-h-screen bg-background text-fg" data-testid="page-model-news">
      <header className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2 print:hidden">
        <Button asChild variant="ghost" size="sm" className="gap-1.5">
          <Link href={`/project/${projectId}`}>
            <ArrowLeft className="h-4 w-4" /> Back to the model
          </Link>
        </Button>
        <span className="rounded-full border border-border px-2 py-0.5 text-[11px] uppercase tracking-wide text-muted-foreground">Experiment</span>
        {edition ? (
          <label className="ml-auto flex items-center gap-2 text-sm">
            <span className="text-muted-foreground">New since the start of</span>
            <select
              className="h-8 max-w-[26rem] rounded-md border border-input bg-card px-2 text-sm"
              value={edition.since}
              onChange={(event) => setChosen(Number(event.target.value))}
              data-testid="select-edition"
            >
              {editions.map((candidate) => (
                <option key={candidate.since} value={candidate.since}>
                  {candidate.name} ({moment(candidate.startedAt)})
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <Button variant="outline" size="sm" className="gap-1.5" onClick={copy} disabled={!news.data} data-testid="button-copy-news">
          {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} {copied ? "Copied" : "Copy as text"}
        </Button>
        <Button variant="outline" size="sm" className="gap-1.5" onClick={() => window.print()} disabled={!news.data}>
          <Printer className="h-3.5 w-3.5" /> Print
        </Button>
      </header>

      <main className="mx-auto max-w-[1180px] px-6 pb-16 pt-6">
        {edition && news.data ? (
          <Paper project={project} metamodels={metamodels} edition={edition} news={news.data} />
        ) : (
          <p className="py-16 text-center text-sm text-muted-foreground">
            {timeline.isError || news.isError
              ? "The front page could not be put together."
              : timeline.data && !edition
                ? "Nothing has been recorded in this model's timeline yet. Change something and come back."
                : "Reading what changed…"}
          </p>
        )}
      </main>
    </div>
  );
}

function Paper({ project, metamodels, edition, news }: { project: Project; metamodels: ReferencedMetamodels; edition: Edition; news: ModelNews }) {
  const [lead, ...others] = news.stories;
  const open = news.openIssues;
  const hrefOf = (elementId: string | undefined, viewId?: number | null) => {
    const view = viewId ?? (elementId ? news.viewOf[elementId] : undefined);
    return view ? `/project/${project.id}/view/${view}` : undefined;
  };
  const inTheModel = [...news.arrivals, ...news.departures, ...news.renamed];
  const { added, removed, changed } = news.relationships;
  const ties = [added ? `${added} new` : "", removed ? `${removed} gone` : "", changed ? `${changed} changed` : ""].filter(Boolean).join(", ");
  if (ties) inTheModel.push({ text: `Relationships: ${ties}` });

  return (
    <article>
      <div className="border-b-4 border-double border-fg/70 pb-3 text-center">
        <h1 className="text-5xl font-bold leading-tight tracking-tight" style={PRESS} data-testid="text-masthead">
          {project.name}
        </h1>
        <div className="mt-3 flex flex-wrap justify-between gap-x-6 gap-y-1 border-t border-fg/30 pt-2 text-xs text-muted-foreground">
          <span>
            Since “{edition.name}”, {moment(edition.startedAt)}
          </span>
          <span data-testid="text-change-count">
            {news.changes} {news.changes === 1 ? "change" : "changes"}, {news.numbers.length} calculated {news.numbers.length === 1 ? "number" : "numbers"} moved
          </span>
          <span data-testid="text-open-issues">
            Open issues from rules: {open.now}
            {open.now === open.before ? ", as before" : ` (${open.before} before)`}
          </span>
        </div>
      </div>

      <div className="grid gap-x-8 gap-y-6 py-6 lg:grid-cols-[minmax(0,1fr)_300px]">
        {lead ? (
          <section data-testid="story-lead">
            <Kicker story={lead} />
            <h2 className="mt-1 text-[2.6rem] font-bold leading-[1.1] tracking-tight" style={PRESS}>
              {lead.headline}
            </h2>
            <Deck story={lead} large />
            {lead.viewId !== null ? (
              <figure className="mt-4">
                <div className="h-[380px] overflow-hidden border border-border bg-canvas">
                  <NewsPicture projectId={project.id} referencedMetamodels={metamodels} viewId={lead.viewId} main={lead.elementId} marks={lead.marks} />
                </div>
                <figcaption className="mt-1 text-xs text-muted-foreground">
                  What moved, and where. The rest is faded.{" "}
                  <Link href={hrefOf(lead.elementId, lead.viewId)!} className="underline underline-offset-2 print:hidden">
                    Open the diagram
                  </Link>
                </figcaption>
              </figure>
            ) : null}
            <Why story={lead} tried={news.tried} />
          </section>
        ) : (
          <section data-testid="story-none">
            <h2 className="text-4xl font-bold leading-tight" style={PRESS}>
              {inTheModel.length > 0 ? inTheModel[0].text : "Nothing to report"}
            </h2>
            <p className="mt-3 text-lg text-muted-foreground" style={PRESS}>
              No calculated number moved and no rule turned.
            </p>
          </section>
        )}
        {news.numbers.length + news.close.length > 0 ? (
          <aside className="space-y-6 lg:border-l lg:border-fg/20 lg:pl-6">
            {news.numbers.length > 0 ? <Numbers numbers={news.numbers} /> : null}
            <Notices title="Close to a limit" notices={news.close} hrefOf={hrefOf} testId="notices-close" />
          </aside>
        ) : null}
      </div>

      {others.length > 0 ? (
        <div className="grid gap-8 border-t border-fg/40 py-6 md:grid-cols-2 lg:grid-cols-3">
          {others.map((story) => (
            <section key={story.id} data-testid="story">
              <Kicker story={story} />
              <h3 className="mt-1 text-xl font-bold leading-snug" style={PRESS}>
                <MaybeLink href={hrefOf(story.elementId, story.viewId)}>{story.headline}</MaybeLink>
              </h3>
              <Deck story={story} />
              <Why story={story} tried={news.tried} />
            </section>
          ))}
        </div>
      ) : null}

      <div className="grid gap-8 border-t border-fg/40 py-6 md:grid-cols-3">
        <Notices title="In the model" notices={inTheModel} hrefOf={hrefOf} testId="notices-model" />
        <Notices title="Changed, and nothing took notice" notices={news.withoutEffect} hrefOf={hrefOf} testId="notices-without-effect" />
        <Notices title="Still open" notices={news.stillOpen} hrefOf={hrefOf} testId="notices-still-open" />
      </div>
      <p className="border-t border-border pt-3 text-xs text-muted-foreground">
        The metamodels, their rules and the balance spaces are taken as they are now for both states: the timeline does not record them. Changes that are not saved are not in here.
      </p>
    </article>
  );
}

const KICKER_COLOUR: Record<Story["kind"], string> = {
  issue: "text-destructive",
  lost: "text-destructive",
  tag: "text-destructive",
  solved: "text-success",
  number: "text-muted-foreground",
};

const Kicker = ({ story }: { story: Story }) => <div className={`text-xs font-semibold uppercase tracking-wider ${KICKER_COLOUR[story.kind]}`}>{story.kicker}</div>;

function Deck({ story, large = false }: { story: Story; large?: boolean }) {
  const text = [story.deck, ...story.also].filter(Boolean).join(" ");
  return text ? (
    <p className={`mt-2 text-muted-foreground ${large ? "text-lg" : "text-sm"}`} style={PRESS}>
      {text}
    </p>
  ) : null;
}

/** What caused it: one line per change, with a bar for what it did alone. Pushes against the story's direction are hollow. */
function Why({ story, tried }: { story: Story; tried: boolean }) {
  const { subject, causes, together, way } = story;
  if (!tried) return <p className="mt-3 text-sm text-muted-foreground">There were too many changes to say which one did it. Choose a later session.</p>;
  const total = subject?.before != null && subject.now !== null ? subject.now - subject.before : 0;
  const widest = Math.max(...causes.map((cause) => Math.abs(cause.effect ?? 0)), 0);
  return (
    <div className="mt-4">
      <h4 className="mb-1.5 text-xs font-semibold text-muted-foreground">What did it</h4>
      {causes.length > 0 ? (
        <ul className="space-y-2 text-sm" data-testid="list-causes">
          {causes.map((cause) => {
            const against = cause.effect !== null && Math.sign(cause.effect) !== Math.sign(total);
            const effect = sayEffect(story, cause).trim().replace(/^\(|\)$/g, "");
            return (
              <li key={cause.what}>
                <div className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0">{cause.what}</span>
                  {cause.effect !== null ? <span className="shrink-0 font-semibold tabular-nums">{effect.split(" of ")[0]}</span> : null}
                </div>
                {cause.effect !== null && widest > 0 && causes.length > 1 ? (
                  <div
                    className={`mt-1 h-1.5 ${against ? "border border-fg/50" : "bg-fg/70"}`}
                    style={{ width: `${(Math.abs(cause.effect) / widest) * 100}%` }}
                    title={against ? "Pushed the other way" : undefined}
                  />
                ) : null}
                {cause.decides && causes.length > 1 ? <div className="mt-0.5 text-xs text-muted-foreground">Without it, this would not have happened.</div> : null}
              </li>
            );
          })}
          {story.moreCauses > 0 ? <li className="text-xs text-muted-foreground">and {story.moreCauses} more that did less</li> : null}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No single change did this. It took several together.</p>
      )}
      {together !== null && subject ? (
        <p className="mt-2 text-xs text-muted-foreground">
          Each number is what that change did alone. The remaining {withUnit(sayNumber(Math.abs(together), decimalsFor(total)), subject.unit === "%" ? "percentage points" : subject.unit)} {together > 0 ? "up" : "down"} came from the changes acting together, and from rounding.
        </p>
      ) : null}
      {way.length > 0 ? (
        <p className="mt-2 text-xs text-muted-foreground">On the way: {way.map((move) => `${move.attribute}${move.elementId === story.elementId ? "" : ` of ${move.element}`} ${moveText(move)}`).join("; ")}.</p>
      ) : null}
    </div>
  );
}

const moveText = (move: Moved) => {
  const digits = move.before !== null && move.now !== null ? decimalsFor(move.now - move.before) : 2;
  const side = (value: number | null) => (value === null ? "none" : sayNumber(value, digits));
  return withUnit(`${side(move.before)} → ${side(move.now)}`, move.unit);
};

/** The calculated numbers that moved, like a page of share prices. */
function Numbers({ numbers }: { numbers: Moved[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? numbers : numbers.slice(0, MOST_NUMBERS);
  return (
    <section data-testid="table-numbers">
      <SectionTitle>The numbers</SectionTitle>
      <table className="w-full text-xs">
        <tbody>
          {shown.map((move) => (
            <tr key={`${move.elementId} ${move.attribute}`} className="border-b border-border align-top">
              <td className="py-1 pr-2">
                <div className="font-medium">{move.attribute}</div>
                <div className="text-muted-foreground">{move.element}</div>
              </td>
              <td className="whitespace-nowrap py-1 text-right tabular-nums">
                {moveText(move)} <span aria-hidden>{move.before !== null && move.now !== null ? (move.now > move.before ? "▲" : "▼") : ""}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {numbers.length > shown.length ? (
        <button type="button" className="mt-2 text-xs underline underline-offset-2 print:hidden" onClick={() => setAll(true)}>
          {numbers.length - shown.length} more
        </button>
      ) : null}
    </section>
  );
}

const SectionTitle = ({ children }: { children: ReactNode }) => (
  <h3 className="mb-2 border-b-2 border-fg/70 pb-1 text-base font-bold" style={PRESS}>
    {children}
  </h3>
);

const MaybeLink = ({ href, children }: { href: string | undefined; children: ReactNode }) =>
  href ? (
    <Link href={href} className="hover:underline" title="Open the diagram">
      {children}
    </Link>
  ) : (
    <>{children}</>
  );

function Notices({ title, notices, hrefOf, testId }: { title: string; notices: Notice[]; hrefOf: (elementId: string | undefined) => string | undefined; testId: string }) {
  const MOST = 8;
  if (notices.length === 0) return null;
  return (
    <section data-testid={testId}>
      <SectionTitle>{title}</SectionTitle>
      <ul className="space-y-1.5 text-sm">
        {notices.slice(0, MOST).map((notice) => (
          <li key={notice.text}>
            <MaybeLink href={hrefOf(notice.elementId)}>{notice.text}</MaybeLink>
          </li>
        ))}
        {notices.length > MOST ? <li className="text-muted-foreground">and {notices.length - MOST} more</li> : null}
      </ul>
    </section>
  );
}
