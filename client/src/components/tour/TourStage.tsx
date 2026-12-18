import { useEffect, useMemo, useRef, useState } from "react";
import { Background, BackgroundVariant, ConnectionMode, ReactFlow, ReactFlowProvider, useReactFlow } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type { ProjectType } from "@shared/schema";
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
 * Experiment: the picture of a tour stop. One diagram, drawn as in the editor
 * and not editable; the view flies to the elements a stop is about and the
 * rest of the diagram fades.
 */

export interface TourStageProps {
  projectId: number;
  projectType: ProjectType;
  metamodelSetup?: MetamodelSetup | null;
  referencedMetamodels: Array<{ id: number; name: string; metamodelSetup?: MetamodelSetup | null }>;
  viewId: number;
  /** Changes with every stop: the view moves when it does. */
  stopId: string;
  /** The elements to go to; none: the whole diagram. */
  focus: string[];
  main?: string;
  /** Room kept clear at the bottom (the caption lies there), in px. */
  clearBottom: number;
  onElementClick?: (elementId: string) => void;
}

const DISPLAY_ONLY = {
  connectingFromNodeId: null,
  draggingNodeId: null,
  alwaysShowAccent: false,
  showNodeDescriptions: true,
  dragPreviewNode: null,
  overview: false,
} as const;

const FLIGHT_MS = 900;
/** Kept free around what the view is aimed at, in px. */
const MARGIN = 48;
/** Below this an element's name can no longer be read. */
const READABLE_ZOOM = 0.55;

