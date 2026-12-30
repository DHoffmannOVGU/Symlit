import { useCallback, useEffect, useMemo, useState, type DragEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { useReactFlow } from "@xyflow/react";
import { api, type PatternListing } from "@shared/routes";
import { fitsSlot, type PatternSlotSummary } from "@shared/patterns";
import { configurationProblems, defaultConfiguration, readCount, toggleFeature, type PatternBlank } from "@shared/variability";
import { isStoredNumber } from "@/lib/number-text";
import { apiCall } from "@/lib/api-client";
import { PATTERN_DRAG_MIME, subscribeDiagramEvent } from "@/lib/diagram-events";
import { useToast } from "@/hooks/use-toast";
import { useDiagramModel } from "../state/DiagramModelProvider";
import { useDiagramStoreApi } from "../state/DiagramStoreProvider";
import type { DiagramNode as Node } from "../types";
import type { PatternInsertOptions } from "./useCanvasInsertion";

/** "Create new" in a slot's choice: the slot is copied like any other element. */
export const NEW_FOR_SLOT = "";

export interface PatternInsertRequest {
  /** The pattern to insert; null while the user still picks one ("Complete with pattern"). */
  patternId: number | null;
  /** Patterns offered when none is picked yet. */
  choices: PatternListing[];
  /** None of them has a slot the element fits: they are all there are, and go in beside it (#517). */
  noneFits?: boolean;
  /** Slot element id -> element of this diagram, or NEW_FOR_SLOT. */
  bindings: Record<string, string>;
  /** The slot the drop target or selected element took; the copy is laid out around it. */
  anchor?: string;
  /** Where the copy goes (the anchor element's position when there is one). */
  position?: { x: number; y: number };
  /** The element the request started from (drop target or selection). */
  startNodeId?: string;
}

/** What is wrong with the answer for a blank; leaving it empty is fine. */
function blankProblem(blank: PatternBlank, value: string): string | null {
  if (!value.trim()) return null;
  if (blank.kind === "count" && readCount(value) === null) return "A whole number from 0 to 500";
  return blank.kind === "number" && !isStoredNumber(value) ? "A number" : null;
}

const label = (node: Node) => (typeof node.data?.label === "string" && node.data.label.trim()) || node.id;

/**
 * Inserting a pattern, with slots: from the sidebar's insert button, by
 * dropping a pattern on the canvas (onto an element, which then takes the
 * slot it fits), or with "Complete with pattern" on a selected element. When
 * there is something to choose (a name, or elements for the other slots) a
 * dialog asks; otherwise the pattern goes in at once.
 */
export function usePatternInsertFlow(
  insertPatternIntoView: (patternId: number, options?: PatternInsertOptions) => Promise<boolean>,
) {
  const { projectId, viewId, fitMap, isPatternView, projectType } = useDiagramModel();
  const diagramStore = useDiagramStoreApi();
  const { screenToFlowPosition, getInternalNode } = useReactFlow();
  const { toast } = useToast();
  const [request, setRequest] = useState<PatternInsertRequest | null>(null);
  const [name, setName] = useState("");
  /** What the pattern's other blanks get, by blank (V8). */
  const [values, setValues] = useState<Record<string, string>>({});
  /** The options chosen for a pattern that has some (docs/decisions/patterns.md, V3). */
  const [configuration, setConfiguration] = useState<string[]>([]);

  const patternsQuery = useQuery({
    queryKey: [api.patterns.list.path, projectId],
    queryFn: async () => (await apiCall(api.patterns.list, { params: { projectId }, allowNotFound: true })) ?? [],
    staleTime: 30_000,
  });
  const patterns = useMemo(() => patternsQuery.data ?? [], [patternsQuery.data]);
  /** Patterns go into diagrams of models, not into patterns or metamodels. */
  const canInsert = projectType === "instance" && !isPatternView;

  const modelElements = useCallback(
    () => diagramStore.getState().nodes.filter((node) => node.type === "part"),
    [diagramStore],
  );
  const candidatesFor = useCallback(
    (slot: PatternSlotSummary) => modelElements().filter((node) => fitsSlot(slot, node, fitMap)),
    [modelElements, fitMap],
  );
  const absolutePosition = useCallback(
    (nodeId: string) => {
      const internal = getInternalNode(nodeId);
      return internal?.internals.positionAbsolute ?? diagramStore.getState().nodes.find((n) => n.id === nodeId)?.position;
    },
    [diagramStore, getInternalNode],
  );

  /** Binds `node` to the first slot of `pattern` it fits; null when it fits none. */
  const bindStart = useCallback(
    (pattern: PatternListing, node: Node | undefined) => {
      if (!node) return null;
      const slot = pattern.slots.find((candidate) => fitsSlot(candidate, node, fitMap));
      if (!slot) return null;
      return {
        bindings: { [slot.elementId]: node.id },
        anchor: slot.elementId,
        position: absolutePosition(node.id),
        startNodeId: node.id,
      };
    },
    [absolutePosition, fitMap],
  );

  const insert = useCallback(
    async (
      pattern: PatternListing,
      next: Omit<PatternInsertRequest, "patternId" | "choices">,
      copyName?: string,
      chosen?: string[],
      answers?: Record<string, string>,
    ) => {
      const bindings = Object.entries(next.bindings)
        .filter(([, nodeId]) => nodeId !== NEW_FOR_SLOT)
        .map(([slotId, nodeId]) => ({ slotId, nodeId }));
      const anchor = next.anchor && bindings.some((binding) => binding.slotId === next.anchor) ? next.anchor : undefined;
      return insertPatternIntoView(pattern.id, {
        name: copyName?.trim() || undefined,
        values: pattern.blanks.length > 0 ? answers : undefined,
        bindings,
        anchor,
        position: anchor ? absolutePosition(next.bindings[anchor]) : next.position,
        configuration: pattern.featureModel ? chosen : undefined,
      });
    },
    [absolutePosition, insertPatternIntoView],
  );

  /** Inserts at once when there is nothing to ask, else opens the dialog. */
  const start = useCallback(
    (pattern: PatternListing, next: Omit<PatternInsertRequest, "patternId" | "choices">) => {
      const openSlots = pattern.slots.filter((slot) => !(slot.elementId in next.bindings));
      const somethingToChoose =
        pattern.asksForName ||
        pattern.blanks.length > 0 ||
        !!pattern.featureModel || openSlots.some((slot) => candidatesFor(slot).length > 0);
      if (!somethingToChoose) {
        void insert(pattern, next);
        return;
      }
      setName("");
      setValues({});
      setConfiguration(pattern.featureModel ? defaultConfiguration(pattern.featureModel) : []);
      setRequest({ patternId: pattern.id, choices: [], ...next });
    },
    [candidatesFor, insert],
  );

  // The sidebar's insert button.
  useEffect(
    () =>
      subscribeDiagramEvent("insert-pattern-into-view", (detail) => {
        if (detail.viewId !== viewId || !canInsert) return;
        const pattern = patterns.find((candidate) => candidate.id === detail.patternId);
        if (!pattern) {
          void insertPatternIntoView(detail.patternId);
          return;
        }
        start(pattern, { bindings: {} });
      }),
    [canInsert, insertPatternIntoView, patterns, start, viewId],
  );

  const handlePatternDragOver = useCallback(
    (event: DragEvent) => {
      if (!event.dataTransfer.types.includes(PATTERN_DRAG_MIME)) return false;
      event.preventDefault();
      event.dataTransfer.dropEffect = canInsert ? "copy" : "none";
      return true;
    },
    [canInsert],
  );

  /** A pattern dropped on the canvas: onto an element, that element takes the slot it fits. */
  const handlePatternDrop = useCallback(
    (event: DragEvent) => {
      const raw = event.dataTransfer.getData(PATTERN_DRAG_MIME);
      if (!raw) return false;
      event.preventDefault();
      if (!canInsert) return true;
      let patternId: number | undefined;
      try {
        patternId = (JSON.parse(raw) as { patternId?: number }).patternId;
      } catch {
        return true;
      }
      const pattern = patterns.find((candidate) => candidate.id === patternId);
      if (!pattern) return true;
      const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      const targetId = (event.target as HTMLElement | null)?.closest?.(".react-flow__node")?.getAttribute("data-id");
      const target = targetId ? modelElements().find((node) => node.id === targetId) : undefined;
      const bound = bindStart(pattern, target);
      if (target && !bound) {
        toast({
          title: `"${label(target)}" fits no slot of "${pattern.name}"`,
          description:
            pattern.slots.length > 0
              ? `Its slots need: ${pattern.slots.map((slot) => slot.typeLabel ?? slot.label).join(", ")}. The pattern was inserted next to it.`
              : "The pattern has no slots. It was inserted next to the element.",
        });
      }
      start(pattern, bound ?? { bindings: {}, position });
      return true;
    },
    [bindStart, canInsert, modelElements, patterns, screenToFlowPosition, start, toast],
  );

  /** "Complete with pattern": the patterns that have a slot the selected element fits. */
  const completeWithPattern = useCallback(
    (nodeId: string) => {
      const node = modelElements().find((candidate) => candidate.id === nodeId);
      if (!node) return;
      const fitting = patterns.filter((pattern) => pattern.slots.some((slot) => fitsSlot(slot, node, fitMap)));
      const noneFits = fitting.length === 0;
      setName("");
      setValues({});
      setRequest({ patternId: null, choices: noneFits ? patterns : fitting, noneFits, bindings: {}, startNodeId: node.id });
    },
    [modelElements, fitMap, patterns],
  );

  const pattern = request?.patternId != null ? patterns.find((candidate) => candidate.id === request.patternId) : undefined;

  const choosePattern = useCallback(
    (patternId: number) => {
      const chosen = patterns.find((candidate) => candidate.id === patternId);
      setValues({});
      setConfiguration(chosen?.featureModel ? defaultConfiguration(chosen.featureModel) : []);
      setRequest((current) => {
        if (!current) return current;
        const node = modelElements().find((candidate) => candidate.id === current.startNodeId);
        const bound = chosen ? bindStart(chosen, node) : null;
        return { ...current, patternId, bindings: bound?.bindings ?? {}, anchor: bound?.anchor, position: bound?.position };
      });
    },
    [bindStart, modelElements, patterns],
  );

  const setBinding = useCallback((slotId: string, nodeId: string) => {
    setRequest((current) => (current ? { ...current, bindings: { ...current.bindings, [slotId]: nodeId } } : current));
  }, []);

  const confirm = useCallback(async () => {
    if (!request || !pattern) return;
    const chosen = Object.values(request.bindings).filter((nodeId) => nodeId !== NEW_FOR_SLOT);
    if (new Set(chosen).size !== chosen.length) {
      toast({ variant: "destructive", title: "One element can take one slot only" });
      return;
    }
    if (await insert(pattern, request, name, configuration, values)) setRequest(null);
  }, [configuration, insert, name, pattern, request, toast, values]);

  const problems = useMemo(
    () => (pattern?.featureModel ? configurationProblems(pattern.featureModel, configuration) : []),
    [configuration, pattern],
  );

  const blankProblems = Object.fromEntries(
    (pattern?.blanks ?? []).flatMap((blank) => {
      const problem = blankProblem(blank, values[blank.name] ?? "");
      return problem ? [[blank.name, problem] as const] : [];
    }),
  );

  /** Ticks or unticks an option; what follows from it is decided in shared/variability.ts. */
  const toggleOption = useCallback(
    (optionName: string, on: boolean) => {
      const model = pattern?.featureModel;
      if (model) setConfiguration((current) => toggleFeature(model, current, optionName, on));
    },
    [pattern],
  );

  return {
    canInsert,
    handlePatternDragOver,
    handlePatternDrop,
    completeWithPattern,
    dialog: {
      request,
      pattern,
      name,
      setName,
      values,
      setValue: (blank: string, value: string) => setValues((current) => ({ ...current, [blank]: value })),
      blankProblems,
      choosePattern,
      setBinding,
      candidatesFor,
      elementLabel: label,
      confirm,
      configuration,
      toggleOption,
      problems,
      close: () => setRequest(null),
    },
  };
}
