import { useEffect, useMemo, useRef, useState } from "react";
import { ConnectionMode, ReactFlow, ReactFlowProvider, useReactFlow, useViewport, ViewportPortal } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type { MetamodelSetup } from "@shared/metamodel-setup";
import { AggregationMarkerDefs } from "@/components/flow/canvas/AggregationMarkerDefs";
import { useCanvasDisplayGraph } from "@/components/flow/canvas/useCanvasDisplayGraph";
import { useInheritedTypeStyles } from "@/components/flow/canvas/useInheritedTypeStyles";
import { edgeTypes } from "@/components/flow/edges/CustomEdges";
import { toCanvasGraph } from "@/components/flow/hooks/diagram-serialization";
import { nodeTypes } from "@/components/flow/nodes/nodeTypes";
import { DiagramModelProvider } from "@/components/flow/state/DiagramModelProvider";
import { DiagramStoreProvider, useDiagramStoreApi } from "@/components/flow/state/DiagramStoreProvider";
import { useFlow } from "@/hooks/use-flow";

/*
 * Experiment: a diagram drawn as in the editor, but without any of its values,
 * so that it gives none away. The element asked about is marked, and later
 * the numbers that would have to be different. Nothing is edited.
 */

/** "asked": the number asked for. "needs": what would have to be different. */
export type Tone = "asked" | "needs";
export interface Mark {
  elementId: string;
  tone: Tone;
  /** Without a text the element is only outlined. */
  text?: string;
}

export interface GuessPictureProps {
  projectId: number;
  referencedMetamodels: Array<{ id: number; name: string; metamodelSetup?: MetamodelSetup | null }>;
  viewId: number;
  marks: Mark[];
  /** The elements to look at from near, instead of at the whole diagram. */
  closeTo: string[] | null;
}

const DISPLAY_ONLY = {
  connectingFromNodeId: null,
  draggingNodeId: null,
  alwaysShowAccent: false,
  showNodeDescriptions: true,
  dragPreviewNode: null,
  overview: false,
} as const;

/** What rules say about an element would give its numbers away before the guess. */
const NO_VERDICTS = { modelRuleTags: undefined, ruleAccentColor: undefined, ruleEmphasis: undefined, ruleStateLabel: undefined };

/** Kept free around the diagram, in px. */
const MARGIN = 60;
const MOST_ZOOM = 0.8;
const TONES: Record<Tone, string> = {
  asked: "bg-fg text-background",
  needs: "bg-primary text-primary-foreground",
};

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const MARK_HEIGHT = 22;

/** The marks keep their size on the screen as far as there is room, and stand one under the other where they would overlap. */
function Marks({ marks, boxes }: { marks: Mark[]; boxes: Map<string, Box> }) {
  const { zoom } = useViewport();
  const scale = Math.min(2.6, 1 / zoom);
  const placed = useMemo(() => {
    const done: Array<{ mark: Mark; text: string; x: number; y: number; half: number }> = [];
    for (const mark of marks) {
      const box = boxes.get(mark.elementId);
      const { text } = mark;
      if (!box || !text) continue;
      // About 6.4 px a letter: near enough to keep them apart.
      const half = ((text.length * 6.4 + 14) / 2) * scale;
      const height = MARK_HEIGHT * scale;
      const x = box.x + box.width / 2;
      let y = box.y + box.height - height * 0.3;
      for (const other of [...done].sort((a, b) => a.y - b.y)) {
        if (Math.abs(other.x - x) < other.half + half && Math.abs(other.y - y) < height) y = other.y + height;
      }
      done.push({ mark, text, x, y, half });
    }
    return done;
  }, [boxes, marks, scale]);
  return (
    <ViewportPortal>
      {placed.map(({ mark, text, x, y }) => (
        <div
          key={mark.elementId}
          className="pointer-events-none absolute z-10"
          style={{ left: x, top: y, transform: `translateX(-50%) scale(${scale})`, transformOrigin: "50% 0" }}
          data-testid="guess-mark"
          data-element={mark.elementId}
        >
          <div className={`whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-semibold leading-4 shadow animate-in fade-in duration-500 ${TONES[mark.tone]}`}>{text}</div>
        </div>
      ))}
    </ViewportPortal>
  );
}

