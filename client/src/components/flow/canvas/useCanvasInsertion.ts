import { emitTutorialSignal } from "@/lib/tutorial-signals";
import { useReactFlow } from "@xyflow/react";
import { useDiagramModel } from "../state/DiagramModelProvider";
import { useDiagramStore, useDiagramStoreApi } from "../state/DiagramStoreProvider";
import { useCallback } from "react";
import { api, buildUrl } from "@shared/routes";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { toCanvasGraph } from "../hooks/diagram-serialization";
import type { DiagramNode } from "../types";
import { originOf } from "@shared/pattern-updates";
import { shownElements } from "@shared/interfaces";
import { useOfferRelationships } from "./HiddenRelationships";
import { boundsOf, findFreeSpot, movedToFreeSpot, occupiedBy } from "../utils/free-spot";
import { NODE_HEIGHT, NODE_WIDTH } from "../utils/node-size";

/** Clear space wanted between what was inserted and the edge of the canvas, in screen pixels. */
const VIEW_MARGIN = 48;


export interface PatternInsertOptions {
  /** Where the copy's centre goes, or the anchor slot's element; else a free place nearest the middle of the screen. */
  position?: { x: number; y: number };
  /** Fills `{name}` in the copy. */
  name?: string;
  /** Fills the pattern's other blanks, by name. */
  values?: Record<string, string>;
  /** Slots taken by elements of this diagram. */
  bindings?: { slotId: string; nodeId: string }[];
  /** A bound slot; the copy is laid out around its element (then `position` is that element's position). */
  anchor?: string;
  /** The options chosen, for a pattern that has some. */
  configuration?: string[];
}

