import { useEffect, useMemo, useRef, useState } from "react";
import { ConnectionMode, ReactFlow, ReactFlowProvider, useReactFlow } from "@xyflow/react";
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
 * Experiment: the picture of the lead story. A diagram drawn as in the
 * editor, aimed at the elements the story is about, with what changed
 * written on them and the rest faded. It cannot be edited or moved.
 */

export interface NewsPictureProps {
  projectId: number;
  referencedMetamodels: Array<{ id: number; name: string; metamodelSetup?: MetamodelSetup | null }>;
  viewId: number;
  /** The element the story is about. */
  main: string;
  marks: Array<{ elementId: string; text: string }>;
}

const DISPLAY_ONLY = {
  connectingFromNodeId: null,
  draggingNodeId: null,
  alwaysShowAccent: false,
  showNodeDescriptions: true,
  dragPreviewNode: null,
  overview: false,
} as const;

/** Kept free around what the picture is aimed at, in px. */
const MARGIN = 44;
/** Below this an element's name can no longer be read: elements far away leave the picture instead. */
const READABLE_ZOOM = 0.5;

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const around = (boxes: Box[]): Box => {
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  return { x, y, width: Math.max(...boxes.map((box) => box.x + box.width)) - x, height: Math.max(...boxes.map((box) => box.y + box.height)) - y };
};

interface PlacedMark {
  elementId: string;
  /** Said by the mark where the picture is too small to read it on the element. */
  name: string | null;
  text: string;
  /** Its middle and its top, in px of the picture. */
  x: number;
  y: number;
}

/** Below their elements, inside the picture, and one under the other where they would overlap. */
function placeMarks(marks: NewsPictureProps["marks"], main: string, names: Map<string, string>, boxes: Map<string, Box>, viewport: { x: number; y: number; zoom: number }, width: number): PlacedMark[] {
  const small = viewport.zoom < READABLE_ZOOM;
  const height = small ? 40 : 24;
  const placed: Array<PlacedMark & { half: number }> = [];
  for (const mark of marks) {
    const box = boxes.get(mark.elementId);
    if (!box) continue;
    const name = small ? (names.get(mark.elementId) ?? null) : null;
    // About 6.5 px a letter: near enough to keep them apart.
    const half = (Math.max(mark.text.length, name?.length ?? 0) * 6.5 + 12) / 2;
    const middle = (box.x + box.width / 2) * viewport.zoom + viewport.x;
    const isMain = mark.elementId === main;
    if (middle < 0 || middle > width) continue;
    const x = Math.min(width - half - 4, Math.max(half + 4, middle));
    let y = (box.y + box.height) * viewport.zoom + viewport.y + (isMain ? 10 : 4);
    for (const other of [...placed].sort((a, b) => a.y - b.y)) {
      if (Math.abs(other.x - x) < other.half + half && Math.abs(other.y - y) < height) y = other.y + height + 2;
    }
    placed.push({ elementId: mark.elementId, name, text: mark.text, x, y, half });
  }
  return placed;
}