function PictureInner({ viewId, marks, closeTo }: GuessPictureProps) {
  const diagramStore = useDiagramStoreApi();
  const { getInternalNode, setViewport } = useReactFlow();
  const frame = useRef<HTMLDivElement>(null);
  const { data } = useFlow(viewId);

  useEffect(() => {
    const state = diagramStore.getState();
    const graph = data ? toCanvasGraph({ nodes: data.nodes, edges: data.edges }) : { nodes: [], edges: [] };
    state.setNodes(graph.nodes);
    state.setEdges(graph.edges);
  }, [data, diagramStore]);
  useInheritedTypeStyles();
  const { displayNodes, displayEdges } = useCanvasDisplayGraph(DISPLAY_ONLY);

  const toneOf = useMemo(() => new Map(marks.map((mark) => [mark.elementId, mark.tone])), [marks]);
  const nodes = useMemo(
    () =>
      displayNodes.map((node) => {
        const tone = toneOf.get(node.id);
        const state = tone ? `guess-${tone}` : toneOf.size > 0 ? "guess-other" : "";
        return {
          ...node,
          selected: false,
          draggable: false,
          selectable: false,
          connectable: false,
          deletable: false,
          className: `${node.className ?? ""} ${state}`,
          data: { ...node.data, ...(closeTo ? {} : NO_VERDICTS), attributes: [], isReadOnly: true, showActionToolbar: false },
        };
      }),
    [closeTo, displayNodes, toneOf],
  );
  const edges = useMemo(
    () =>
      displayEdges.map((edge) => ({
        ...edge,
        selected: false,
        selectable: false,
        deletable: false,
        reconnectable: false,
        focusable: false,
        data: { ...edge.data, attributes: [] },
      })),
    [displayEdges],
  );

  // Sizes are read off the page, once the elements are drawn: a canvas without
  // change handlers forgets what it measured, so fitView would aim wrong. Read
  // again when the elements change: a tag from a rule comes a little later.
  const [boxes, setBoxes] = useState<Map<string, Box>>(new Map());
  useEffect(() => {
    if (nodes.length === 0) return;
    let waiting = 0;
    const aim = () => {
      const area = frame.current?.getBoundingClientRect();
      const found = new Map<string, Box>();
      for (const node of diagramStore.getState().nodes) {
        const drawn = frame.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(node.id)}"]`);
        const position = getInternalNode(node.id)?.internals.positionAbsolute;
        if (drawn && position && drawn.offsetWidth > 0) found.set(node.id, { ...position, width: drawn.offsetWidth, height: drawn.offsetHeight });
      }
      if (!area || area.width === 0 || found.size < nodes.length) {
        waiting = requestAnimationFrame(aim);
        return;
      }
      setBoxes(found);
    };
    waiting = requestAnimationFrame(aim);
    return () => cancelAnimationFrame(waiting);
  }, [diagramStore, getInternalNode, nodes]);

  // Where it looks follows what was answered, not what is pointed at.
  const aimedAt = useRef<string>("");
  useEffect(() => {
    const area = frame.current?.getBoundingClientRect();
    const near = Array.from(new Set(closeTo ?? [])).flatMap((id) => boxes.get(id) ?? []);
    // One element on its own says nothing: then the whole diagram stays.
    const seen = near.length > 1 ? near : Array.from(boxes.values());
    const aim = near.length > 1 ? "close" : "whole";
    if (!area || boxes.size === 0 || aimedAt.current === aim) return;
    const [left, top] = [Math.min(...seen.map((box) => box.x)), Math.min(...seen.map((box) => box.y))];
    const width = Math.max(...seen.map((box) => box.x + box.width)) - left;
    const height = Math.max(...seen.map((box) => box.y + box.height)) - top;
    const zoom = Math.min(MOST_ZOOM, (area.width - 2 * MARGIN) / width, (area.height - 2 * MARGIN) / height);
    void setViewport({ zoom, x: (area.width - width * zoom) / 2 - left * zoom, y: (area.height - height * zoom) / 2 - top * zoom }, { duration: aimedAt.current ? 900 : 0 });
    aimedAt.current = aim;
  }, [boxes, closeTo, setViewport]);

  return (
    <div ref={frame} className="guess-picture h-full w-full" data-testid="guess-picture">
      <style>{`
        .guess-picture .react-flow__node { border-radius: 14px; transition: opacity 400ms ease; }
        .guess-picture .guess-asked { outline: 4px solid hsl(var(--foreground)); outline-offset: 5px; }
        .guess-picture .guess-needs { outline: 4px solid hsl(var(--primary)); outline-offset: 5px; }
        .guess-picture .guess-other { opacity: .55; }
        .guess-picture .react-flow__handle { opacity: 0 !important; }
      `}</style>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        connectionMode={ConnectionMode.Loose}
        nodesDraggable={false}
        nodesConnectable={false}
        nodesFocusable={false}
        edgesFocusable={false}
        edgesReconnectable={false}
        elementsSelectable={false}
        zoomOnDoubleClick={false}
        deleteKeyCode={null}
        selectionKeyCode={null}
        multiSelectionKeyCode={null}
        minZoom={0.05}
      >
        <AggregationMarkerDefs />
        <Marks marks={marks} boxes={boxes} />
      </ReactFlow>
    </div>
  );
}

export function GuessPicture(props: GuessPictureProps) {
  const { projectId, referencedMetamodels, viewId } = props;
  return (
    <ReactFlowProvider key={viewId}>
      <DiagramStoreProvider>
        <DiagramModelProvider
          viewId={viewId}
          projectId={projectId}
          projectType="instance"
          metamodelSetup={null}
          referencedMetamodelIds={referencedMetamodels.map((metamodel) => metamodel.id)}
          referencedMetamodels={referencedMetamodels}
        >
          <PictureInner {...props} />
        </DiagramModelProvider>
      </DiagramStoreProvider>
    </ReactFlowProvider>
  );
}
