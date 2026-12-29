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
 * Experiment "The elements talk": a diagram drawn as in the editor, without
 * its values, in which the elements that say something get a speech bubble.
 * A click on an element talks to it. Nothing is edited.
 */

/** "told": somebody told it something. "problem": a rule now reports it. */
export type Tone = "told" | "says" | "problem" | "good";
export interface Bubble {
  elementId: string;
  tone: Tone;
  text: string;
}

export interface TalkPictureProps {
  projectId: number;
  referencedMetamodels: Array<{ id: number; name: string; metamodelSetup?: MetamodelSetup | null }>;
  viewId: number;
  bubbles: Bubble[];
  /** Who speaks at the moment, and whom they heard it from. */
  speaking: string[];
  from: string[];
  /** Who was heard before in this round. */
  spoke: string[];
  /** Who is being talked to. */
  partner: string | null;
  onPick: (elementId: string) => void;
}

/** What rules say about an element is told in the conversation. */
const NO_VERDICTS = { modelRuleTags: undefined, ruleAccentColor: undefined, ruleEmphasis: undefined, ruleStateLabel: undefined };

const DISPLAY_ONLY = {
  connectingFromNodeId: null,
  draggingNodeId: null,
  alwaysShowAccent: false,
  showNodeDescriptions: true,
  dragPreviewNode: null,
  overview: false,
} as const;

/** Kept free around the diagram, in px. */
const MARGIN = 90;
const MOST_ZOOM = 0.9;
const TONES: Record<Tone, string> = {
  told: "bg-fg text-background",
  says: "border border-border bg-popover text-popover-foreground",
  problem: "bg-destructive text-destructive-foreground",
  good: "bg-success text-white",
};

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const BUBBLE_HEIGHT = 30;

/** The bubbles keep their size on the screen as far as there is room, and stand one above the other where they would overlap. */
function Bubbles({ bubbles, boxes }: { bubbles: Bubble[]; boxes: Map<string, Box> }) {
  const { zoom } = useViewport();
  const scale = Math.min(3, 1 / zoom);
  const placed = useMemo(() => {
    const done: Array<{ bubble: Bubble; x: number; y: number; half: number }> = [];
    for (const bubble of bubbles) {
      const box = boxes.get(bubble.elementId);
      if (!box) continue;
      // About 6.6 px a letter: near enough to keep them apart.
      const half = ((bubble.text.length * 6.6 + 20) / 2) * scale;
      const height = BUBBLE_HEIGHT * scale;
      const x = box.x + box.width / 2;
      let y = box.y - 4 * scale;
      for (const other of [...done].sort((a, b) => b.y - a.y)) {
        if (Math.abs(other.x - x) < other.half + half && Math.abs(other.y - y) < height) y = other.y - height;
      }
      done.push({ bubble, x, y, half });
    }
    return done;
  }, [boxes, bubbles, scale]);
  return (
    <ViewportPortal>
      {placed.map(({ bubble, x, y }, index) => (
        <div
          key={bubble.elementId}
          className="pointer-events-none absolute"
          style={{ left: x, top: y, zIndex: 10 + index, transform: `translate(-50%, -100%) scale(${scale})`, transformOrigin: "50% 100%" }}
          data-testid="talk-bubble"
          data-element={bubble.elementId}
        >
          <div className={`relative mb-1.5 whitespace-nowrap rounded-xl px-2.5 py-1 text-xs font-medium leading-4 shadow-md animate-in fade-in zoom-in-75 duration-300 ${TONES[bubble.tone]}`}>
            {bubble.text}
            <span className={`absolute -bottom-1 left-1/2 h-2 w-2 -translate-x-1/2 rotate-45 ${TONES[bubble.tone]} ${bubble.tone === "says" ? "border-l-0 border-t-0" : ""}`} aria-hidden />
          </div>
        </div>
      ))}
    </ViewportPortal>
  );
}

