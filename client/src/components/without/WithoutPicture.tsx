import { useEffect, useMemo, useRef, useState } from "react";
import { ConnectionMode, ReactFlow, ReactFlowProvider, useReactFlow, useViewport, ViewportPortal } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type { MetamodelSetup } from "@shared/metamodel-setup";
import type { Reaction } from "@shared/without";
import { AggregationMarkerDefs } from "@/components/flow/canvas/AggregationMarkerDefs";
import { useCanvasDisplayGraph } from "@/components/flow/canvas/useCanvasDisplayGraph";
import { useInheritedTypeStyles } from "@/components/flow/canvas/useInheritedTypeStyles";
import { edgeTypes } from "@/components/flow/edges/CustomEdges";
import { toCanvasGraph } from "@/components/flow/hooks/diagram-serialization";
import { nodeTypes } from "@/components/flow/nodes/nodeTypes";
import { DiagramModelProvider } from "@/components/flow/state/DiagramModelProvider";
import { DiagramStoreProvider, useDiagramStoreApi } from "@/components/flow/state/DiagramStoreProvider";
import { useFlow } from "@/hooks/use-flow";
import type { Mark, Tone } from "./marks";

/*
 * Experiment: a diagram drawn as in the editor, from which elements can be
 * taken with a click. What was taken falls out of its place; what that did
 * stands on the other elements. Nothing is edited.
 */

export interface WithoutPictureProps {
  projectId: number;
  referencedMetamodels: Array<{ id: number; name: string; metamodelSetup?: MetamodelSetup | null }>;
  viewId: number;
  out: string[];
  marks: Mark[];
  /** How the model reacts to each element, while nothing is taken away. */
  reactions: Map<string, Reaction>;
  onToggle: (elementId: string) => void;
}

const DISPLAY_ONLY = {
  connectingFromNodeId: null,
  draggingNodeId: null,
  alwaysShowAccent: false,
  showNodeDescriptions: true,
  dragPreviewNode: null,
  overview: false,
} as const;

/** Kept free around the diagram, in px. */
const MARGIN = 40;
const TONES: Record<Tone, string> = {
  issue: "bg-destructive text-destructive-foreground",
  good: "bg-emerald-700 text-white",
  moved: "bg-fg text-background",
  cut: "border border-dashed border-fg/60 bg-card text-fg",
};

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Below this the elements stand too close together for whole sentences. */
const ROOM_FOR_WORDS = 0.6;
const MARK_HEIGHT = 22;