export function useCanvasInsertion() {
  const setNodes = useDiagramStore((state) => state.setNodes);
  const diagramStore = useDiagramStoreApi();
  const setEdges = useDiagramStore((state) => state.setEdges);
  const offerRelationships = useOfferRelationships();
  const takeSnapshot = useDiagramStore((state) => state.takeSnapshot);
  const setSelectedEdgeId = useDiagramStore((state) => state.setSelectedEdgeId);
  const setSelectedNodeId = useDiagramStore((state) => state.setSelectedNodeId);
  const { viewId, folding } = useDiagramModel();
  const { screenToFlowPosition, getZoom, setCenter, fitBounds } = useReactFlow();
  const { toast } = useToast();

  /** Moves the canvas to these elements when they are not on screen as a whole. */
  const bringIntoView = useCallback(
    (nodes: DiagramNode[]) => {
      const canvas = document.querySelector(".react-flow")?.getBoundingClientRect();
      const placed = occupiedBy(nodes);
      if (!canvas || placed.length === 0) return;
      const block = boundsOf(placed);
      const from = screenToFlowPosition({ x: canvas.left + VIEW_MARGIN, y: canvas.top + VIEW_MARGIN });
      const to = screenToFlowPosition({ x: canvas.right - VIEW_MARGIN, y: canvas.bottom - VIEW_MARGIN });
      if (block.x >= from.x && block.y >= from.y && block.x + block.width <= to.x && block.y + block.height <= to.y) return;
      if (block.width > to.x - from.x || block.height > to.y - from.y) void fitBounds(block, { duration: 300, padding: 0.1 });
      else void setCenter(block.x + block.width / 2, block.y + block.height / 2, { zoom: getZoom(), duration: 300 });
    },
    [fitBounds, getZoom, screenToFlowPosition, setCenter],
  );
  const insertNodeIntoView = useCallback(
    async (nodeId: string, position?: { x: number; y: number }) => {
      try {
        const targetPosition =
          position ??
          findFreeSpot(
            screenToFlowPosition({
              x: window.innerWidth / 2,
              y: window.innerHeight / 2,
            }),
            { width: NODE_WIDTH, height: NODE_HEIGHT },
            occupiedBy(shownElements(diagramStore.getState().nodes, folding)),
          );
        const url = buildUrl(api.flow.insertNode.path, { viewId, nodeId });
        const insertRes = await apiRequest(api.flow.insertNode.method, url, {
          position: targetPosition,
        });
        // The placement is already stored. When nothing else changed the
        // diagram before it, its new revision is the one the next save is
        // based on; otherwise the old one stays, and that save reports the
        // change made elsewhere as it should.
        const inserted = api.flow.insertNode.responses[200].safeParse(await insertRes.json());
        // Placing an element is a step of the modeling timeline.
        void queryClient.invalidateQueries({ queryKey: [api.timeline.get.path] });
        if (inserted.success && inserted.data.revision !== undefined) {
          const store = diagramStore.getState();
          if (store.revision === (inserted.data.revisionBefore ?? null)) store.setRevision(inserted.data.revision);
        }
        const nodeUrl = buildUrl(api.nodes.get.path, { nodeId });
        const nodeRes = await apiRequest("GET", nodeUrl);
        const insertedNode = api.nodes.get.responses[200].parse(
          await nodeRes.json(),
        );
        if (!insertedNode) throw new Error("Inserted element not found");

        // The placed element is selected alone. Only elements whose selection changes are
        // copied, so the other cards keep their displayed object and do not re-render.
        const selectOnly = (node: DiagramNode, id: string) =>
          !!node.selected === (node.id === id) ? node : { ...node, selected: node.id === id };
        setNodes((current) => {
          if (current.some((node) => node.id === insertedNode.id)) {
            return current.map((node) => selectOnly(node, insertedNode.id));
          }

          return [
            ...current.map((node) => selectOnly(node, insertedNode.id)),
            {
              id: insertedNode.id,
              type: insertedNode.type,
              position: targetPosition,
              selected: true,
              data: insertedNode.data as Record<string, unknown>,
            },
          ];
        });
        // Its interfaces came with it, folded.
        const along = toCanvasGraph({
          nodes: inserted.success ? (inserted.data.interfaces ?? []) : [],
          edges: inserted.success ? (inserted.data.relationships ?? []) : [],
        } as never);
        if (along.nodes.length > 0) {
          const have = new Set(diagramStore.getState().nodes.map((node) => node.id));
          setNodes((current) => [...current, ...along.nodes.filter((node) => !have.has(node.id))]);
          setEdges((current) => [...current, ...along.edges.filter((edge) => !current.some((other) => other.id === edge.id))]);
        }
        setSelectedEdgeId(null);
        setSelectedNodeId(insertedNode.id);
        // Its relationships in other diagrams to elements shown here are offered (#130).
        const label = (insertedNode.data as { label?: unknown } | null)?.label;
        void offerRelationships([insertedNode.id, ...along.nodes.map((node) => node.id)], typeof label === "string" && label ? label : "The element");
      } catch (error) {
        console.error("Failed to insert node into view:", error);
        toast({
          variant: "destructive",
          title: "Error",
          description: "Failed to insert the element. Please try again.",
        });
      }
    },
    [diagramStore, folding, offerRelationships, screenToFlowPosition, setEdges, viewId, setNodes, setSelectedEdgeId, setSelectedNodeId, toast],
  );

  /**
   * Adds a fresh copy of a pattern to the open diagram as one undo step. The
   * server builds the copy but does not save it, so unsaved edits stay.
   * Bound slots are taken by elements already in the diagram: the copy's
   * relationships end at them, and their empty values are filled.
   */
  const insertPatternIntoView = useCallback(
    async (patternId: number, options: PatternInsertOptions = {}) => {
      try {
        const position =
          options.position ??
          screenToFlowPosition({
            x: window.innerWidth / 2,
            y: window.innerHeight / 2,
          });
        const current = diagramStore.getState().nodes;
        const bindings = (options.bindings ?? []).flatMap(({ slotId, nodeId }) => {
          const node = current.find((candidate) => candidate.id === nodeId);
          return node ? [{ slotId, nodeId, type: node.type || "part", data: node.data }] : [];
        });
        const url = buildUrl(api.flow.instantiatePattern.path, { viewId, patternId });
        const res = await apiRequest(api.flow.instantiatePattern.method, url, {
          position,
          name: options.name,
          values: options.values,
          bindings: bindings.length > 0 ? bindings : undefined,
          anchor: options.anchor,
          configuration: options.configuration,
        });
        const response = api.flow.instantiatePattern.responses[200].parse(await res.json());
        const graph = toCanvasGraph(response);
        // Shared elements (catalog content) exist once per model: link to the one
        // already in this diagram instead of adding another.
        const sharedKey = (data: unknown) => {
          const origin = originOf(data);
          return origin?.shared ? `${origin.patternId}:${origin.elementId}` : null;
        };
        const present = new Map(
          current.flatMap((node) => {
            const key = sharedKey(node.data);
            return key ? [[key, node.id] as const] : [];
          }),
        );
        const currentIds = new Set(current.map((node) => node.id));
        const redirect = new Map<string, string>();
        for (const node of graph.nodes) {
          const key = sharedKey(node.data);
          const existing = key ? present.get(key) : undefined;
          if (existing && existing !== node.id) redirect.set(node.id, existing);
        }
        const added = graph.nodes.filter((node) => !redirect.has(node.id) && !currentIds.has(node.id));
        const copy = {
          // Dropped, or around an element: where that is. Placed by click: beside what is there, as it is
          // now, so that a second copy does not land on the first (#516).
          nodes: options.position ? added : movedToFreeSpot(added, occupiedBy(shownElements(diagramStore.getState().nodes, folding))),
          edges: graph.edges.map((edge) => ({
            ...edge,
            source: redirect.get(edge.source) ?? edge.source,
            target: redirect.get(edge.target) ?? edge.target,
          })),
        };
        const filled = new Map(response.filled.map((entry) => [entry.id, entry.data as Record<string, unknown>]));
        const boundIds = new Set(response.bound.map((entry) => entry.nodeId));
        takeSnapshot();
        setNodes((existing) => [
          ...existing.map((node) => ({
            ...node,
            // The bound elements stay selected with the copy, so the result reads as one piece.
            selected: boundIds.has(node.id),
            ...(filled.has(node.id) ? { data: { ...node.data, ...filled.get(node.id) } } : {}),
          })),
          ...copy.nodes.map((node) => ({ ...node, selected: true })),
        ]);
        setEdges((existing) => [...existing, ...copy.edges]);
        setSelectedEdgeId(null);
        setSelectedNodeId(copy.nodes.length === 1 && boundIds.size === 0 ? copy.nodes[0].id : null);
        if (!options.position) bringIntoView(copy.nodes);
        emitTutorialSignal("pattern-inserted");
        return true;
      } catch (error) {
        console.error("Failed to insert pattern into view:", error);
        toast({
          variant: "destructive",
          title: "Could not insert pattern",
          description: error instanceof Error ? error.message : "Please try again.",
        });
        return false;
      }
    },
    [bringIntoView, diagramStore, folding, screenToFlowPosition, setEdges, setNodes, setSelectedEdgeId, setSelectedNodeId, takeSnapshot, toast, viewId],
  );

  return {
    insertNodeIntoView,
    insertPatternIntoView,
  };
}
