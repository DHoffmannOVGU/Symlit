import { normalizeRelationship } from "@shared/relationships";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useDiagramModel } from "../state/DiagramModelProvider";
import { useDiagramStore, useDiagramStoreApi } from "../state/DiagramStoreProvider";
import { emitTutorialSignal } from "@/lib/tutorial-signals";
import { useCallback, useMemo, useState } from "react";
import type { DiagramNode as Node } from "../types";
import { asFirstCopy, originOf, type FirstCopyOrigins } from "@shared/pattern-updates";
import { labelsWithPlaceholder, ownLabel, textWithPlaceholder, wordsInEveryLabel } from "@shared/copy-names";
import { api, buildUrl } from "@shared/routes";
import { useToast } from "@/hooks/use-toast";
import { apiCall } from "@/lib/api-client";
import { apiRequest } from "@/lib/queryClient";

export interface UsePatternCreationParams {
  selectedNodes: Node[];
}

const labelOf = (node: Node) => (typeof node.data?.label === "string" ? node.data.label : "");

export function usePatternCreation({
  selectedNodes,
}: UsePatternCreationParams) {
  const nodes = useDiagramStore((state) => state.nodes);
  const edges = useDiagramStore((state) => state.edges);
  const { projectId, projectType, isPatternView } = useDiagramModel();
  const diagramStore = useDiagramStoreApi();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [patternDialogOpen, setPatternDialogOpen] = useState(false);
  const [patternName, setPatternName] = useState("");
  const [patternDescription, setPatternDescription] = useState("");
  /** The diagram and its selection when the dialog opened. */
  const [opened, setOpened] = useState<{ nodes: Node[]; edges: typeof edges; selected: Node[] } | null>(null);
  const [takes, setTakes] = useState<"selection" | "diagram">("selection");
  /** What will be saved: the elements and the relationships between them. */
  const patternSnapshot = useMemo(() => {
    if (!opened) return null;
    const taken = takes === "diagram" ? opened.nodes : opened.selected;
    const ids = new Set(taken.map((node) => node.id));
    return { nodes: taken, edges: opened.edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target)) };
  }, [opened, takes]);
  /** The saved elements become the pattern's first copy, unless the modeller says no (F1, #536). */
  const [asCopy, setAsCopy] = useState(true);
  /** What the drawn elements stand for, e.g. "North": each copy has its own name on its parts (F4, #517). */
  const [copyName, setCopyName] = useState("");
  const naming = useMemo(() => {
    const labels = patternSnapshot?.nodes.map(labelOf) ?? [];
    const inPattern = labelsWithPlaceholder(labels, copyName);
    return {
      // A pattern saved from a pattern's own diagram has no copy to name.
      offered: projectType === "instance" && !isPatternView,
      name: copyName,
      setName: setCopyName,
      suggested: wordsInEveryLabel(labels),
      inPattern,
      own: labels.map((label, index) => ownLabel(label, inPattern[index], copyName)),
    };
  }, [copyName, isPatternView, patternSnapshot, projectType]);

  const { data: patterns } = useQuery({
    queryKey: [api.patterns.list.path, projectId],
    queryFn: async () => (await apiCall(api.patterns.list, { params: { projectId }, allowNotFound: true })) ?? [],
    staleTime: 30_000,
  });
  /** Whether an element or relationship is a copy of a pattern that still exists. */
  const follows = useCallback(
    (data: unknown) => {
      const origin = originOf(data);
      return !!origin && (!patterns || patterns.some((pattern) => pattern.id === origin.patternId));
    },
    [patterns],
  );
  const firstCopy = useMemo(() => {
    const total = patternSnapshot?.nodes.length ?? 0;
    const following = patternSnapshot?.nodes.filter((node) => follows(node.data)).length ?? 0;
    return {
      // Copies are updated in a model's diagrams, not in patterns.
      offered: projectType === "instance" && !isPatternView && following < total,
      following,
      checked: asCopy,
      setChecked: setAsCopy,
    };
  }, [asCopy, follows, isPatternView, patternSnapshot, projectType]);

  const openPatternDialog = useCallback(() => {
    setOpened({ nodes, edges, selected: selectedNodes });
    setTakes(selectedNodes.length > 0 ? "selection" : "diagram");
    setPatternName("");
    setPatternDescription("");
    setAsCopy(true);
    setCopyName("");
    setPatternDialogOpen(true);
  }, [edges, nodes, selectedNodes]);

  const handleCreatePattern = useCallback(async () => {
    if (!patternName.trim()) return;
    if (!patternSnapshot || patternSnapshot.nodes.length === 0) return;
    const selectedIds = new Set(patternSnapshot.nodes.map((node) => node.id));
    const isNested = (node: Node) => Boolean(node.parentId && selectedIds.has(node.parentId));
    // Nested elements are positioned relative to their parent; only the
    // others are moved so the pattern is centred on its origin.
    const positions = patternSnapshot.nodes.filter((node) => !isNested(node)).map((node) => node.position);
    const minX = Math.min(...positions.map((p) => p.x));
    const maxX = Math.max(...positions.map((p) => p.x));
    const minY = Math.min(...positions.map((p) => p.y));
    const maxY = Math.max(...positions.map((p) => p.y));
    const center = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };

    const name = naming.offered ? copyName.trim() : "";
    const patternNodesPayload = patternSnapshot.nodes.map((node, index) => ({
      nodeId: node.id,
      // Nesting is kept when the parent is part of the pattern too.
      parentId: isNested(node) ? node.parentId : null,
      type: node.type || "part",
      position: isNested(node)
        ? node.position
        : { x: node.position.x - center.x, y: node.position.y - center.y },
      data: name
        ? {
            ...node.data,
            label: naming.inPattern[index],
            ...(typeof node.data.description === "string" ? { description: textWithPlaceholder(node.data.description, name) } : {}),
          }
        : node.data,
    }));

    const patternEdgesPayload = patternSnapshot.edges.map((edge) => {
      const { id: _id, ...relationship } = normalizeRelationship({
        id: edge.id,
        edgeType: edge.type || edge.data?.edgeType,
        sourceHandle: edge.sourceHandle,
        targetHandle: edge.targetHandle,
        data: edge.data,
      });
      return { ...relationship, id: edge.id, source: edge.source, target: edge.target };
    });

    const url = buildUrl(api.patterns.create.path, { projectId });
    const res = await apiRequest(api.patterns.create.method, url, {
      name: patternName.trim(),
      description: patternDescription.trim() || undefined,
      copyName: name || undefined,
      nodes: patternNodesPayload,
      edges: patternEdgesPayload,
    });
    const { origins } = api.patterns.create.responses[201].parse(await res.json());
    if (firstCopy.offered && firstCopy.checked) {
      // A change of the diagram like any other: one undo step, stored when the diagram is saved.
      const { nodes, edges: currentEdges, takeSnapshot, setNodes, setEdges } = diagramStore.getState();
      const linked = asFirstCopy({ nodes, edges: currentEdges }, origins as FirstCopyOrigins, follows);
      const renamed = new Map(
        name ? patternSnapshot.nodes.flatMap((node, index) => (follows(node.data) ? [] : [[node.id, naming.own[index]] as const])) : [],
      );
      takeSnapshot();
      setNodes(
        linked.nodes.map((node) =>
          renamed.has(node.id) ? { ...node, data: { ...node.data, label: renamed.get(node.id) } } : node,
        ),
      );
      setEdges(linked.edges);
    }
    await queryClient.invalidateQueries({
      queryKey: [api.patterns.list.path, projectId],
    });
    setPatternDialogOpen(false);
    setOpened(null);
    emitTutorialSignal("pattern-saved");
    toast({
      title: `Saved as the pattern "${patternName.trim()}"`,
      // Only a model's diagram takes copies.
      description: `It is on the Diagrams tab, under Patterns.${projectType === "instance" && !isPatternView ? " The arrow beside it inserts a copy." : ""}`,
    });
  }, [
    copyName,
    diagramStore,
    firstCopy,
    follows,
    isPatternView,
    naming,
    patternDescription,
    patternName,
    patternSnapshot,
    projectId,
    projectType,
    queryClient,
    toast,
  ]);

  return {
    openPatternDialog,
    patternDialogOpen,
    setPatternDialogOpen,
    patternName,
    setPatternName,
    patternDescription,
    setPatternDescription,
    patternSnapshot,
    extent: {
      selected: opened?.selected.length ?? 0,
      all: opened?.nodes.length ?? 0,
      takes,
      setTakes,
    },
    firstCopy,
    naming,
    handleCreatePattern,
  };
}
