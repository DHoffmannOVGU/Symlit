import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, CircleAlert, Plus } from "lucide-react";
import { readText, writeText, type LineReading, type Vocabulary } from "@shared/written-model";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { highlightLine, wordList, type WordKind } from "./highlight";
import { WrittenPreview } from "./WrittenPreview";

/*
 * Experiment: a model written as sentences, read with the metamodel as the
 * grammar (shared/written-model.ts). Words on the left, the text in the
 * middle with what each line was read as, the picture on the right.
 */

interface WrittenWords {
  vocabulary: Vocabulary;
  views: { id: number; name: string; elementIds: string[] }[];
}
interface Added {
  viewId: number;
  viewName: string;
  created: { elements: number; relationships: number; values: number };
}

const LINE = 24;
const draftKey = (projectId: number) => `symlit:written-model:${projectId}`;
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const article = (word: string) => (/^[aeiou]/i.test(word) ? "an" : "a");

const wordClass: Record<WordKind, string> = {
  relationship: "text-accent-text",
  type: "text-warning",
  element: "underline decoration-fg/30 decoration-dotted underline-offset-4",
  "new-element": "",
};

function statusOf(line: LineReading): { tone: string; dot: string; text: string } {
  if (line.kind === "empty" || line.kind === "comment") return { tone: "", dot: "", text: "" };
  if (line.kind === "problem") return { tone: "text-destructive", dot: "bg-destructive", text: line.problem ?? "Not read" };
  if (line.known) return { tone: "text-muted-foreground", dot: "bg-fg/25", text: `${line.summary} · in the model` };
  return { tone: "text-success", dot: "bg-success", text: line.summary };
}

