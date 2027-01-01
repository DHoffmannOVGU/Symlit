import { useMemo, useState } from "react";
import type { FittingElement, InterfaceConnection } from "@shared/interfaces";
import { Button } from "@/components/ui/button";
import type { PartDefEdge } from "../hooks/useMetamodelParts";
import { useCanvasInsertion } from "../canvas/useCanvasInsertion";
import { useConnect } from "../hooks/useConnections";
import { useRelatedCalculation } from "../related/RelatedCalculationProvider";
import { useDiagramModel } from "../state/DiagramModelProvider";
import { useDiagramStore, useDiagramStoreApi } from "../state/DiagramStoreProvider";
import { useModelInterfaces } from "../state/InterfacesProvider";

/** So many fitting elements are named; the rest is a number. */
const NAMED = 2;

type Choice = { connection: InterfaceConnection<PartDefEdge>; element: FittingElement };

/** The interfaces folded into an element: what each is connected to, and what an open one can be connected to. */
export default function InterfaceList({ partId, label, onUnfold }: { partId: string; label: string; onUnfold?: () => void }) {
  const { folding } = useDiagramModel();
  const nodes = useDiagramStore((state) => state.nodes);
  const store = useDiagramStoreApi();
  const model = useModelInterfaces();
  const { ruleGraph } = useRelatedCalculation();
  const { insertNodeIntoView } = useCanvasInsertion();
  const connect = useConnect();
  const [choosing, setChoosing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const names = useMemo(() => new Map((ruleGraph?.elements ?? []).map((element) => [element.id, element.name])), [ruleGraph]);
  const nameOf = (id: string) => names.get(id)?.trim() || "an unnamed element";
  /** "Load management, LAN switch"; an element that is no one's interface by its own name. */
  const inPart = (id: string) => {
    const owner = model?.ownerOf(id);
    return owner === undefined ? nameOf(id) : `${nameOf(owner)}, ${nameOf(id)}`;
  };
  const ids = (folding.interfacesOf.get(partId) ?? []).filter((id) => folding.shownAt.has(id));
  const byId = new Map(nodes.map((node) => [node.id, node]));

  const connectTo = async (id: string, { connection, element }: Choice) => {
    setBusy(true);
    try {
      const placed = (each: string) => store.getState().nodes.some((node) => node.id === each);
      // Shown in another diagram only: its part is placed in this one, and it comes along.
      if (!placed(element.id)) await insertNodeIntoView(model?.ownerOf(element.id) ?? element.id);
      if (!placed(element.id)) return;
      const ends = connection.end === "source" ? { source: id, target: element.id } : { source: element.id, target: id };
      connect({ relation: connection.relation, ...ends });
      setChoosing(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label={`Interfaces of ${label}`} className="rounded-lg border border-border bg-popover px-3 pb-1 pt-2 text-xs text-popover-foreground shadow-lg" data-testid="interface-list">
      <header className="flex items-center justify-between gap-2 pb-2">
        <h3 className="truncate font-semibold">Interfaces of {label}</h3>
        {onUnfold ? (
          <Button size="sm" variant="outline" className="h-6 shrink-0 px-2 text-xs" onClick={onUnfold} data-testid="button-unfold-interfaces">
            Unfold
          </Button>
        ) : null}
      </header>
      <ul className="max-h-64 overflow-y-auto">
        {ids.map((id) => {
          const connections = model?.connectionsOf(id) ?? [];
          const missing = connections.filter((connection) => connection.connected.length < connection.range.min);
          const connected = connections.flatMap((connection) =>
            connection.connected.map((other) => `${connection.relation.label?.trim() || "connected to"} ${connection.end === "target" ? "← " : ""}${nameOf(model?.ownerOf(other) ?? other)}`),
          );
          const choices: Choice[] = missing.flatMap((connection) => (model?.fitting(id, connection) ?? []).map((element) => ({ connection, element })));
          const named = choices.slice(0, NAMED).map(({ element }) => `${inPart(element.id)}${element.max === null || element.max === 1 ? "" : ` (${element.free} of ${element.max} free)`}`);
          return (
            <li key={id} className="border-t border-border/60 py-1.5" data-testid="interface-list-item">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <span className="break-words">{byId.get(id)?.data.label || "Interface"}</span>
                  {missing.length > 0 ? <span className="ml-1.5 rounded bg-amber-500/20 px-1 py-px text-[10px] font-semibold text-amber-800">open</span> : null}
                  {missing.length > 0 ? (
                    <p className="text-muted-foreground">
                      {choices.length === 0
                        ? "Nothing in the model that fits is free"
                        : `Fits ${named.join("; ")}${choices.length > NAMED ? ` and ${choices.length - NAMED} more` : ""}`}
                    </p>
                  ) : null}
                </div>
                {choices.length > 0 ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-6 shrink-0 px-2 text-xs"
                    disabled={busy}
                    aria-expanded={choices.length > 1 ? choosing === id : undefined}
                    onClick={() => (choices.length === 1 ? void connectTo(id, choices[0]) : setChoosing(choosing === id ? null : id))}
                    data-testid="button-connect-interface"
                  >
                    Connect
                  </Button>
                ) : connected.length > 0 ? (
                  <span className="shrink-0 text-right text-muted-foreground">
                    {connected.slice(0, 3).map((text, index) => (
                      <span key={index} className="block">{text}</span>
                    ))}
                    {connected.length > 3 ? <span className="block">and {connected.length - 3} more</span> : null}
                  </span>
                ) : missing.length === 0 && model ? (
                  <span className="shrink-0 text-muted-foreground">not connected</span>
                ) : null}
              </div>
              {choosing === id && choices.length > 1 ? (
                <ul className="mt-1 space-y-0.5" aria-label="What to connect it to">
                  {choices.map((choice) => (
                    <li key={`${choice.connection.relation.id}|${choice.connection.end}|${choice.element.id}`}>
                      <button
                        type="button"
                        className="w-full rounded px-2 py-1 text-left hover:bg-muted"
                        disabled={busy}
                        onClick={() => void connectTo(id, choice)}
                        data-testid="interface-choice"
                      >
                        {inPart(choice.element.id)}
                        <span className="text-muted-foreground"> · {choice.connection.relation.label?.trim() || choice.connection.relation.edgeType}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
