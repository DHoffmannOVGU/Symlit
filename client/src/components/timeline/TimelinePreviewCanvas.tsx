import { CANVAS_ARIA_LABELS } from "../flow/canvas/relationship-name";
import { useValueLists } from "@/components/lists/ValueLists";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Background, BackgroundVariant, ConnectionMode, Controls, ReactFlow, ReactFlowProvider, useReactFlow } from "@xyflow/react";
import { History, Loader2, TableProperties } from "lucide-react";
import { Button } from "@/components/ui/button";
import { earlierElements } from "./timeline-values";
import { TimelineElementDetails, TimelineValuesTable } from "./TimelineValues";
import "@xyflow/react/dist/style.css";
import { useQueryClient } from "@tanstack/react-query";
import { moveTimelineMarker, type TimelineMarker } from "@shared/timeline";
type TimelineFlow = ReturnType<typeof useTimelineFlow>["data"];
import { AggregationMarkerDefs } from "@/components/flow/canvas/AggregationMarkerDefs";
import type { DiagramCanvasProps } from "@/components/flow/canvas/DiagramCanvas";
import { useCanvasDisplayGraph } from "@/components/flow/canvas/useCanvasDisplayGraph";
import { useInheritedTypeStyles } from "@/components/flow/canvas/useInheritedTypeStyles";
import { edgeTypes } from "@/components/flow/edges/CustomEdges";
import { toCanvasGraph } from "@/components/flow/hooks/diagram-serialization";
import { nodeTypes } from "@/components/flow/nodes/nodeTypes";
import { DiagramModelProvider } from "@/components/flow/state/DiagramModelProvider";
import { DiagramStoreProvider, useDiagramStoreApi } from "@/components/flow/state/DiagramStoreProvider";
import { canvasFitOptions } from "@/components/flow/utils/fit-options";
import { prefetchTimelineFlow, useTimeline, useTimelineFlow } from "@/hooks/use-timeline";

export interface TimelinePreviewCanvasProps extends DiagramCanvasProps {
  /** The step the diagram is shown after (0: before the first step). */
  marker: Exclude<TimelineMarker, null>;
  /** The project's newest step: looking back is always from there. */
  latestStepId: number;
  /** What the marker is on, for the banner. */
  title: string;
}

/** Nothing here reacts to the pointer: the canvas shows the past and cannot change it. */
const DISPLAY_ONLY = {
  connectingFromNodeId: null,
  draggingNodeId: null,
  alwaysShowAccent: false,
  showNodeDescriptions: true,
  dragPreviewNode: null,
  overview: false,
} as const;

function PreviewInner({ projectId, viewId, marker, latestStepId, title }: TimelinePreviewCanvasProps) {
  const { data, isLoading, isError } = useTimelineFlow(projectId, viewId, marker, latestStepId);
  // The steps either side are loaded ahead, so stepping on or back shows them at once.
  const queryClient = useQueryClient();
  const steps = useTimeline(projectId).data?.steps;
  useEffect(() => {
    if (!steps || !viewId) return;
    for (const direction of [1, -1] as const) {
      const next = moveTimelineMarker(steps, marker, direction);
      if (next !== null && next !== marker) void prefetchTimelineFlow(queryClient, projectId, viewId, next, latestStepId);
    }
  }, [steps, marker, projectId, viewId, latestStepId, queryClient]);
  return (
    <DisplayOnlyDiagram
      data={data}
      isLoading={isLoading}
      isError={isError}
      testId="timeline-preview"
      step={marker}
      banner={
        <>
          <History className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">
            <span className="font-semibold">Looking back.</span> {title} Click an element to read its values; nothing can be edited.
          </span>
        </>
      }
      loadingText="Loading the earlier state…"
      errorText="This earlier state could not be loaded. Go back to now and try again."
      missingText="This diagram did not exist at this point of the timeline."
    />
  );
}

export interface DisplayOnlyDiagramProps {
  data: TimelineFlow | undefined;
  isLoading: boolean;
  isError: boolean;
  banner: ReactNode;
  testId: string;
  step?: number;
  loadingText: string;
  errorText: string;
  missingText: string;
  /** Under an element's values. */
  detailsNote?: string;
}

/**
 * A diagram that can be looked at but not changed: an earlier state of the
 * timeline, or a project shown through a public share link. It needs a
 * DiagramStoreProvider and a DiagramModelProvider around it.
 */
