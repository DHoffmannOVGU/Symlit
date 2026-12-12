import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { PackagePlus, X } from "lucide-react";
import { api } from "@shared/routes";
import { getTypeAncestors } from "@shared/metamodel-inheritance";
import type { Companion, CompanionListing } from "@shared/patterns";
import { apiCall } from "@/lib/api-client";
import { dispatchDiagramEvent } from "@/lib/diagram-events";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDiagramModel } from "../../state/DiagramModelProvider";

const selectClass =
  "h-9 w-full rounded-md border border-input bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring";

/** A type id without the `mm:<project>:` prefix models use for it. */
const localId = (typeId: string) => /^mm:\d+:(.+)$/.exec(typeId)?.[1] ?? typeId;

/**
 * On a metamodel type: the patterns its elements bring along (companions),
 * such as a PLC's security requirements. Offered are this metamodel's
 * patterns with a slot the type fits (docs/decisions/patterns.md, K1).
 */
export function TypeCompanionsEditor({
  typeNodeId,
  value,
  onChange,
}: {
  typeNodeId: string;
  value: Companion[];
  onChange: (next: Companion[]) => void;
}) {
  const { projectId, parentMap } = useDiagramModel();
  const [patternId, setPatternId] = useState("");
  const [diagram, setDiagram] = useState("");
  const patternsQuery = useQuery({
    queryKey: [api.patterns.list.path, projectId],
    queryFn: async () => (await apiCall(api.patterns.list, { params: { projectId }, allowNotFound: true })) ?? [],
    staleTime: 30_000,
  });
  const fitting = useMemo(() => {
    const own = new Set([typeNodeId, ...getTypeAncestors(typeNodeId, parentMap)].map(localId));
    return (patternsQuery.data ?? []).filter((pattern) =>
      pattern.slots.some((slot) => slot.typeId && own.has(localId(slot.typeId))),
    );
  }, [parentMap, patternsQuery.data, typeNodeId]);
  const nameOf = (id: number) => patternsQuery.data?.find((pattern) => pattern.id === id)?.name ?? "Deleted pattern";
  const offered = fitting.filter((pattern) => !value.some((entry) => entry.patternId === pattern.id));

  return (
    <div className="space-y-2 rounded-lg border border-violet-200 bg-violet-50/50 p-3" data-testid="type-companions-section">
      <div>
        <span className="text-sm font-medium">Brings along</span>
        <span className="block text-xs text-muted-foreground">
          Patterns an element of this type can bring, such as its requirements or failure modes. The element takes
          the pattern&apos;s slot. Mark pattern elements as shared to have them once per model.
        </span>
      </div>
      {value.length > 0 && (
        <ul className="space-y-1">
          {value.map((entry) => (
            <li
              key={entry.patternId}
              className="flex items-center justify-between gap-2 rounded-md border bg-background px-2 py-1 text-sm"
              data-testid="type-companion"
            >
              <span>
                {nameOf(entry.patternId)}
                <span className="text-muted-foreground"> → {entry.diagram?.trim() || "same diagram"}</span>
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-6 w-6"
                aria-label={`Remove ${nameOf(entry.patternId)}`}
                onClick={() => onChange(value.filter((other) => other.patternId !== entry.patternId))}
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {offered.length === 0 ? (
        <p className="text-xs text-muted-foreground" data-testid="type-companions-none">
          {fitting.length === 0
            ? "No pattern of this metamodel has a slot of this type yet. Create one under Patterns and mark the element as a slot."
            : "All patterns with a slot of this type are listed."}
        </p>
      ) : (
        <div className="space-y-2">
          <select
            className={selectClass}
            value={patternId}
            onChange={(event) => setPatternId(event.target.value)}
            aria-label="Pattern to bring along"
            data-testid="select-type-companion"
          >
            <option value="">Choose a pattern…</option>
            {offered.map((pattern) => (
              <option key={pattern.id} value={pattern.id}>
                {pattern.name}
              </option>
            ))}
          </select>
          <div className="flex gap-2">
            <Input
              value={diagram}
              onChange={(event) => setDiagram(event.target.value)}
              placeholder="Diagram, e.g. Security (empty: same diagram)"
              aria-label="Diagram the content goes into"
              data-testid="input-type-companion-diagram"
            />
            <Button
              type="button"
              variant="outline"
              disabled={!patternId}
              onClick={() => {
                onChange([...value, { patternId: Number(patternId), ...(diagram.trim() ? { diagram: diagram.trim() } : {}) }]);
                setPatternId("");
                setDiagram("");
              }}
              data-testid="button-add-type-companion"
            >
              Add
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** What an element's type (or a type it specializes) brings along. */
export function useElementCompanions(typeId: string | undefined) {
  const { projectId, parentMap, projectType, isPatternView } = useDiagramModel();
  const enabled = projectType === "instance" && !isPatternView && !!typeId;
  const query = useQuery({
    queryKey: [api.patterns.companions.path, projectId],
    queryFn: async () => (await apiCall(api.patterns.companions, { params: { projectId }, allowNotFound: true })) ?? [],
    enabled,
    staleTime: 30_000,
  });
  return useMemo(() => {
    if (!enabled || !typeId) return [] as CompanionListing[];
    const types = getTypeAncestors(typeId, parentMap);
    return (query.data ?? []).filter((entry) => types.has(entry.typeId));
  }, [enabled, parentMap, query.data, typeId]);
}

/** On a model element: add what its type brings along (K2). */
export function ElementCompanionsSection({ nodeId, typeId }: { nodeId: string; typeId: string | undefined }) {
  const { viewId } = useDiagramModel();
  const companions = useElementCompanions(typeId);
  if (companions.length === 0) return null;
  return (
    <div className="space-y-2 rounded-lg border border-violet-200 bg-violet-50/50 p-3" data-testid="element-companions-section">
      <span className="block text-sm font-medium">Brings along</span>
      {companions.map((companion) => (
        <Button
          key={companion.patternId}
          type="button"
          variant="outline"
          size="sm"
          className="h-auto w-full justify-start whitespace-normal py-1.5 text-left"
          onClick={() =>
            dispatchDiagramEvent("add-companion-request", {
              viewId,
              nodeId,
              patternId: companion.patternId,
              slotId: companion.slotId,
              patternName: companion.patternName,
              diagram: companion.diagram,
            })
          }
          data-testid={`button-add-companion-${companion.patternId}`}
        >
          <PackagePlus className="mr-2 h-4 w-4 shrink-0 text-primary" />
          <span>
            Add {companion.patternName}
            <span className="block text-xs text-muted-foreground">
              {companion.diagram ? `into the ${companion.diagram} diagram` : "into this diagram"}
            </span>
          </span>
        </Button>
      ))}
    </div>
  );
}
