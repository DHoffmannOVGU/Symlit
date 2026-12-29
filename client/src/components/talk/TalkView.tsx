import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, FastForward, RotateCcw, Undo2, VolumeX } from "lucide-react";
import { aboutOf, canBeTold, conversationOf, earsOf, listenTo, readersOf, unpackGraph, type Heard, type Said, type Silent, type Speech, type TalkModel, type Value } from "@shared/elements-talk";
import type { MetamodelSetup } from "@shared/metamodel-setup";
import type { Project } from "@shared/schema";
import { ElementIcon } from "@/components/symbols/ElementIcon";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/hooks/use-auth";
import { useProjects } from "@/hooks/use-projects";
import { apiRequest } from "@/lib/queryClient";
import { TalkPicture, type Bubble } from "./TalkPicture";
import { changedText, count, names, shortly, toldText, whatBothersMe, whoAmI, whoHearsMe, whomDoIHear, WHY, type Sentence } from "./words";

/*
 * Experiment: "The elements talk" (shared/elements-talk.ts). Tell an element
 * something new and hear from the others what it does to them, one after the
 * other, in the order it travels in. Or ask one about itself.
 */

type Entry = { id: number; round: number } & (
  | { kind: "told"; value: Value; after: string }
  | { kind: "speech"; speech: Speech }
  | { kind: "silence"; silent: Silent[]; spoke: number; read: boolean; value: Value }
  | { kind: "question"; elementId: string; text: string }
  | { kind: "answer"; elementId: string; sentences: Sentence[]; short: string }
);
/** An entry before it has its place in the talk; for each kind, not for all at once. */
type Draft<E = Entry> = E extends Entry ? Omit<E, "id" | "round"> : never;

const PAUSE = 1100;
const MOST_LINES = 5;
const MOST_STARTERS = 6;

const QUESTIONS = [
  { id: "who", text: "Who are you?" },
  { id: "bothers", text: "What bothers you?" },
  { id: "hears", text: "Whom do you listen to?" },
  { id: "heard", text: "Who listens to you?" },
] as const;

export function TalkView({ project }: { project: Project }) {
  const { data: model, isError } = useQuery<TalkModel>({
    queryKey: ["talk", project.id],
    queryFn: async () => (await apiRequest("GET", `/api/projects/${project.id}/talk`)).json(),
    staleTime: Infinity,
  });
  if (!model) return <p className="py-24 text-center text-sm text-muted-foreground">{isError ? "This model could not be read." : "Everybody is taking a seat…"}</p>;
  return <Room project={project} model={model} />;
}