export function DisplayOnlyDiagram({
  data,
  isLoading,
  isError,
  banner,
  testId,
  step,
  loadingText,
  errorText,
  missingText,
  detailsNote,
}: DisplayOnlyDiagramProps) {
  const diagramStore = useDiagramStoreApi();
  const { fitView, getInternalNode } = useReactFlow();

  // The earlier diagram goes into this canvas's own store: the element and
  // relationship renderers read it exactly as they do in the editor.
  useEffect(() => {
    const state = diagramStore.getState();
    const graph = data?.exists ? toCanvasGraph({ nodes: data.nodes, edges: data.edges }) : { nodes: [], edges: [] };
    // An element already on screen keeps its measured size: without it React
    // Flow hides every element and its lines for a frame to measure them again,
    // and stepping through the timeline flickers instead of adding what changed.
    state.setNodes(
      graph.nodes.map((node) => {
        const measured = getInternalNode(node.id)?.measured;
        return measured?.width && measured.height ? { ...node, measured: { ...measured } } : node;
      }),
    );
    state.setEdges(graph.edges);
    const frame = requestAnimationFrame(() => void fitView(canvasFitOptions(200)));
    return () => cancelAnimationFrame(frame);
  }, [data, diagramStore, fitView, getInternalNode]);
  useInheritedTypeStyles();

  const { displayNodes, displayEdges } = useCanvasDisplayGraph(DISPLAY_ONLY);
  // Its values can be read: an element's on click, all of them in the table (#200).
  const lists = useValueLists();
  const elements = useMemo(() => (data?.exists ? earlierElements(data.nodes, data.calculated, lists) : []), [data, lists]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [showTable, setShowTable] = useState(false);
  const opened = openId ? elements.find((element) => element.id === openId) : undefined;
  const nodes = useMemo(
    () =>
      displayNodes.map((node) => ({
        ...node,
        selected: false,
        draggable: false,
        selectable: false,
        connectable: false,
        deletable: false,
        data: { ...node.data, isReadOnly: true, showActionToolbar: false },
      })),
    [displayNodes],
  );
  const edges = useMemo(
    () => displayEdges.map((edge) => ({ ...edge, selected: false, selectable: false, deletable: false, reconnectable: false, focusable: false })),
    [displayEdges],
  );

  return (
    <div className="relative h-full w-full bg-slate-100" data-testid={testId} data-step={step}>
      <div
        className="pointer-events-none absolute left-1/2 top-3 z-10 flex max-w-[min(90%,44rem)] -translate-x-1/2 items-center gap-2 rounded-full border border-violet-300 bg-violet-50 px-3 py-1 text-xs text-violet-900 shadow-sm"
        role="status"
        data-testid={`${testId}-banner`}
      >
        {banner}
      </div>
      {data?.exists && elements.length > 0 && !showTable && (
        <Button
          variant="outline"
          size="sm"
          className="absolute right-3 top-3 z-10 gap-1.5 bg-card"
          onClick={() => {
            setShowTable(true);
            setOpenId(null);
          }}
          data-testid="button-timeline-table"
        >
          <TableProperties className="h-4 w-4" /> Table
        </Button>
      )}
      {showTable && (
        <TimelineValuesTable
          elements={elements}
          onOpen={(id) => {
            setShowTable(false);
            setOpenId(id);
          }}
          onClose={() => setShowTable(false)}
        />
      )}
      {opened && <TimelineElementDetails element={opened} onClose={() => setOpenId(null)} note={detailsNote} />}

      {isLoading ? (
        <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground" role="status">
          <Loader2 className="h-4 w-4 animate-spin" /> {loadingText}
        </div>
      ) : isError || !data ? (
        <div className="flex h-full items-center justify-center px-6 text-center text-sm text-muted-foreground" data-testid={`${testId}-error`}>
          {errorText}
        </div>
      ) : !data.exists ? (
        <div className="flex h-full items-center justify-center px-6 text-center text-sm text-muted-foreground" data-testid={`${testId}-missing`}>
          {missingText}
        </div>
      ) : (
        <ReactFlow
          ariaLabelConfig={CANVAS_ARIA_LABELS}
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
          onNodeClick={(_, node) => setOpenId(node.id)}
          onPaneClick={() => setOpenId(null)}
          minZoom={0.1}
          fitView
          fitViewOptions={canvasFitOptions()}
          className="bg-slate-100"
        >
          <AggregationMarkerDefs />
          <Background variant={BackgroundVariant.Dots} gap={20} size={1} className="opacity-50" />
          <Controls className="border-border bg-card shadow-lg" showInteractive={false} />
        </ReactFlow>
      )}
    </div>
  );
}

/**
 * The open diagram as it was after a step of the modeling timeline. It takes
 * the editor's place while the marker is moved back, with a store of its own:
 * nothing shown here can be edited, and nothing in the editor is touched.
 */
export function TimelinePreviewCanvas(props: TimelinePreviewCanvasProps) {
  return (
    <ReactFlowProvider>
      <DiagramStoreProvider>
        <DiagramModelProvider {...props}>
          <PreviewInner {...props} />
        </DiagramModelProvider>
      </DiagramStoreProvider>
    </ReactFlowProvider>
  );
}
