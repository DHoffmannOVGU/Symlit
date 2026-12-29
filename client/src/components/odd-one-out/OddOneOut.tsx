import { useMemo, useState } from "react";
import { Link } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check } from "lucide-react";
import { closestFact, factsOf, modelDistance, nextThree, type Distinction } from "@shared/odd-one-out";
import { Button } from "@/components/ui/button";
import { apiRequest } from "@/lib/queryClient";
import { Findings } from "./Findings";
import { count, emptySession, readSession, storeSession, type Model, type Round, type Session } from "./session";
import { Table } from "./Table";

/*
 * Experiment: which one is different? (shared/odd-one-out.ts). Three elements
 * of a type on the table on the left; on the right what sets them apart by
 * now, and what of it the model did not know.
 */

/** Fewer elements of a type than this cannot be compared three at a time in a useful way. */
const FEWEST = 4;

export function OddOneOut({ projectId, projectName }: { projectId: number; projectName: string }) {
  const model = useQuery({
    queryKey: ["odd-one-out", projectId],
    queryFn: async () => (await (await apiRequest("GET", `/api/projects/${projectId}/odd-one-out`)).json()) as Model,
    staleTime: 0,
  });
  const types = useMemo(() => {
    const found = new Map<string, { id: string; name: string; ids: string[] }>();
    model.data?.elements.forEach(({ id, type, typeId }) => {
      const entry = found.get(typeId!) ?? { id: typeId!, name: type, ids: [] };
      entry.ids.push(id);
      found.set(typeId!, entry);
    });
    return Array.from(found.values())
      .filter(({ ids }) => ids.length >= FEWEST)
      .sort((one, other) => other.ids.length - one.ids.length);
  }, [model.data]);
  const [picked, setPicked] = useState<string | null>(null);
  const type = types.find(({ id }) => id === picked) ?? types[0];

  return (
    <div className="flex h-screen flex-col bg-background text-fg" data-testid="page-different">
      <header className="flex flex-wrap items-center gap-2 border-b border-border bg-card px-4 py-2">
        <Button asChild variant="ghost" size="sm" className="gap-1.5">
          <Link href={`/project/${projectId}`}>
            <ArrowLeft className="h-4 w-4" /> Back to the model
          </Link>
        </Button>
        <h1 className="truncate text-sm font-semibold">{projectName}</h1>
        <span className="rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground">Experiment</span>
        {type ? (
          <label className="ml-auto flex items-center gap-2 text-sm">
            <span className="text-muted-foreground">Compare</span>
            <select className="h-8 max-w-[18rem] rounded-md border border-input bg-card px-2 text-sm" value={type.id} onChange={(event) => setPicked(event.target.value)} data-testid="select-type">
              {types.map(({ id, name, ids }) => (
                <option key={id} value={id}>
                  {name} ({ids.length})
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </header>
      {model.data && type ? (
        <Talk key={type.id} projectId={projectId} type={type} model={model.data} />
      ) : (
        <p className="p-8 text-sm text-muted-foreground">
          {model.isError ? "The model could not be read." : model.data ? `No type has ${FEWEST} elements or more in this model, so there is nothing to compare yet.` : "Reading the model…"}
        </p>
      )}
    </div>
  );
}

function Talk({ projectId, type, model }: { projectId: number; type: { id: string; name: string; ids: string[] }; model: Model }) {
  const queryClient = useQueryClient();
  const elements = useMemo(() => new Map(model.elements.filter(({ typeId }) => typeId === type.id).map((element) => [element.id, element])), [model, type.id]);
  const facts = useMemo(() => factsOf(Array.from(elements.values()), model.relationships, new Map(model.elements.map(({ id, name }) => [id, name]))), [elements, model]);
  const distance = useMemo(() => modelDistance(facts), [facts]);
  /** With three on the table, if there are three left that were not there yet. */
  const dealt = (session: Session): Session => {
    const three = nextThree(type.ids, session.distinctions, session.seen, distance, session.hard);
    const round: Round | null = three ? { id: three.join(" "), three, step: "pick", a: "", b: "", name: "", sides: {}, placed: [] } : null;
    return { ...session, seen: three ? [...session.seen, three] : session.seen, round };
  };
  const [session, setSession] = useState<Session>(() => {
    const stored = readSession(projectId, type.id, type.ids);
    return stored.round ? stored : dealt(stored);
  });
  /** Said otherwise than proposed: new ones are kept, known ones are not. */
  const [choices, setChoices] = useState<Record<string, boolean>>({});
  const [keeping, setKeeping] = useState(false);
  const [problem, setProblem] = useState("");
  const change = (next: Session) => {
    setSession(next);
    storeSession(projectId, type.id, next);
  };

  const { distinctions, round } = session;
  // What an attribute with options says already is not proposed again; what merely fits may be a coincidence.
  const known = ({ sides }: Distinction) => !!closestFact(facts, sides)?.fact.chosen;
  const chosen = new Set(distinctions.filter((distinction) => !distinction.kept && (choices[distinction.id] ?? !known(distinction))).map(({ id }) => id));
  const nameOf = (distinction: Distinction) => distinction.name || `${distinction.a} or ${distinction.b}`;

  const keep = async () => {
    setKeeping(true);
    setProblem("");
    try {
      const kept = distinctions.filter(({ id }) => chosen.has(id));
      await apiRequest("POST", `/api/projects/${projectId}/odd-one-out/keep`, {
        typeId: type.id,
        distinctions: kept.map((distinction) => ({
          name: nameOf(distinction),
          options: [distinction.a, distinction.b],
          values: Object.fromEntries(Object.entries(distinction.sides).flatMap(([id, side]) => (side === "none" ? [] : [[id, side === "a" ? distinction.a : distinction.b]]))),
        })),
      });
      change({ ...session, distinctions: distinctions.map((distinction) => (chosen.has(distinction.id) ? { ...distinction, name: nameOf(distinction), kept: true } : distinction)) });
      // The editor reads the diagrams, their contents and the metamodel anew.
      await queryClient.invalidateQueries();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "The differences could not be kept.");
    } finally {
      setKeeping(false);
    }
  };

  return (
    <main className="grid min-h-0 flex-1 lg:grid-cols-[minmax(0,1.75fr)_minmax(20rem,1fr)]">
      <div className="flex min-h-0 flex-col overflow-y-auto border-r border-border bg-canvas">
        {round ? (
          <Table
            typeName={type.name}
            elements={elements}
            looks={model.looks}
            facts={facts}
            round={round}
            onChange={(next) => change({ ...session, round: next })}
            onNext={() => change(dealt(session))}
            onDone={({ id, name, a, b, sides }) => change(dealt({ ...session, distinctions: [...distinctions, { id, name, a, b, sides }] }))}
          />
        ) : (
          <p className="p-10 text-center text-lg">You have seen every three there are.</p>
        )}
        {round && round.step !== "sort" ? (
          <label className="mt-auto flex items-center justify-center gap-2 p-4 text-sm text-muted-foreground">
            <input type="checkbox" checked={session.hard} onChange={(event) => change(dealt({ ...session, hard: event.target.checked }))} data-testid="check-hard" />
            Show me elements the model can hardly tell apart
          </label>
        ) : null}
      </div>
      <aside className="flex min-h-0 flex-col bg-card">
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
          <Findings
            typeName={type.name}
            elements={elements}
            facts={facts}
            distinctions={distinctions}
            chosen={chosen}
            onChoose={(id, on) => setChoices({ ...choices, [id]: on })}
            onRemove={(id) => change({ ...session, distinctions: distinctions.filter((distinction) => distinction.id !== id) })}
          />
        </div>
        {distinctions.length > 0 ? (
          <div className="space-y-2 border-t border-border px-5 py-3">
            {problem ? <p className="text-sm text-destructive">{problem}</p> : null}
            <div className="flex items-center gap-2">
              <Button size="sm" disabled={chosen.size === 0 || keeping} onClick={keep} data-testid="button-keep">
                <Check className="mr-1 h-3.5 w-3.5" /> Put {chosen.size === 0 ? "it" : count(chosen.size, "difference")} into the model
              </Button>
              <Button size="sm" variant="ghost" onClick={() => change(dealt(emptySession()))}>
                Start over
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">Each becomes a List attribute of {type.name} in the metamodel, with your answers as the values.</p>
          </div>
        ) : null}
      </aside>
    </main>
  );
}