function PictureInner({ viewId, main, marks }: NewsPictureProps) {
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

  const lit = useMemo(() => new Set([main, ...marks.map((mark) => mark.elementId)]), [main, marks]);
  const nodes = useMemo(
    () =>
      displayNodes.map((node) => ({
        ...node,
        selected: false,
        draggable: false,
        selectable: false,
        connectable: false,
        deletable: false,
        className: `${node.className ?? ""} ${lit.has(node.id) ? "" : "news-dim"} ${node.id === main ? "news-main" : ""}`,
        data: { ...node.data, isReadOnly: true, showActionToolbar: false },
      })),
    [displayNodes, lit, main],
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
        ...(lit.has(edge.source) && lit.has(edge.target) ? {} : { style: { ...edge.style, opacity: 0.2 }, data: { ...edge.data, label: "", multiplicity: "" } }),
      })),
    [displayEdges, lit],
  );

  // Where the marks go, once the elements are drawn. Sizes are read off the page: a canvas
  // without change handlers forgets what it measured, so fitView would aim wrong.
  const [placed, setPlaced] = useState<PlacedMark[] | null>(null);
  const names = useMemo(() => new Map(displayNodes.map((node) => [node.id, String((node.data as { label?: unknown }).label ?? "")])), [displayNodes]);
  const nodeCount = nodes.length;
  useEffect(() => {
    if (nodeCount === 0) return;
    let waiting = 0;
    const aim = () => {
      const area = frame.current?.getBoundingClientRect();
      const boxes = new Map<string, Box>();
      for (const node of diagramStore.getState().nodes) {
        const drawn = frame.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(node.id)}"]`);
        const position = getInternalNode(node.id)?.internals.positionAbsolute;
        if (drawn && position && drawn.offsetWidth > 0) boxes.set(node.id, { ...position, width: drawn.offsetWidth, height: drawn.offsetHeight });
      }
      if (!area || area.width === 0 || boxes.size < nodeCount) {
        waiting = requestAnimationFrame(aim);
        return;
      }
      const viewportFor = (ids: string[]) => {
        const box = around(ids.map((id) => boxes.get(id)!));
        const zoom = Math.min(1, (area.width - 2 * MARGIN) / box.width, (area.height - 2 * MARGIN) / box.height);
        return { zoom, x: (area.width - box.width * zoom) / 2 - box.x * zoom, y: (area.height - box.height * zoom) / 2 - box.y * zoom };
      };
      const centre = (id: string) => {
        const box = boxes.get(id)!;
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      };
      const present = Array.from(lit).filter((id) => boxes.has(id));
      const start = boxes.has(main) ? main : present[0];
      const near = present
        .filter((id) => id !== start)
        .sort((a, b) => Math.hypot(centre(a).x - centre(start).x, centre(a).y - centre(start).y) - Math.hypot(centre(b).x - centre(start).x, centre(b).y - centre(start).y));
      if (!start) {
        void setViewport(viewportFor(Array.from(boxes.keys())));
      } else {
        const everything = [start, ...near];
        while (near.length > 0 && viewportFor([start, ...near]).zoom < READABLE_ZOOM) near.pop();
        // Nothing near: the whole way then, and the marks say the names.
        const viewport = viewportFor(near.length > 0 ? [start, ...near] : everything);
        void setViewport(viewport);
        setPlaced(placeMarks(marks, main, names, boxes, viewport, area.width));
      }
    };
    waiting = requestAnimationFrame(aim);
    return () => cancelAnimationFrame(waiting);
  }, [diagramStore, getInternalNode, lit, main, marks, names, nodeCount, setViewport]);

  return (
    <div ref={frame} className="news-picture relative h-full w-full" data-testid="news-picture">
      <style>{`
        .news-picture .news-dim { opacity: 0.22; }
        .news-picture .news-main { outline: 3px solid hsl(var(--accent-text)); outline-offset: 6px; border-radius: 14px; }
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
        panOnDrag={false}
        zoomOnScroll={false}
        zoomOnPinch={false}
        zoomOnDoubleClick={false}
        preventScrolling={false}
        deleteKeyCode={null}
        selectionKeyCode={null}
        multiSelectionKeyCode={null}
        minZoom={0.05}
      >
        <AggregationMarkerDefs />
      </ReactFlow>
      {placed?.map((mark) => (
        <div
          key={mark.elementId}
          className="pointer-events-none absolute z-10 whitespace-nowrap rounded bg-fg px-1.5 py-0.5 text-[11px] font-semibold leading-4 text-background shadow"
          style={{ left: mark.x, top: mark.y, transform: "translateX(-50%)" }}
          data-testid="news-mark"
        >
          {mark.name ? <div className="font-normal opacity-80">{mark.name}</div> : null}
          {mark.text}
        </div>
      ))}
    </div>
  );
}

export function NewsPicture(props: NewsPictureProps) {
  const { projectId, referencedMetamodels, viewId } = props;
  return (
    <ReactFlowProvider key={`${viewId}:${props.main}`}>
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