/** The marks keep their size on the screen as far as there is room, and stand one under the other where they would overlap. */
function Marks({ marks, boxes }: { marks: Mark[]; boxes: Map<string, Box> }) {
  const { zoom } = useViewport();
  const scale = Math.min(2.6, 1 / zoom);
  const placed = useMemo(() => {
    const done: Array<{ mark: Mark; text: string; x: number; y: number; half: number }> = [];
    for (const mark of marks) {
      const box = boxes.get(mark.elementId);
      if (!box) continue;
      const text = zoom < ROOM_FOR_WORDS ? mark.short : mark.text;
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
  }, [boxes, marks, scale, zoom]);
  return (
    <ViewportPortal>
      {placed.map(({ mark, text, x, y }) => (
        <div
          key={mark.elementId}
          className="pointer-events-none absolute z-10"
          style={{ left: x, top: y, transform: `translateX(-50%) scale(${scale})`, transformOrigin: "50% 0" }}
          data-testid="without-mark"
          data-element={mark.elementId}
        >
          <div className={`whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-semibold leading-4 shadow animate-in fade-in duration-500 ${TONES[mark.tone]}`}>{text}</div>
        </div>
      ))}
    </ViewportPortal>
  );
}

function PictureInner({ viewId, out, marks, reactions, onToggle }: WithoutPictureProps) {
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

  const gone = useMemo(() => new Set(out), [out]);
  const toneOf = useMemo(() => new Map(marks.map((mark) => [mark.elementId, mark.tone])), [marks]);
  const nodes = useMemo(
    () =>
      displayNodes.map((node) => {
        const tone = toneOf.get(node.id);
        const state = gone.has(node.id) ? "without-gone" : gone.size === 0 ? `without-${reactions.get(node.id) ?? "none"}` : tone ? `without-mark-${tone}` : "without-calm";
        return {
          ...node,
          selected: false,
          draggable: false,
          selectable: false,
          connectable: false,
          deletable: false,
          className: `${node.className ?? ""} ${state}`,
          data: { ...node.data, isReadOnly: true, showActionToolbar: false },
        };
      }),
    [displayNodes, gone, reactions, toneOf],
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
        ...(gone.has(edge.source) || gone.has(edge.target) ? { style: { ...edge.style, opacity: 0.12 }, data: { ...edge.data, label: "", multiplicity: "" } } : {}),
      })),
    [displayEdges, gone],
  );

  // Sizes are read off the page, once the elements are drawn: a canvas without
  // change handlers forgets what it measured, so fitView would aim wrong.
  const [boxes, setBoxes] = useState<Map<string, Box>>(new Map());
  const nodeCount = nodes.length;
  useEffect(() => {
    if (nodeCount === 0) return;
    let waiting = 0;
    const aim = () => {
      const area = frame.current?.getBoundingClientRect();
      const found = new Map<string, Box>();
      for (const node of diagramStore.getState().nodes) {
        const drawn = frame.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(node.id)}"]`);
        const position = getInternalNode(node.id)?.internals.positionAbsolute;
        if (drawn && position && drawn.offsetWidth > 0) found.set(node.id, { ...position, width: drawn.offsetWidth, height: drawn.offsetHeight });
      }
      if (!area || area.width === 0 || found.size < nodeCount) {
        waiting = requestAnimationFrame(aim);
        return;
      }
      const all = Array.from(found.values());
      const [left, top] = [Math.min(...all.map((box) => box.x)), Math.min(...all.map((box) => box.y))];
      const width = Math.max(...all.map((box) => box.x + box.width)) - left;
      const height = Math.max(...all.map((box) => box.y + box.height)) - top;
      const zoom = Math.min(1, (area.width - 2 * MARGIN) / width, (area.height - 2 * MARGIN) / height);
      void setViewport({ zoom, x: (area.width - width * zoom) / 2 - left * zoom, y: (area.height - height * zoom) / 2 - top * zoom });
      setBoxes(found);
    };
    waiting = requestAnimationFrame(aim);
    return () => cancelAnimationFrame(waiting);
  }, [diagramStore, getInternalNode, nodeCount, setViewport]);

  return (
    <div ref={frame} className="without-picture h-full w-full" data-testid="without-picture">
      <style>{`
        .without-picture .react-flow__node { cursor: pointer; border-radius: 14px; transition: opacity 400ms ease; }
        .without-picture .react-flow__node > * { transition: transform 600ms cubic-bezier(.5,0,.8,.5), opacity 600ms ease, filter 600ms ease; }
        .without-picture .without-gone { background: transparent !important; box-shadow: none !important; overflow: visible !important; outline: 2px dashed hsl(var(--foreground) / .35); }
        .without-picture .without-gone > * { transform: translateY(34px) rotate(-7deg); opacity: .28; filter: grayscale(1); }
        .without-picture .without-objects, .without-picture .without-mark-issue { outline: 4px solid hsl(var(--destructive)); outline-offset: 5px; }
        .without-picture .without-feels, .without-picture .without-mark-moved { outline: 3px solid hsl(var(--warning)); outline-offset: 5px; }
        .without-picture .without-mark-good { outline: 3px solid #047857; outline-offset: 5px; }
        .without-picture .without-splits, .without-picture .without-mark-cut { outline: 3px dashed hsl(var(--foreground) / .45); outline-offset: 5px; }
        .without-picture .without-silent { opacity: .45; }
        .without-picture .react-flow__handle { opacity: 0 !important; }
        .without-picture .without-mark-cut { opacity: .7; }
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
        onNodeClick={(_, node) => onToggle(node.id)}
      >
        <AggregationMarkerDefs />
        <Marks marks={marks} boxes={boxes} />
      </ReactFlow>
    </div>
  );
}

export function WithoutPicture(props: WithoutPictureProps) {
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