function PictureInner({ viewId, bubbles, speaking, from, spoke, partner, onPick }: TalkPictureProps) {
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

  const stateOf = useMemo(() => {
    const states = new Map<string, string>();
    spoke.forEach((id) => states.set(id, "talk-spoke"));
    from.forEach((id) => states.set(id, "talk-from"));
    speaking.forEach((id) => states.set(id, "talk-speaks"));
    return states;
  }, [from, speaking, spoke]);
  const nodes = useMemo(
    () =>
      displayNodes.map((node) => ({
        ...node,
        selected: false,
        draggable: false,
        selectable: false,
        connectable: false,
        deletable: false,
        className: `${node.className ?? ""} ${stateOf.get(node.id) ?? (stateOf.size > 0 ? "talk-quiet" : "")} ${node.id === partner ? "talk-partner" : ""}`,
        data: { ...node.data, ...NO_VERDICTS, attributes: [], isReadOnly: true, showActionToolbar: false },
      })),
    [displayNodes, partner, stateOf],
  );
  const edges = useMemo(
    () =>
      displayEdges.map((edge) => {
        const carries = (speaking.includes(edge.source) && from.includes(edge.target)) || (speaking.includes(edge.target) && from.includes(edge.source));
        return {
          ...edge,
          selected: false,
          selectable: false,
          deletable: false,
          reconnectable: false,
          focusable: false,
          className: `${edge.className ?? ""} ${carries ? "talk-carries" : ""}`,
          data: { ...edge.data, attributes: [] },
        };
      }),
    [displayEdges, from, speaking],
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
      setBoxes(found);
    };
    waiting = requestAnimationFrame(aim);
    return () => cancelAnimationFrame(waiting);
  }, [diagramStore, getInternalNode, nodeCount]);

  useEffect(() => {
    const area = frame.current?.getBoundingClientRect();
    if (!area || boxes.size === 0) return;
    const all = Array.from(boxes.values());
    const [left, top] = [Math.min(...all.map((box) => box.x)), Math.min(...all.map((box) => box.y))];
    const width = Math.max(...all.map((box) => box.x + box.width)) - left;
    const height = Math.max(...all.map((box) => box.y + box.height)) - top;
    const zoom = Math.min(MOST_ZOOM, (area.width - 2 * MARGIN) / width, (area.height - 2 * MARGIN) / height);
    void setViewport({ zoom, x: (area.width - width * zoom) / 2 - left * zoom, y: (area.height - height * zoom) / 2 - top * zoom });
  }, [boxes, setViewport]);

  return (
    <div ref={frame} className="talk-picture h-full w-full" data-testid="talk-picture">
      <style>{`
        .talk-picture .react-flow__node { cursor: pointer; border-radius: 14px; transition: opacity 400ms ease, outline-color 300ms ease; }
        .talk-picture .talk-quiet { opacity: .4; }
        .talk-picture .talk-spoke { outline: 2px solid hsl(var(--primary) / .45); outline-offset: 5px; }
        .talk-picture .talk-from { outline: 3px dashed hsl(var(--primary)); outline-offset: 5px; }
        .talk-picture .talk-speaks { outline: 5px solid hsl(var(--primary)); outline-offset: 5px; }
        .talk-picture .talk-partner:not(.talk-speaks) { outline: 4px solid hsl(var(--foreground)); outline-offset: 5px; opacity: 1; }
        .talk-picture .talk-carries .react-flow__edge-path { stroke: hsl(var(--primary)) !important; stroke-width: 5px !important; stroke-dasharray: 10 8; animation: talk-flow 700ms linear infinite; }
        @keyframes talk-flow { to { stroke-dashoffset: -36; } }
        .talk-picture .react-flow__handle { opacity: 0 !important; }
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
        onNodeClick={(_, node) => onPick(node.id)}
      >
        <AggregationMarkerDefs />
        <Bubbles bubbles={bubbles} boxes={boxes} />
      </ReactFlow>
    </div>
  );
}

export function TalkPicture(props: TalkPictureProps) {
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