function StageInner({ viewId, stopId, focus, main, clearBottom, onElementClick }: TourStageProps) {
  const diagramStore = useDiagramStoreApi();
  const { getInternalNode, setViewport } = useReactFlow();
  const stage = useRef<HTMLDivElement>(null);
  const { data } = useFlow(viewId);

  useEffect(() => {
    const state = diagramStore.getState();
    const graph = data ? toCanvasGraph({ nodes: data.nodes, edges: data.edges }) : { nodes: [], edges: [] };
    state.setNodes(graph.nodes);
    state.setEdges(graph.edges);
  }, [data, diagramStore]);
  useInheritedTypeStyles();
  const { displayNodes, displayEdges } = useCanvasDisplayGraph(DISPLAY_ONLY);

  const lit = useMemo(() => new Set(focus), [focus]);
  const nodes = useMemo(
    () =>
      displayNodes.map((node) => ({
        ...node,
        selected: false,
        draggable: false,
        selectable: false,
        connectable: false,
        deletable: false,
        className: `${node.className ?? ""} tour-node ${lit.size > 0 && !lit.has(node.id) ? "tour-dim" : ""} ${node.id === main ? "tour-main" : ""}`,
        data: { ...node.data, isReadOnly: true, showActionToolbar: false },
      })),
    [displayNodes, lit, main],
  );
  const edges = useMemo(
    () =>
      displayEdges.map((edge) => {
        const dim = lit.size > 0 && !(lit.has(edge.source) && lit.has(edge.target));
        return {
          ...edge,
          selected: false,
          selectable: false,
          deletable: false,
          reconnectable: false,
          focusable: false,
          // A faded line keeps its place and loses its words: labels are drawn outside the line.
          ...(dim ? { style: { ...edge.style, opacity: 0.12 }, data: { ...edge.data, label: "", multiplicity: "" } } : {}),
        };
      }),
    [displayEdges, lit],
  );

  // The elements have a size once they are drawn; only then can the view be aimed.
  const [measured, setMeasured] = useState(false);
  const nodeCount = nodes.length;
  useEffect(() => {
    if (measured || nodeCount === 0) return;
    let frame = 0;
    const look = () => {
      const state = diagramStore.getState();
      if (state.nodes.length > 0 && state.nodes.every((node) => (getInternalNode(node.id)?.measured?.width ?? 0) > 0)) setMeasured(true);
      else frame = requestAnimationFrame(look);
    };
    frame = requestAnimationFrame(look);
    return () => cancelAnimationFrame(frame);
  }, [diagramStore, getInternalNode, measured, nodeCount]);

  // The first stop in a diagram shows all of it, then goes where the stop is.
  const arrived = useRef(false);
  const focusKey = focus.join("|");
  useEffect(() => {
    if (!measured || nodes.length === 0) return;
    const area = stage.current?.getBoundingClientRect();
    if (!area || area.width === 0) return;
    const all = nodes.map((node) => node.id);
    const present = focus.filter((id) => all.includes(id));
    // Worked out here and not by fitView: the stage has no node changes to hang a queued fit on.
    // Where elements are and how large they are drawn. The size is read off the page: the canvas forgets
    // what it measured whenever the elements are handed to it again (here: with every stop).
    const boxOf = (id: string) => {
      const position = getInternalNode(id)?.internals.positionAbsolute ?? { x: 0, y: 0 };
      const drawn = stage.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(id)}"]`);
      return { x: position.x, y: position.y, width: drawn?.offsetWidth ?? 0, height: drawn?.offsetHeight ?? 0 };
    };
    const getNodesBounds = (ids: string[]) => {
      const boxes = ids.map(boxOf);
      const x = Math.min(...boxes.map((box) => box.x));
      const y = Math.min(...boxes.map((box) => box.y));
      return { x, y, width: Math.max(...boxes.map((box) => box.x + box.width)) - x, height: Math.max(...boxes.map((box) => box.y + box.height)) - y };
    };
    // The caption covers the bottom: the picture is centred in what is left above it.
    const aim = (ids: string[]) => {
      const box = getNodesBounds(ids);
      const width = area.width - 2 * MARGIN;
      const height = Math.max(120, area.height - clearBottom - 2 * MARGIN);
      const zoom = Math.max(0.05, Math.min(ids === all ? 1 : 1.15, width / Math.max(1, box.width), height / Math.max(1, box.height)));
      return {
        zoom,
        x: MARGIN + (width - box.width * zoom) / 2 - box.x * zoom,
        y: MARGIN + (height - box.height * zoom) / 2 - box.y * zoom,
      };
    };
    const lookAt = (ids: string[], duration: number) => {
      let framed = ids;
      // Around one element the names must stay readable: neighbours far away stay lit but leave the frame.
      if (main && ids !== all && ids.includes(main)) {
        const centre = (id: string) => {
          const box = getNodesBounds([id]);
          return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        };
        const from = centre(main);
        const near = ids
          .filter((id) => id !== main)
          .map((id) => ({ id, distance: Math.hypot(centre(id).x - from.x, centre(id).y - from.y) }))
          .sort((a, b) => a.distance - b.distance)
          .map((entry) => entry.id);
        while (near.length > 0 && aim([main, ...near]).zoom < READABLE_ZOOM) near.pop();
        framed = [main, ...near];
      }
      void setViewport(aim(framed), { duration });
    };
    if (arrived.current) {
      lookAt(present.length > 0 ? present : all, FLIGHT_MS);
      return;
    }
    arrived.current = true;
    lookAt(all, 0);
    if (present.length === 0) return;
    const timer = window.setTimeout(() => lookAt(present, FLIGHT_MS), 450);
    return () => window.clearTimeout(timer);
    // The view moves when the stop does, not when the diagram is redrawn.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measured, stopId, focusKey, main, clearBottom, nodes.length, getInternalNode, setViewport]);

  return (
    <div ref={stage} className="tour-stage h-full w-full animate-in fade-in duration-500" data-testid="tour-stage" data-stop={stopId}>
      <style>{`
        .tour-stage .tour-node { transition: opacity 500ms ease; }
        .tour-stage .tour-dim { opacity: 0.16; }
        .tour-stage .tour-main { outline: 3px solid hsl(var(--accent-text)); outline-offset: 6px; border-radius: 14px; }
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
        deleteKeyCode={null}
        selectionKeyCode={null}
        multiSelectionKeyCode={null}
        zoomOnDoubleClick={false}
        onNodeClick={onElementClick ? (_, node) => onElementClick(node.id) : undefined}
        minZoom={0.05}
        className="bg-slate-100"
        proOptions={{ hideAttribution: false }}
      >
        <AggregationMarkerDefs />
        <Background variant={BackgroundVariant.Dots} gap={20} size={1} className="opacity-50" />
      </ReactFlow>
    </div>
  );
}

/** A diagram as a stage: it remounts for another diagram and flies between stops of the same one. */
export function TourStage(props: TourStageProps) {
  return (
    <ReactFlowProvider key={props.viewId}>
      <DiagramStoreProvider>
        <DiagramModelProvider
          viewId={props.viewId}
          projectId={props.projectId}
          projectType={props.projectType}
          metamodelSetup={props.metamodelSetup}
          referencedMetamodelIds={props.referencedMetamodels.map((metamodel) => metamodel.id)}
          referencedMetamodels={props.referencedMetamodels}
        >
          <StageInner {...props} />
        </DiagramModelProvider>
      </DiagramStoreProvider>
    </ReactFlowProvider>
  );
}