export function WrittenModel({ projectId, projectName }: { projectId: number; projectName: string }) {
  const queryClient = useQueryClient();
  const wordsQuery = useQuery({
    queryKey: ["/api/projects/written/vocabulary", projectId],
    queryFn: async () => (await (await apiRequest("GET", `/api/projects/${projectId}/written/vocabulary`)).json()) as WrittenWords,
  });
  const words = wordsQuery.data;

  const [text, setText] = useState(() => {
    try {
      return window.localStorage.getItem(draftKey(projectId)) ?? "";
    } catch {
      return "";
    }
  });
  useEffect(() => {
    try {
      window.localStorage.setItem(draftKey(projectId), text);
    } catch {
      // A draft that cannot be kept is still a text on the page.
    }
  }, [projectId, text]);

  const [caretLine, setCaretLine] = useState(1);
  const [target, setTarget] = useState<"new" | number>("new");
  const [viewName, setViewName] = useState("Written model");
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<Added | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);

  const reading = useMemo(() => (words ? readText(text, words.vocabulary) : null), [text, words]);
  const known = useMemo(() => {
    if (!words) return [];
    return wordList([
      ...words.vocabulary.relations.map((relation) => ({ phrase: relation.label, kind: "relationship" as const })),
      ...words.vocabulary.types.map((type) => ({ phrase: type.label, kind: "type" as const })),
      ...words.vocabulary.elements.map((element) => ({ phrase: element.name, kind: "element" as const })),
    ]);
  }, [words]);

  const typeLabel = useMemo(() => new Map((words?.vocabulary.types ?? []).map((type) => [type.id, type.label])), [words]);
  const sentences = useMemo(() => {
    if (!words) return [];
    const seen = new Set<string>();
    return words.vocabulary.relations
      .map((relation) => ({
        id: relation.id,
        source: typeLabel.get(relation.sourceTypeId) ?? "",
        label: relation.label,
        target: typeLabel.get(relation.targetTypeId) ?? "",
        attributes: (relation.attributes ?? []).map((attribute) => attribute.name),
      }))
      .filter((sentence) => {
        const key = `${sentence.source}|${sentence.label}|${sentence.target}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
  }, [words, typeLabel]);

  /** A text to start from, made of the metamodel's own words. */
  const placeholder = useMemo(() => {
    const first = sentences.find((sentence) => sentence.source && sentence.target);
    if (!first) return "";
    return [
      `<name> is ${article(first.source)} ${first.source}`,
      `<name> ${first.label} <name>, <name> and <name>`,
      `  <an attribute> <a value>`,
    ].join("\n");
  }, [sentences]);

  const insert = (snippet: string) => {
    const field = area.current;
    const at = field ? field.selectionStart : text.length;
    const before = text.slice(0, at);
    const glue = before === "" || /\s$/.test(before) ? "" : " ";
    const next = `${before}${glue}${snippet}${text.slice(field ? field.selectionEnd : at)}`;
    setText(next);
    window.requestAnimationFrame(() => {
      if (!field) return;
      field.focus();
      const caret = at + glue.length + snippet.length;
      field.setSelectionRange(caret, caret);
    });
  };

  const startFrom = (viewId: number) => {
    const view = words?.views.find((entry) => entry.id === viewId);
    if (!view || !words) return;
    const written = writeText(words.vocabulary, view.elementIds, { values: false });
    setText((current) => (current.trim() ? `${current.replace(/\s+$/, "")}\n\n# ${view.name}\n${written}\n` : `# ${view.name}\n${written}\n`));
    setAdded(null);
  };

  const add = async () => {
    setAdding(true);
    setFailure(null);
    try {
      const response = await apiRequest("POST", `/api/projects/${projectId}/written`, {
        text,
        ...(target === "new" ? { viewName } : { viewId: target }),
      });
      setAdded((await response.json()) as Added);
      // The model has changed: its diagrams, its elements and the timeline are read again.
      await queryClient.invalidateQueries();
    } catch (error) {
      setFailure(error instanceof Error ? error.message.replace(/^\d+:\s*/, "") : "The text could not be added.");
    } finally {
      setAdding(false);
    }
  };

  const noteCaret = () => {
    const field = area.current;
    if (field) setCaretLine(text.slice(0, field.selectionStart).split("\n").length);
  };
  const goToLine = (line: number) => {
    const field = area.current;
    if (!field) return;
    const start = text.split("\n").slice(0, line - 1).join("\n").length + (line > 1 ? 1 : 0);
    field.focus();
    field.setSelectionRange(start, start);
    setCaretLine(line);
  };

  const shell = (body: React.ReactNode) => (
    <div className="flex h-screen flex-col bg-background text-foreground" data-testid="written-model">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-border px-4">
        <Link href={`/project/${projectId}`} className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground" data-testid="link-back-to-model">
          <ArrowLeft className="h-4 w-4" />
          {projectName}
        </Link>
        <span className="text-fg/20">/</span>
        <h1 className="text-sm font-semibold">Write the model</h1>
        <span className="rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground">Experiment</span>
        <p className="ml-auto hidden text-xs text-muted-foreground lg:block">The metamodel is the grammar: its types, relationships and attributes are the words that are understood.</p>
      </header>
      {body}
    </div>
  );

  if (wordsQuery.isLoading) return shell(<p className="p-8 text-sm text-muted-foreground" role="status">Reading the metamodel…</p>);
  if (!words || !reading) return shell(<p className="p-8 text-sm" data-testid="written-unavailable">The model could not be read.</p>);
  if (words.vocabulary.types.length === 0) {
    return shell(
      <div className="max-w-xl p-8 text-sm" data-testid="written-no-words">
        <p className="font-medium">There are no words to write with yet.</p>
        <p className="mt-2 text-muted-foreground">
          Sentences are read with the types and relationships of the metamodels a model builds on. This project builds on none (or is a metamodel itself).
          Open a model that uses a metamodel and come back.
        </p>
      </div>,
    );
  }

  const lines = text.split("\n");
  const longest = lines.reduce((most, line) => Math.max(most, line.length), 0);
  const { counts } = reading;
  const nothingNew = counts.newElements + counts.newRelationships + counts.newValues === 0;
  const problems = reading.lines.filter((line) => line.kind === "problem");
  const caret = reading.lines[caretLine - 1];
  const untyped = reading.elements.filter((element) => !element.typeId && !element.existingId).length;
  /** New names that are close to a name of the model: maybe one of them, written differently. */
  const lookalikes = reading.elements.filter((element) => element.typeId && element.near && element.near.length > 0);
  const summary = [
    counts.newElements > 0 ? count(counts.newElements, "element") : "",
    counts.newRelationships > 0 ? count(counts.newRelationships, "relationship") : "",
    counts.newValues > 0 ? count(counts.newValues, "value") : "",
  ].filter(Boolean);

  return shell(
    <div className="grid min-h-0 flex-1 grid-cols-[228px_minmax(0,1.25fr)_minmax(0,1fr)]">
      {/* The words */}
      <aside className="min-h-0 overflow-y-auto border-r border-border p-4 text-sm" data-testid="written-words">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Kinds of thing</h2>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {words.vocabulary.types.map((type) => (
            <button
              key={type.id}
              type="button"
              disabled={type.abstract}
              onClick={() => insert(`is ${article(type.label)} ${type.label}`)}
              title={type.abstract ? "Abstract: an element is one of its kinds" : `Insert "is ${article(type.label)} ${type.label}"`}
              className="rounded-md border border-border px-2 py-0.5 text-xs text-warning hover:bg-fg/5 disabled:italic disabled:opacity-60"
            >
              {type.label}
            </button>
          ))}
        </div>

        <h2 className="mt-5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">What can be said</h2>
        <ul className="mt-2 space-y-1">
          {sentences.map((sentence) => (
            <li key={sentence.id}>
              <button
                type="button"
                onClick={() => insert(`${sentence.label} `)}
                title={`Insert "${sentence.label}"`}
                className="w-full rounded px-1.5 py-0.5 text-left text-xs leading-5 hover:bg-fg/5"
              >
                <span className="text-muted-foreground">{sentence.source}</span>{" "}
                <span className="font-medium text-accent-text">{sentence.label}</span>{" "}
                <span className="text-muted-foreground">{sentence.target}</span>
                {sentence.attributes.length > 0 ? <span className="text-fg/40"> ({sentence.attributes.join(", ")} …)</span> : null}
              </button>
            </li>
          ))}
        </ul>

        {reading.missingWords.length > 0 ? (
          <div data-testid="written-missing-words">
            <h2 className="mt-5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Words the metamodel lacks</h2>
            <p className="mt-1 text-xs text-muted-foreground">You used them; the metamodel does not have them. A list of what it might need.</p>
            <ul className="mt-2 space-y-1.5">
              {reading.missingWords.map((word) => (
                <li key={`${word.kind}-${word.word}-${word.between ?? ""}`} className="text-xs leading-5">
                  <button type="button" className="text-left hover:underline" onClick={() => goToLine(word.lines[0])}>
                    <span className="font-medium">{word.word}</span>
                    <span className="text-muted-foreground">
                      {" "}
                      · {word.kind === "type" ? "a type" : word.kind === "relationship" ? `a relationship, ${word.between}` : `an attribute of ${word.between}`}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {words.views.length > 0 ? (
          <>
            <h2 className="mt-5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Read a diagram back</h2>
            <p className="mt-1 text-xs text-muted-foreground">The sentences that say what a diagram of the model holds.</p>
            <select
              className="mt-2 h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
              value=""
              onChange={(event) => event.target.value && startFrom(Number(event.target.value))}
              data-testid="select-written-from-diagram"
              aria-label="Write out a diagram"
            >
              <option value="">Write out a diagram…</option>
              {words.views.map((view) => (
                <option key={view.id} value={view.id}>
                  {view.name}
                </option>
              ))}
            </select>
          </>
        ) : null}
      </aside>

      {/* The text and what each line was read as */}
      <section className="flex min-h-0 min-w-0 flex-col border-r border-border">
        <div className="min-h-0 flex-1 overflow-auto" onClick={() => area.current?.focus()}>
          <div className="flex min-h-full font-mono text-[13px]" style={{ lineHeight: `${LINE}px` }}>
            <div className="sticky left-0 z-10 w-11 shrink-0 select-none bg-background py-3 text-right text-fg/35" aria-hidden>
              {lines.map((_, index) => {
                const status = statusOf(reading.lines[index] ?? { line: index + 1, text: "", kind: "empty", summary: "" });
                return (
                  <div key={index} className="flex items-center justify-end gap-1.5 pr-2" style={{ height: LINE }}>
                    {status.dot ? <span className={`h-1.5 w-1.5 rounded-full ${status.dot}`} /> : null}
                    <span className="text-[11px]">{index + 1}</span>
                  </div>
                );
              })}
            </div>
            <div className="relative min-w-0 flex-1 overflow-x-auto py-3">
              <div className="relative" style={{ width: `max(100%, ${longest + 4}ch)`, height: Math.max(lines.length, 12) * LINE }}>
                <div className="pointer-events-none absolute inset-0 whitespace-pre" aria-hidden data-testid="written-highlight">
                  {lines.map((line, index) => {
                    const read = reading.lines[index];
                    const muted = read?.kind === "comment";
                    return (
                      <div
                        key={index}
                        className={`${read?.kind === "problem" ? "bg-danger-subtle" : index + 1 === caretLine ? "bg-fg/[0.04]" : ""} ${muted ? "text-fg/45" : ""}`}
                        style={{ height: LINE }}
                      >
                        {muted ? line : highlightLine(line, known).map((stretch, at) => (
                          <span key={at} className={stretch.kind ? wordClass[stretch.kind] : undefined}>
                            {stretch.text}
                          </span>
                        ))}
                      </div>
                    );
                  })}
                </div>
                <textarea
                  ref={area}
                  value={text}
                  onChange={(event) => {
                    setText(event.target.value);
                    setAdded(null);
                    setFailure(null);
                  }}
                  onSelect={noteCaret}
                  onKeyUp={noteCaret}
                  onClick={noteCaret}
                  wrap="off"
                  spellCheck={false}
                  autoFocus
                  placeholder={placeholder}
                  className="absolute inset-0 h-full w-full resize-none overflow-hidden whitespace-pre border-0 bg-transparent p-0 text-transparent caret-fg outline-none placeholder:text-fg/35"
                  style={{ lineHeight: `${LINE}px`, font: "inherit" }}
                  data-testid="textarea-written-model"
                  aria-label="The model as sentences"
                />
              </div>
            </div>
            <div className="w-[36%] min-w-[200px] max-w-[300px] shrink-0 border-l border-border/60 py-3 font-sans text-xs" data-testid="written-readings">
              {lines.map((_, index) => {
                const read = reading.lines[index];
                const status = read ? statusOf(read) : null;
                return (
                  <div
                    key={index}
                    className={`truncate px-3 ${status?.tone ?? ""} ${index + 1 === caretLine ? "bg-fg/[0.04]" : ""}`}
                    style={{ height: LINE, lineHeight: `${LINE}px` }}
                    title={status?.text}
                  >
                    {status?.text}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* The line the caret is in, in full; or every line that could not be read. */}
        <div className="max-h-[34%] shrink-0 overflow-y-auto border-t border-border px-4 py-3 text-[13px] leading-5" data-testid="written-line-detail">
          {caret?.kind === "problem" ? (
            <div className="flex gap-2">
              <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
              <div>
                <p>
                  <span className="text-muted-foreground">Line {caret.line}:</span> {caret.problem}
                </p>
                {caret.hint ? <p className="mt-0.5 text-muted-foreground">{caret.hint}</p> : null}
              </div>
            </div>
          ) : problems.length > 0 ? (
            <div>
              <p className="text-muted-foreground">
                {count(problems.length, "line")} could not be read. {problems.length === 1 ? "It is" : "They are"} left out when the text is added.
              </p>
              <ul className="mt-1 space-y-0.5">
                {problems.slice(0, 6).map((line) => (
                  <li key={line.line}>
                    <button type="button" className="text-left hover:underline" onClick={() => goToLine(line.line)}>
                      <span className="text-muted-foreground">Line {line.line}:</span> {line.problem}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : lookalikes.length > 0 ? (
            <div data-testid="written-lookalikes">
              <p className="text-muted-foreground">Every line was read. {lookalikes.length === 1 ? "One new name is" : "Some new names are"} close to a name the model has:</p>
              <ul className="mt-1 space-y-0.5">
                {lookalikes.slice(0, 5).map((element) => (
                  <li key={element.key}>
                    <button type="button" className="text-left hover:underline" onClick={() => goToLine(element.line)}>
                      <span className="text-muted-foreground">Line {element.line}:</span> {element.name} is new. The model has {element.near!.map((name) => `“${name}”`).join(" and ")}.
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : text.trim() === "" ? (
            <p className="text-muted-foreground">
              One sentence per line. Say what something is (“<span className="text-foreground">P-101 is a Pump</span>”), or just say what it does: the relationship tells what
              kind of thing stands on either side. Indent a line to go on about the thing above. Click a word on the left to insert it.
            </p>
          ) : (
            <p className="flex items-center gap-2 text-muted-foreground">
              <Check className="h-4 w-4 text-success" />
              Every line was read.
              {untyped > 0 ? ` ${count(untyped, "name")} without a type.` : ""}
            </p>
          )}
        </div>
      </section>

      {/* The picture, and adding it */}
      <section className="flex min-h-0 min-w-0 flex-col bg-canvas">
        <div className="flex items-center gap-4 px-4 pt-3 text-[11px] text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <span className="h-3 w-5 rounded-sm border-2 border-fg/50" /> new
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-3 w-5 rounded-sm border border-dashed border-fg/50" /> in the model
          </span>
        </div>
        <div className="min-h-0 flex-1 p-3">
          <WrittenPreview reading={reading} vocabulary={words.vocabulary} layoutViewId={words.views[0]?.id ?? null} />
        </div>
        <div className="shrink-0 border-t border-border bg-background px-4 py-3">
          {added ? (
            <div className="flex items-center gap-3 text-sm" data-testid="written-added">
              <Check className="h-4 w-4 shrink-0 text-success" />
              <p className="min-w-0 flex-1">
                Added{" "}
                {[
                  added.created.elements > 0 ? count(added.created.elements, "element") : "",
                  added.created.relationships > 0 ? count(added.created.relationships, "relationship") : "",
                  added.created.values > 0 ? count(added.created.values, "value") : "",
                ]
                  .filter(Boolean)
                  .join(", ")}{" "}
                to “{added.viewName}”.
              </p>
              <Button asChild size="sm">
                <Link href={`/project/${projectId}/view/${added.viewId}`} data-testid="link-open-written-diagram">
                  Open the diagram
                </Link>
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-muted-foreground">Add to</span>
              <select
                className="h-8 max-w-[180px] rounded-md border border-input bg-background px-2 text-sm"
                value={target === "new" ? "new" : String(target)}
                onChange={(event) => setTarget(event.target.value === "new" ? "new" : Number(event.target.value))}
                data-testid="select-written-target"
                aria-label="Where to add it"
              >
                <option value="new">a new diagram</option>
                {words.views.map((view) => (
                  <option key={view.id} value={view.id}>
                    {view.name}
                  </option>
                ))}
              </select>
              {target === "new" ? (
                <input
                  className="h-8 w-40 rounded-md border border-input bg-background px-2 text-sm"
                  value={viewName}
                  onChange={(event) => setViewName(event.target.value)}
                  aria-label="Name of the new diagram"
                  data-testid="input-written-diagram-name"
                />
              ) : null}
              <Button size="sm" className="ml-auto" disabled={nothingNew || adding} onClick={add} data-testid="button-add-written">
                <Plus className="mr-1.5 h-4 w-4" />
                {adding ? "Adding…" : nothingNew ? "Nothing new to add" : `Add ${summary.join(", ")}`}
              </Button>
              {failure ? <p className="w-full text-destructive">{failure}</p> : null}
            </div>
          )}
        </div>
      </section>
    </div>,
  );
}