function Room({ project, model }: { project: Project; model: TalkModel }) {
  const graph = useMemo(() => unpackGraph(model.graph), [model]);
  const saved = useMemo(() => listenTo(graph, model.scopes), [graph, model]);
  const [said, setSaid] = useState<Said>({});
  const [now, setNow] = useState<Heard>(saved);
  const [entries, setEntries] = useState<Entry[]>([]);
  /** How many of the entries were said out loud by now. */
  const [spoken, setSpoken] = useState(0);
  const [partner, setPartner] = useState<string | null>(null);
  const [viewId, setViewId] = useState(model.diagrams[0]?.id ?? 0);
  /** An earlier entry looked at again. */
  const [lookedAt, setLookedAt] = useState<number | null>(null);

  const elements = useMemo(() => new Map(graph.elements.map((element) => [element.id, element])), [graph]);
  const nameOf = useCallback((id: string) => elements.get(id)?.name.trim() || "an unnamed element", [elements]);
  const readers = useMemo(() => readersOf(now), [now]);
  const ears = useMemo(() => earsOf(now, readers), [now, readers]);

  const { userId } = useAuth();
  const { data: projects } = useProjects(userId);
  const metamodels = useMemo(() => {
    const ids = (project.referencedMetamodels as number[] | null) ?? [];
    return (projects ?? []).filter((candidate) => ids.includes(candidate.id)).map(({ id, name, metamodelSetup }) => ({ id, name, metamodelSetup: metamodelSetup as MetamodelSetup | null }));
  }, [projects, project.referencedMetamodels]);

  const waiting = spoken < entries.length;
  useEffect(() => {
    if (!waiting) return;
    // What the person says is there at once; everybody else takes a moment.
    const { kind } = entries[spoken];
    const timer = setTimeout(() => setSpoken(spoken + 1), kind === "told" || kind === "question" ? 0 : kind === "answer" ? 500 : PAUSE);
    return () => clearTimeout(timer);
  }, [entries, spoken, waiting]);

  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (spoken > 0) end.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [spoken]);

  const add = (more: Draft[]) => {
    const round = (entries[entries.length - 1]?.round ?? 0) + 1;
    const first = entries.length;
    setEntries([...entries, ...more.map((entry, index) => ({ ...entry, id: first + index, round }) as Entry)]);
    setSpoken(first);
    setLookedAt(null);
  };

  /** Go to the diagram that shows most of these, unless the one that is open shows as many. */
  const showWhere = (ids: string[], needed?: string) => {
    const shows = ({ elementIds }: TalkModel["diagrams"][number]) => (needed && !elementIds.includes(needed) ? 0 : ids.filter((id) => elementIds.includes(id)).length);
    const best = model.diagrams.reduce((most, diagram) => (shows(diagram) > shows(most) ? diagram : most), model.diagrams.find(({ id }) => id === viewId) ?? model.diagrams[0]);
    if (best) setViewId(best.id);
  };

  const pick = (elementId: string) => {
    setPartner(elementId);
    if (!open?.elementIds.includes(elementId)) showWhere([elementId]);
  };

  const tell = (value: Value, text: string) => {
    const nextSaid = { ...said, [value.key]: text };
    const next = listenTo(graph, model.scopes, nextSaid);
    const { speeches, silent } = conversationOf(graph, now, next, [value.key]);
    const read = [now, next].some((heard) => (readersOf(heard).get(value.key)?.size ?? 0) > 0);
    add([
      { kind: "told", value, after: text },
      ...speeches.map((speech): Draft => ({ kind: "speech", speech })),
      { kind: "silence", silent, spoke: speeches.length, read, value },
    ]);
    setSaid(nextSaid);
    setNow(next);
    setPartner(value.elementId);
    showWhere([value.elementId, ...speeches.flatMap(({ speakers }) => speakers)], value.elementId);
  };

  const ask = (elementId: string, question: (typeof QUESTIONS)[number]["id"]) => {
    const about = aboutOf(graph, now, readers, elementId);
    const person = elements.get(elementId)!;
    const sentences = { who: () => whoAmI(elementId, person, about), bothers: () => whatBothersMe(elementId, about), hears: () => whomDoIHear(about), heard: () => whoHearsMe(about) }[question]();
    const first = sentences[question === "who" && sentences.length > 1 ? 1 : 0].map((token) => (typeof token === "string" ? token : nameOf(token.id))).join("");
    add([{ kind: "question", elementId, text: QUESTIONS.find(({ id }) => id === question)!.text }, { kind: "answer", elementId, sentences, short: first }]);
  };

  const startOver = () => {
    setSaid({});
    setNow(saved);
    setEntries([]);
    setSpoken(0);
    setLookedAt(null);
    setPartner(null);
  };

  const heardEntries = entries.slice(0, spoken);
  const current = lookedAt !== null ? entries[lookedAt] : heardEntries[heardEntries.length - 1];
  const picture = useMemo(() => pictureOf(entries, current), [entries, current]);
  const open = model.diagrams.find(({ id }) => id === viewId);
  // Who speaks is not always in the diagram that is open.
  const speaker = picture.speaking.some((id) => open?.elementIds.includes(id)) ? undefined : picture.speaking[0];
  const there = speaker ? model.diagrams.find(({ elementIds }) => elementIds.includes(speaker)) : undefined;
  const elsewhere = speaker && there ? { elementId: speaker, diagram: there } : null;
  const next = waiting ? entries[spoken] : null;
  const partnerValues = partner ? Array.from(now.values.values()).filter((value) => value.elementId === partner && canBeTold(value)) : [];

  const who = (id: string) => (
    <button type="button" className="rounded font-semibold hover:underline" onClick={() => pick(id)} key={id}>
      {nameOf(id)}
    </button>
  );
  const say = (sentence: Sentence): ReactNode => sentence.map((token, index) => (typeof token === "string" ? token : <span key={index}>{who(token.id)}</span>));
  const disc = (id: string) => {
    const look = model.looks[id];
    return (
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full" style={{ background: look?.color ?? "#64748b" }} aria-hidden>
        <ElementIcon name={look?.icon} className="h-3.5 w-3.5" style={{ color: "#fff" }} />
      </span>
    );
  };

  return (
    <div className="flex h-screen flex-col bg-background text-fg" data-testid="page-talk">
      <header className="flex items-center gap-2 border-b border-border px-4 py-2">
        <Button asChild variant="ghost" size="sm" className="gap-1.5">
          <Link href={`/project/${project.id}`}>
            <ArrowLeft className="h-4 w-4" /> Back to the model
          </Link>
        </Button>
        <h1 className="truncate text-sm font-semibold">The elements talk: {project.name}</h1>
        <span className="rounded-full border border-border px-2 py-0.5 text-[11px] uppercase tracking-wide text-muted-foreground">Experiment</span>
        <span className="ml-auto text-xs text-muted-foreground">Nothing is changed in the model</span>
        {entries.length > 0 ? (
          <Button variant="outline" size="sm" className="h-7 gap-1.5 text-xs" onClick={startOver} data-testid="button-start-over">
            <RotateCcw className="h-3.5 w-3.5" /> Start over
          </Button>
        ) : null}
      </header>

      <div className="flex min-h-0 flex-1">
        <aside className="flex w-[430px] shrink-0 flex-col border-r border-border">
          <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3" data-testid="talk-room" aria-live="polite">
            {entries.length === 0 ? <Start ears={ears} who={who} nameOf={nameOf} typeOf={(id) => elements.get(id)?.type} onTell={(value) => pick(value.elementId)} /> : null}
            <ol className="space-y-3">
              {heardEntries.map((entry) => (
                <li key={entry.id} className="animate-in fade-in slide-in-from-bottom-2 duration-300">
                  {entry.kind === "told" ? (
                    <div className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-sm bg-fg px-3 py-2 text-sm text-background" data-testid="talk-told">
                      {who(entry.value.elementId)}, say your {entry.value.name} is <b>{toldText({ text: entry.after, unit: entry.value.unit })}</b>
                      {entry.value.text !== "" ? `, not ${toldText({ text: entry.value.text, unit: "" })}` : ""}.
                    </div>
                  ) : entry.kind === "question" ? (
                    <div className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-sm bg-fg px-3 py-2 text-sm text-background">
                      {who(entry.elementId)}, {entry.text.charAt(0).toLowerCase() + entry.text.slice(1)}
                    </div>
                  ) : entry.kind === "answer" ? (
                    <div className="flex gap-2">
                      {disc(entry.elementId)}
                      <div className="max-w-[88%] rounded-2xl rounded-tl-sm border border-border bg-card px-3 py-2 text-sm" data-testid="talk-answer">
                        {entry.sentences.map((sentence, index) => (
                          <p key={index} className="mt-1 first:mt-0">
                            {say(sentence)}
                          </p>
                        ))}
                      </div>
                    </div>
                  ) : entry.kind === "speech" ? (
                    <SpeechEntry
                      speech={entry.speech}
                      type={elements.get(entry.speech.speakers[0])?.type ?? ""}
                      disc={disc}
                      who={who}
                      say={say}
                      looked={lookedAt === entry.id}
                      onLook={() => {
                        setLookedAt(lookedAt === entry.id ? null : entry.id);
                        if (lookedAt !== entry.id) showWhere([...entry.speech.speakers, ...entry.speech.from]);
                      }}
                    />
                  ) : (
                    <Silence entry={entry} who={who} onTakeBack={entry.round === entries[entries.length - 1].round && entry.value.text !== "" ? () => tell({ ...entry.value, text: said[entry.value.key] }, entry.value.text) : null} />
                  )}
                </li>
              ))}
            </ol>
            {next && next.kind !== "told" && next.kind !== "question" ? (
              <div className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
                {next.kind === "silence" ? <span className="h-7" /> : disc(next.kind === "speech" ? next.speech.speakers[0] : next.elementId)}
                <span className="flex gap-1" aria-label="Somebody is about to speak">
                  {[0, 150, 300].map((delay) => (
                    <span key={delay} className="h-1.5 w-1.5 animate-pulse rounded-full bg-muted-foreground" style={{ animationDelay: `${delay}ms` }} />
                  ))}
                </span>
                <Button variant="ghost" size="sm" className="ml-auto h-6 gap-1 px-1.5 text-xs" onClick={() => setSpoken(entries.length)} data-testid="button-all-at-once">
                  <FastForward className="h-3 w-3" /> All at once
                </Button>
              </div>
            ) : null}
            <div ref={end} />
          </div>

          <div className="border-t border-border p-3">
            {partner ? (
              <>
                <p className="mb-2 flex items-center gap-2 text-sm">
                  {disc(partner)}
                  <span className="min-w-0 truncate">
                    You talk to <b data-testid="text-partner">{nameOf(partner)}</b>
                  </span>
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {QUESTIONS.map(({ id, text }) => (
                    <Button key={id} variant="outline" size="sm" className="h-7 rounded-full px-2.5 text-xs" onClick={() => ask(partner, id)} data-testid={`button-ask-${id}`}>
                      {text}
                    </Button>
                  ))}
                </div>
                {partnerValues.length > 0 ? (
                  <Tell key={partner} values={partnerValues} first={ears.heard.find(({ value }) => value.elementId === partner)?.value.key} onTell={tell} />
                ) : (
                  <p className="mt-2 text-xs text-muted-foreground">Nobody can tell it a value: it has none that was entered.</p>
                )}
              </>
            ) : (
              <p className="text-sm text-muted-foreground">Click an element in the diagram to talk to it.</p>
            )}
          </div>
        </aside>

        <main className="flex min-w-0 flex-1 flex-col">
          <nav className="flex flex-wrap gap-1 border-b border-border px-3 py-2" aria-label="Diagrams">
            {model.diagrams.map((diagram) => {
              const talking = picture.all.filter((id) => diagram.elementIds.includes(id)).length;
              return (
                <Button key={diagram.id} variant={diagram.id === viewId ? "secondary" : "ghost"} size="sm" className="h-7 gap-1.5 text-xs" onClick={() => setViewId(diagram.id)}>
                  {diagram.name}
                  {talking > 0 ? <span className="rounded-full bg-primary px-1.5 text-[10px] leading-4 text-primary-foreground">{talking}</span> : null}
                </Button>
              );
            })}
          </nav>
          <div className="relative min-h-0 flex-1">
            {elsewhere ? (
              <button
                type="button"
                className="absolute bottom-4 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2 rounded-full border border-border bg-popover px-3 py-1.5 text-xs shadow-md hover:bg-fg/5"
                onClick={() => setViewId(elsewhere.diagram.id)}
                data-testid="button-elsewhere"
              >
                <span>
                  <b>{nameOf(elsewhere.elementId)}</b> speaks in another diagram
                </span>
                <span className="text-accent-text font-medium">Open {elsewhere.diagram.name}</span>
              </button>
            ) : null}
            {viewId ? (
              <TalkPicture
                projectId={project.id}
                referencedMetamodels={metamodels}
                viewId={viewId}
                bubbles={picture.bubbles}
                speaking={picture.speaking}
                from={picture.from}
                spoke={picture.spoke}
                partner={partner}
                onPick={pick}
              />
            ) : (
              <p className="p-8 text-sm text-muted-foreground">This model has no diagram yet.</p>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}

/** What the diagram shows while an entry is heard: its round up to there. */
function pictureOf(entries: Entry[], current: Entry | undefined): { bubbles: Bubble[]; speaking: string[]; from: string[]; spoke: string[]; all: string[] } {
  const bubbles = new Map<string, Bubble>();
  const spoke: string[] = [];
  const all: string[] = [];
  let [speaking, from]: [string[], string[]] = [[], []];
  if (!current) return { bubbles: [], speaking, from, spoke, all };
  const put = (elementId: string, tone: Bubble["tone"], text: string) => {
    // The newest word of an element comes last, and stands where there is room.
    bubbles.delete(elementId);
    bubbles.set(elementId, { elementId, tone, text: shortly(text) });
  };
  for (const entry of entries.filter(({ round }) => round === current.round)) {
    if (entry.kind === "speech") all.push(...entry.speech.speakers);
    if (entry.id > current.id) continue;
    if (entry.kind === "told") {
      put(entry.value.elementId, "told", `${entry.value.name}: ${toldText({ text: entry.after, unit: entry.value.unit })}`);
      speaking = [entry.value.elementId];
    } else if (entry.kind === "answer") {
      put(entry.elementId, "says", entry.short);
      speaking = [entry.elementId];
    } else if (entry.kind === "speech") {
      const { speakers, lines, starts, stops } = entry.speech;
      spoke.push(...speaking);
      [speaking, from] = [speakers, entry.speech.from];
      // One bubble speaks for a crowd. An element's last value is mostly what its others are for.
      for (const id of speakers.length > 4 ? speakers.slice(0, 1) : speakers) {
        const line = [...lines].reverse().find((candidate) => candidate.elementId === id);
        const problem = starts.find(({ kind }) => kind === "issue");
        const solved = stops.find(({ kind }) => kind === "issue");
        const crowd = speakers.length > 4 ? `${speakers.length} of us: ` : "";
        if (problem) put(id, "problem", `${crowd}${problem.rule}`);
        else if (solved) put(id, "good", `${crowd}no longer: ${solved.rule}`);
        else if (line) put(id, "says", `${crowd}${line.name} ${changedText(line).after}`);
        else put(id, "says", `${crowd}${starts[0] ? starts[0].rule : `not ${stops[0]?.rule} any more`}`);
      }
    } else if (entry.kind === "silence") {
      spoke.push(...speaking);
      [speaking, from] = [[], []];
    }
  }
  return { bubbles: Array.from(bubbles.values()), speaking, from, spoke, all: Array.from(new Set(all)) };
}

interface StartProps {
  ears: ReturnType<typeof earsOf>;
  who: (id: string) => ReactNode;
  nameOf: (id: string) => string;
  typeOf: (id: string) => string | undefined;
  onTell: (value: Value) => void;
}

function Start({ ears, who, nameOf, typeOf, onTell }: StartProps) {
  const [open, setOpen] = useState(false);
  const far = ears.heard.reduce<typeof ears.heard>((list, ear) => (ear.reaches === 0 || list.some(({ value }) => value.elementId === ear.value.elementId || (value.name === ear.value.name && typeOf(value.elementId) === typeOf(ear.value.elementId))) ? list : [...list, ear]), []).slice(0, MOST_STARTERS);
  const all = ears.heard.length + ears.deaf.length;
  const deaf = useMemo(() => {
    const groups = new Map<string, Value[]>();
    ears.deaf.forEach((value) => groups.set(value.name, [...(groups.get(value.name) ?? []), value]));
    return Array.from(groups).sort((a, b) => b[1].length - a[1].length);
  }, [ears]);
  return (
    <div className="space-y-4 text-sm" data-testid="talk-start">
      <p>Tell an element something new. Whoever is touched by it speaks up, one after the other, and says whom they heard it from.</p>
      {far.length > 0 ? (
        <section>
          <h2 className="text-xs font-semibold text-muted-foreground">Heard farthest</h2>
          <ul className="mt-1">
            {far.map(({ value, reaches }) => (
              <li key={value.key}>
                <button type="button" className="flex w-full items-baseline gap-2 rounded px-1.5 py-1 text-left hover:bg-fg/5" onClick={() => onTell(value)} data-testid="row-heard">
                  <span className="min-w-0 flex-1 truncate">
                    {value.name} of <b>{nameOf(value.elementId)}</b>
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">{count(reaches, "other hears it", "others hear it")}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {deaf.length > 0 ? (
        <section data-testid="talk-deaf">
          <h2 className="text-xs font-semibold text-muted-foreground">Heard by nobody</h2>
          <p className="mt-1">
            {count(ears.deaf.length, "entered value")} of {all}: as things stand, no formula and no rule reads {ears.deaf.length === 1 ? "it" : "them"}. Only there to be read by people, or did somebody forget?
          </p>
          <ul className="mt-1 text-muted-foreground">
            {deaf.slice(0, open ? undefined : 5).map(([name, values]) => (
              <li key={name} className="truncate px-1.5 py-0.5">
                <span className="text-fg">{name}</span> of {values.length === 1 ? who(values[0].elementId) : <>{who(values[0].elementId)} and {count(values.length - 1, "other")}</>}
              </li>
            ))}
          </ul>
          {deaf.length > 5 ? (
            <Button variant="ghost" size="sm" className="text-accent-text h-auto px-1.5 py-0.5 text-xs" onClick={() => setOpen(!open)}>
              {open ? "Show fewer" : `${deaf.length - 5} more`}
            </Button>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

interface SpeechEntryProps {
  speech: Speech;
  type: string;
  disc: (id: string) => ReactNode;
  who: (id: string) => ReactNode;
  say: (sentence: Sentence) => ReactNode;
  looked: boolean;
  onLook: () => void;
}

function SpeechEntry({ speech, type, disc, who, say, looked, onLook }: SpeechEntryProps) {
  const { speakers, from, lines, starts, stops } = speech;
  const many = speakers.length > 1;
  // Where all say the same, it is said once.
  const wordsOf = (id: string) => JSON.stringify(lines.filter(({ elementId }) => elementId === id).map(({ name, before, after }) => [name, before, after]));
  const same = many && speakers.every((id) => wordsOf(id) === wordsOf(speakers[0]));
  const shown = same ? lines.filter(({ elementId }) => elementId === speakers[0]) : lines;
  const problem = starts.some(({ kind }) => kind === "issue");
  return (
    <div className="flex gap-2">
      {disc(speakers[0])}
      <div className={`min-w-0 max-w-[88%] rounded-2xl rounded-tl-sm border bg-card px-3 py-2 text-sm ${problem ? "border-destructive" : "border-border"} ${looked ? "ring-2 ring-primary" : ""}`} data-testid="talk-speech">
        <p className="flex items-baseline gap-2">
          <span className="min-w-0">
            {many ? (
              <>
                {say(names(speakers, 2))} <span className="text-xs text-muted-foreground">{speakers.length > 2 ? `all ${speakers.length}, ` : ""}{type}</span>
              </>
            ) : (
              who(speakers[0])
            )}
          </span>
          <button type="button" className="ml-auto shrink-0 text-xs text-muted-foreground hover:underline" onClick={onLook} title="Show this moment in the diagram">
            {looked ? "go on" : "show"}
          </button>
        </p>
        <p className="text-xs text-muted-foreground">{from.length > 0 ? <>heard it from {say(names(from, 2))}</> : "knows it first"}</p>
        <ul className="mt-1 space-y-0.5">
          {shown.slice(0, MOST_LINES).map((line, index) => {
            const { after, before, by, way } = changedText(line);
            return (
              <li key={index} title={`${line.before || "nothing"} → ${line.after || "nothing"}`}>
                {line.after === "" ? (
                  <>
                    I can no longer say my {line.name}. It was {before}.
                  </>
                ) : line.before === "" ? (
                  <>
                    Now I can say my {line.name}: <b>{after}</b>.
                  </>
                ) : (
                  <>
                    {many && !same ? <span className="text-muted-foreground">{who(line.elementId)}: </span> : null}
                    {same ? "Our" : "My"} {line.name}: <b>{after}</b> instead of {before}
                    {by ? (
                      <span className="ml-1 whitespace-nowrap text-xs text-muted-foreground">
                        {way === "up" ? "▲" : way === "down" ? "▼" : ""} {by}
                      </span>
                    ) : null}
                  </>
                )}
              </li>
            );
          })}
          {shown.length > MOST_LINES ? <li className="text-xs text-muted-foreground">and {shown.length - MOST_LINES} more like this</li> : null}
        </ul>
        {starts.map((verdict) =>
          verdict.kind === "issue" ? (
            <p key={verdict.key} className="mt-1 font-semibold text-destructive">
              That is a problem for {many ? "us" : "me"}: {verdict.rule}.{verdict.message ? <span className="font-normal"> {verdict.message}</span> : null}
            </p>
          ) : (
            <p key={verdict.key} className="mt-1">
              That makes {many ? "us" : "me"} “{verdict.rule}”.
            </p>
          ),
        )}
        {stops.map((verdict) => (
          <p key={verdict.key} className="mt-1">
            {verdict.kind === "issue" ? "This is no longer a problem" : `${many ? "We are" : "I am"} not “${verdict.rule}” any more`}
            {verdict.kind === "issue" ? <>: {verdict.rule}</> : null}.
          </p>
        ))}
      </div>
    </div>
  );
}

function Silence({ entry, who, onTakeBack }: { entry: Extract<Entry, { kind: "silence" }>; who: (id: string) => ReactNode; onTakeBack: (() => void) | null }) {
  const { silent, spoke, read, value } = entry;
  const [open, setOpen] = useState(false);
  const groups = (["unmoved", "elsewhere", "mute"] as const).flatMap((why) => {
    const ids = silent.filter((one) => one.why === why).map(({ elementId }) => elementId);
    return ids.length > 0 ? [{ why, ids }] : [];
  });
  return (
    <div className="rounded-lg border border-dashed border-border px-3 py-2 text-xs text-muted-foreground" data-testid="talk-silence">
      <p className="flex items-center gap-1.5 text-fg">
        <VolumeX className="h-3.5 w-3.5 shrink-0" />
        {spoke > 0 ? "Then it is quiet." : read ? "Nobody says anything. It was heard, and it makes no difference." : `Nobody says anything. As things stand, no formula and no rule reads this ${value.name}.`}
        {onTakeBack ? (
          <Button variant="ghost" size="sm" className="ml-auto h-6 shrink-0 gap-1 px-1.5 text-xs" onClick={onTakeBack} data-testid="button-take-back">
            <Undo2 className="h-3 w-3" /> Take it back
          </Button>
        ) : null}
      </p>
      {groups.length > 0 ? <p className="mt-1">Right beside, and silent:</p> : null}
      <ul>
        {groups.map(({ why, ids }) => (
          <li key={why}>
            {ids.slice(0, open ? undefined : 4).map((id, index) => (
              <span key={id}>
                {index > 0 ? ", " : ""}
                {who(id)}
              </span>
            ))}
            {ids.length > 4 ? (
              <>
                {" "}
                <button type="button" className="hover:underline" onClick={() => setOpen(!open)}>
                  {open ? "(fewer)" : `and ${ids.length - 4} more`}
                </button>
              </>
            ) : null}
            : {WHY[why]}
          </li>
        ))}
      </ul>
    </div>
  );
}

const FIELD = "h-8 min-w-0 rounded-md border border-input bg-background px-2 text-sm";

function Tell({ values, first, onTell }: { values: Value[]; first?: string; onTell: (value: Value, text: string) => void }) {
  const [key, setKey] = useState(first ?? values[0].key);
  const value = values.find((candidate) => candidate.key === key) ?? values[0];
  const [text, setText] = useState(value.text);
  const choices = value.type === "boolean" ? ["true", "false"] : value.type === "list" ? (value.options ?? null) : null;
  const typed = text.trim();
  const fits = typed !== value.text && (value.type !== "number" || typed === "" || Number.isFinite(Number(typed)));
  return (
    <form
      className="mt-2 flex items-center gap-1.5 text-sm"
      onSubmit={(event) => {
        event.preventDefault();
        if (fits) onTell(value, typed);
      }}
    >
      <span className="shrink-0">Your</span>
      <select
        className={`${FIELD} w-[150px]`}
        value={value.key}
        onChange={(event) => {
          setKey(event.target.value);
          setText(values.find((candidate) => candidate.key === event.target.value)?.text ?? "");
        }}
        aria-label="Which value"
        data-testid="select-tell"
      >
        {values.map((candidate) => (
          <option key={candidate.key} value={candidate.key}>
            {candidate.name}
          </option>
        ))}
      </select>
      <span className="shrink-0">is</span>
      {choices ? (
        <select className={`${FIELD} flex-1`} value={text} onChange={(event) => setText(event.target.value)} aria-label="The new value" data-testid="input-tell">
          {(choices.includes(text) ? choices : [text, ...choices]).map((choice) => (
            <option key={choice} value={choice}>
              {choice === "" ? "nothing" : value.type === "boolean" ? (choice === "true" ? "yes" : "no") : choice}
            </option>
          ))}
        </select>
      ) : (
        <Input className="h-8 min-w-0 flex-1 px-2 text-sm" type={value.type === "date" ? "date" : "text"} value={text} onChange={(event) => setText(event.target.value)} aria-label="The new value" data-testid="input-tell" />
      )}
      {value.unit ? <span className="max-w-16 shrink-0 truncate text-xs text-muted-foreground" title={value.unit}>{value.unit}</span> : null}
      <Button type="submit" size="sm" className="h-8 shrink-0" disabled={!fits} data-testid="button-tell">
        Tell it
      </Button>
    </form>
  );
}

