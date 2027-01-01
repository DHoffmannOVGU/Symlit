import { CANVAS_ARIA_LABELS } from "./relationship-name";
import { BalanceSpaceFrames } from "@/components/balance/BalanceSpaceFrames";
import { DiagramLoadError } from "./DiagramLoadError";
import { RelatedCalculationProvider } from "../related/RelatedCalculationProvider";
import { InterfacesProvider } from "../state/InterfacesProvider";
import { HiddenRelationshipsProvider } from "./HiddenRelationships";
import { SavePatternDialog } from "./SavePatternDialog";
import { PatternInsertDialog } from "./PatternInsertDialog";
import { usePatternInsertFlow } from "./usePatternInsertFlow";
import { MakeTypeDialog } from "./MakeTypeDialog";
import { PatternUpdateDialog } from "./PatternUpdateDialog";
import { usePatternUpdateFlow } from "./usePatternUpdateFlow";
import { useCompanionFlow } from "./useCompanionFlow";
import { DiagramHelpDialog } from "./DiagramHelpDialog";
import { ValidationResultsDialog } from "./ValidationResultsDialog";
import { UnsavedChangesDialog } from "./UnsavedChangesDialog";
import { SaveConflictDialog } from "./SaveConflictDialog";
import { useCanvasInsertion } from "./useCanvasInsertion";
import { useCanvasAiProposal } from "./useCanvasAiProposal";
import { useCanvasDropInsertion } from "./useCanvasDropInsertion";
import { useEdgeRelationConfirmation } from "./useEdgeRelationConfirmation";
import { useCanvasActionRequests } from "./useCanvasActionRequests";
import { useCanvasSidePanels } from "./useCanvasSidePanels";
import { useCanvasDisplayGraph } from "./useCanvasDisplayGraph";
import { usePatternCreation } from "./usePatternCreation";
import { useElementSelection } from "../state/useElementSelection";
import { useCanvasElementActions } from "./useCanvasElementActions";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ReactFlow,
  Controls,
  Background,
  BackgroundVariant,
  ReactFlowProvider,
  type NodeMouseHandler,
  type EdgeMouseHandler,
  ConnectionLineType,
  ConnectionMode,
  ControlButton,
  useConnection,
  useNodesInitialized,
  useReactFlow,
  useStore,
} from "@xyflow/react";
import { Maximize } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { withFoldedInterfaces } from "@shared/interfaces";
import "@xyflow/react/dist/style.css";

import { nodeTypes } from "../nodes/nodeTypes";
import { OverviewEdges } from "./OverviewEdges";
import { lazyNamed, MountWhenOpened } from "@/lib/lazy";
import { ConnectedCanvasTableMode } from "./CanvasTableMode";
import { PartsWithoutCopyName } from "./PartsWithoutCopyName";
import { SelectSeveralHint, useSelectSeveralHint } from "./SelectSeveralHint";
import { CanvasEdgeCreateMenu } from "./CanvasEdgeCreateMenu";
import { useInheritedTypeStyles } from "./useInheritedTypeStyles";
import { useSelectedNodes } from "./useSelectedNodes";
import { ConnectionPreviewLine, edgeTypes } from "../edges/CustomEdges";
import { useEdgeCreation } from "../hooks/useEdgeCreation";
import { EdgeRelationConfirmationProvider } from "../edges/EdgeRelationConfirmation";

import { CanvasToolbar } from "./CanvasToolbar";
import { useDiagramLoading } from "../hooks/useDiagramLoading";
import { useDiagramSaving } from "../hooks/useDiagramSaving";
import { useAutoSave } from "../hooks/useAutoSave";
import { useRefreshOnReturn } from "../hooks/useRefreshOnReturn";
import { useLayoutActions } from "../hooks/useLayoutActions";
import { useAddElement } from "../hooks/useAddElement";
import { DiagramStoreProvider, useDiagramStore, useDiagramStoreApi } from "../state/DiagramStoreProvider";
import { DiagramModelProvider, useDiagramModel } from "../state/DiagramModelProvider";
import { useDiagramScreenshot } from "../hooks/useDiagramScreenshot";
import { useDiagramValidation } from "../hooks/useDiagramValidation";
import { ScreenshotDialog } from "../dialogs/ScreenshotDialog";
import { CanvasDeleteDialog } from "./CanvasDeleteDialog";
import { subscribeDiagramEvent } from "@/lib/diagram-events";
import { takeElementToOpen } from "@/lib/open-element";
import { useDiagramHelpContent } from "./useDiagramHelpContent";
import { useDiagramCanvasPreferences } from "./useDiagramCanvasPreferences";
import { useDiagramLeaveConfirmation } from "./useDiagramLeaveConfirmation";
import { AggregationMarkerDefs } from "./AggregationMarkerDefs";
import { CanvasAlignmentGuides } from "./CanvasAlignmentGuides";
import { CanvasInspectorPanels } from "./CanvasInspectorPanels";
import { useCanvasDragPreview } from "./useCanvasDragPreview";
import { useTutorialModelReporter } from "@/components/tutorial/useTutorialModelReporter";
import { useCanvasKeyboardShortcuts } from "./useCanvasKeyboardShortcuts";
import { useCanvasNodeSnapping } from "./useCanvasNodeSnapping";
import type { ProjectType } from "@shared/schema";
import type { MetamodelSetup } from "@shared/metamodel-setup";
import { CANVAS_OVERLAY_CHANGED, canvasFitOptions, MIN_ZOOM } from "../utils/fit-options";

export interface DiagramCanvasProps {
  viewId: number;
  projectId: number;
  projectType: ProjectType;
  metamodelSetup?: MetamodelSetup | null;
  referencedMetamodelIds?: number[];
  referencedMetamodels?: Array<{
    id: number;
    name: string;
    metamodelSetup?: MetamodelSetup | null;
  }>;
  displayMode?: "graph" | "table";
  onDisplayModeChange?: (mode: "graph" | "table") => void;
  /** The project belongs to the guided tutorial, which follows what is built. */
  isTutorialProject?: boolean;
}

// Side panels load when first opened.
const ModelRulesPanel = lazyNamed(() => import("../panels/ModelRulesPanel"), "ModelRulesPanel");
const MetamodelAiAssistant = lazyNamed(() => import("../panels/MetamodelAiAssistant"), "MetamodelAiAssistant");


/** From this many elements on, the canvas renders only what is in view. */
const LARGE_DIAGRAM_ELEMENTS = 300;
/** Below this zoom a large diagram is shown as an overview: plain boxes, relationships as lines. */
const OVERVIEW_ZOOM_IN = 0.3;
/** ...until zoomed in past this (a little higher, so it does not flicker at the edge). */
const OVERVIEW_ZOOM_OUT = 0.4;

function FlowInner({
  viewId,
  projectType,
  displayMode = "graph",
  onDisplayModeChange,
  isTutorialProject = false,
}: DiagramCanvasProps) {
  const { fitView } = useReactFlow();
  const diagramStore = useDiagramStoreApi();
  // Re-fit when an overlay (the tutorial coach) appears or changes size, unless
  // the user has moved the view since the last fit: then their view stays.
  const userMovedViewport = useRef(false);
  useEffect(() => {
    const refit = () => {
      if (userMovedViewport.current) return;
      requestAnimationFrame(() => void fitView(canvasFitOptions(300, diagramStore.getState())));
    };
    window.addEventListener(CANVAS_OVERLAY_CHANGED, refit);
    return () => window.removeEventListener(CANVAS_OVERLAY_CHANGED, refit);
  }, [diagramStore, fitView]);
  useEffect(() => {
    userMovedViewport.current = false;
  }, [viewId]);
  const [suspendFlowLoad, setSuspendFlowLoad] = useState(false);
  const canvasShellRef = useRef<HTMLDivElement | null>(null);

  const { isLoading, isError, reload: reloadDiagram, discardAndReload } = useDiagramLoading(suspendFlowLoad);
  const {
    save: handleSave,
    saveAsync: handleSaveAsync,
    saveRecovered: handleSaveRecovered,
    isSaving,
    saveFailed,
    isDirty,
    currentSignature,
  } = useDiagramSaving();
  const { autoLayout, isLayingOut, layoutSelected, centerSelected } = useLayoutActions(viewId);
  const handleAddNode = useAddElement();

  const {
    screenshot,
    isScreenshotOpen,
    setIsScreenshotOpen,
    takeScreenshot,
    copyToClipboard,
    downloadImage,
  } = useDiagramScreenshot();
  const isConnecting = useConnection((connection) => connection.inProgress);
  const isConnectionValid = useConnection((connection) =>
    connection.inProgress ? connection.isValid : null,
  );
  const deleteDialogOpen = useDiagramStore((state) => state.pendingDelete !== null);
  const [isCanvasReady, setIsCanvasReady] = useState(false);
  // Decided when the canvas mounts and then kept: changing React Flow's
  // `fitView` prop later would trigger another fit.
  const [fitViewOnMount, setFitViewOnMount] = useState(false);
  const preferences = useDiagramCanvasPreferences();
  const { snapNodesEnabled, showBackgroundDots, alwaysShowAccent, showNodeDescriptions } = preferences;
  useAutoSave({ isDirty, isSaving, save: handleSaveAsync });
  useRefreshOnReturn();
  useTutorialModelReporter(isTutorialProject, isDirty);
  const helpDialogOpen = useDiagramStore((state) => state.helpDialogOpen);
  const setHelpDialogOpen = useDiagramStore((state) => state.setHelpDialogOpen);
  const {
    dragPreviewNode,
    handleCanvasDragOver,
    clearDragPreview,
  } = useCanvasDragPreview();
  const {
    draggingNodeId,
    alignmentGuides,
    handleNodeDrag,
    handleNodeDragStart,
    handleNodeDragStop,
  } = useCanvasNodeSnapping({
    snapNodesEnabled,
  });

  const {
    activeModelRules,
    inheritedModelRuleIds,
    configuredRelationTypes,
    isPatternView,
    metamodelStatus,
    folding,
  } = useDiagramModel();
  const isTableMode = displayMode === "table";
  const selectSeveralHint = useSelectSeveralHint();
  const helpContent = useDiagramHelpContent(projectType);

  const {
    openNodePanel,
    openEdgePanel,
  } = useElementSelection();

  const {
    insertNodeIntoView,
    insertPatternIntoView,
  } = useCanvasInsertion();
  const patternInsert = usePatternInsertFlow(insertPatternIntoView);
  const patternUpdate = usePatternUpdateFlow();
  useCompanionFlow({ insertPatternIntoView, saveAsync: handleSaveAsync });

  const {
    toggleModelRules,
    toggleAiAssistant,
    modelRulesPanelVisible,
    modelRulesPanelHeight,
    aiAssistantOpen,
    setAiAssistantOpen,
    closeModelRules,
    rulesUnsaved,
    setRulesUnsaved,
    rulesHandleRef,
    saveModelRules,
    setModelRulesPanelHeight,
  } = useCanvasSidePanels({
    canvasShellRef,
  });
  const {
    handleApplyAiProposal,
  } = useCanvasAiProposal({
    toggleAiAssistant,
  });
  useEffect(
    () =>
      subscribeDiagramEvent("diagram-save-request", (detail) => {
        if (detail.viewId !== viewId) return;
        handleSave();
      }),
    [handleSave, viewId],
  );
  const {
    handleCanvasDrop,
  } = useCanvasDropInsertion({
    handleAddNode,
    insertNodeIntoView,
    toggleModelRules,
    clearDragPreview,
  });

  const validation = useDiagramValidation({
    modelRules: activeModelRules,
    inheritedModelRuleIds,
    isDirty,
    signature: currentSignature,
  });
  const {
    handleCanvasEdgeCreated,
    edgeRelationConfirmationValue,
  } = useEdgeRelationConfirmation();

  const {
    connectingFromNodeId,
    pendingConnectionSource,
    edgeCreateMenu,
    handleConnect,
    handleConnectStart,
    handleConnectEnd,
    closeEdgeCreateMenu,
    finalizeEdgeCreateNode,
  } = useEdgeCreation({
    onEdgeCreated: handleCanvasEdgeCreated,
    allowedEdgeTypes: configuredRelationTypes,
  });

  // A large diagram zoomed far out is an overview: every card and relationship as a full
  // component made each drag and pan step take half a second. Only once the elements have
  // been measured as full cards, so the plain boxes have their sizes.
  const isLargeDiagram = useDiagramStore((state) => state.nodes.length > LARGE_DIAGRAM_ELEMENTS);
  const nodesInitialized = useNodesInitialized();
  const zoomedOut = useRef(false);
  const isZoomedOut = useStore((state) => {
    const zoom = state.transform[2];
    if (zoomedOut.current ? zoom > OVERVIEW_ZOOM_OUT : zoom < OVERVIEW_ZOOM_IN) zoomedOut.current = !zoomedOut.current;
    return zoomedOut.current;
  });
  const wasInitialized = useRef(false);
  if (nodesInitialized) wasInitialized.current = true;
  const overview = isLargeDiagram && isZoomedOut && wasInitialized.current;

  const {
    displayNodes,
    displayEdges,
  } = useCanvasDisplayGraph({
    connectingFromNodeId,
    draggingNodeId,
    alwaysShowAccent,
    showNodeDescriptions,
    dragPreviewNode,
    overview,
  });
  // In the overview the relationships are lines on one canvas (OverviewEdges); the selected ones stay real.
  const canvasEdges = useMemo(
    () => (overview ? displayEdges.filter((edge) => edge.selected) : displayEdges),
    [displayEdges, overview],
  );
  const selectedEdgeIds = useMemo(() => new Set(canvasEdges.map((edge) => edge.id)), [canvasEdges]);

  const { selectedNodes, selectedNodeIds } = useSelectedNodes();
  // Patterns hold instance-level elements. A metamodel's pattern is opened as
  // a model of it (projectType "instance"), so a selection there can be saved
  // too (docs/decisions/patterns.md).
  // With nothing selected, the whole diagram is saved (#517).
  const canSavePattern = useDiagramStore((state) => projectType === "instance" && state.nodes.length > 0);

  // What is saved of a selection: with a part, its folded interfaces.
  const selectedWithInterfaces = useDiagramStore(
    useShallow((state) => {
      if (selectedNodes.length === 0) return selectedNodes;
      const taken = withFoldedInterfaces(selectedNodeIds, folding);
      return taken.size === selectedNodes.length ? selectedNodes : state.nodes.filter((node) => taken.has(node.id));
    }),
  );
  const patternCreation = usePatternCreation({ selectedNodes: selectedWithInterfaces });

  useInheritedTypeStyles();

  useEffect(() => {
    setIsCanvasReady(false);
  }, [viewId]);

  const leaveConfirmation = useDiagramLeaveConfirmation({
    viewId,
    isDirty,
    unsavedRules: rulesUnsaved,
    saveRules: saveModelRules,
    isSaving,
    saveFailed,
    setSuspendFlowLoad,
    handleSaveAsync,
  });

  // Which elements are interfaces, and so folded, is known with the metamodels' types. Where there
  // may be some (an element has others), the diagram is drawn then, not once with all of them unfolded.
  const awaitsTypes = useDiagramStore(
    (state) => projectType === "instance" && metamodelStatus === "loading" && state.edges.some((edge) => edge.type === "composition" || edge.type === "aggregation"),
  );
  useEffect(() => {
    if (isLoading || awaitsTypes) return;
    const timer = window.setTimeout(() => {
      setFitViewOnMount(diagramStore.getState().nodes.length > 0);
      setIsCanvasReady(true);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [awaitsTypes, diagramStore, isLoading, viewId]);

  // Reached from a sheet's cell: the element it is about opens (#493).
  useEffect(() => {
    if (!isCanvasReady) return;
    const nodeId = takeElementToOpen((id) => diagramStore.getState().nodes.some((node) => node.id === id));
    if (!nodeId) return;
    openNodePanel(nodeId);
    void fitView({ ...canvasFitOptions(300), nodes: [{ id: diagramStore.getState().folding.shownAt.get(nodeId) ?? nodeId }] });
  }, [diagramStore, fitView, isCanvasReady, openNodePanel]);

  const onNodesChange = useDiagramStore((state) => state.onNodesChange);
  const onEdgesChange = useDiagramStore((state) => state.onEdgesChange);

  const onNodeDoubleClick: NodeMouseHandler = useCallback(
    (_event, node) => openNodePanel(node.id),
    [openNodePanel],
  );
  const onEdgeDoubleClick: EdgeMouseHandler = useCallback(
    (_event, edge) => openEdgePanel(edge.id),
    [openEdgePanel],
  );

  const {
    handleCopyNode,
    handleDeleteNode,
    handleDeleteEdge,
    handleToggleEdgeType,
    handleReverseEdgeDirection,
    instanceNodeTypeOptions,
    metamodelNodeTypeOptions,
    handleInlineNodeFieldChange,
    handleInlineEdgeFieldChange,
    handleSaveNodeData,
    handleSaveEdgeData,
  } = useCanvasElementActions({
    selectedNodes,
  });
  useCanvasActionRequests({
    handleOpenNodePanelForNode: openNodePanel,
    handleCopyNode,
    handleDeleteNode,
    handleOpenEdgePanelFromTable: openEdgePanel,
    handleDeleteEdge,
    handleToggleEdgeType,
    handleReverseEdgeDirection,
  });


  useCanvasKeyboardShortcuts({
    deleteDialogOpen,
    onSave: handleSave,
  });

  if (isLoading) {
    return (
      <div className="flex-1 flex items-center justify-center h-full bg-muted/20">
        <div className="flex flex-col items-center gap-4 text-muted-foreground animate-pulse">
          <div className="w-10 h-10 rounded-full bg-muted" />
          <p>Loading diagram...</p>
        </div>
      </div>
    );
  }

  if (isError) {
    return (
      <DiagramLoadError
        viewId={viewId}
        reloadDiagram={reloadDiagram}
        isSaving={isSaving}
        setSuspendFlowLoad={setSuspendFlowLoad}
        saveRecovered={handleSaveRecovered}
      />
    );
  }

  return (
    <div ref={canvasShellRef} className="h-full w-full bg-canvas relative group">
      <div
        className="absolute inset-x-0 top-0 min-h-0"
        style={{ bottom: modelRulesPanelVisible ? modelRulesPanelHeight : 0 }}
        data-testid="diagram-canvas-region"
      >
      {isTableMode ? (
        <ConnectedCanvasTableMode
          instanceNodeTypeOptions={instanceNodeTypeOptions}
          metamodelNodeTypeOptions={metamodelNodeTypeOptions}
          onInlineNodeFieldChange={handleInlineNodeFieldChange}
          onInlineEdgeFieldChange={handleInlineEdgeFieldChange}
          onAddElement={handleAddNode}
          displayMode="table"
          onDisplayModeChange={(mode) => onDisplayModeChange?.(mode)}
        />
      ) : isCanvasReady ? (
        <EdgeRelationConfirmationProvider
          value={edgeRelationConfirmationValue}
        >
        <ReactFlow
          ariaLabelConfig={CANVAS_ARIA_LABELS}
          nodes={displayNodes}
          edges={canvasEdges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onNodeDragStart={handleNodeDragStart}
          onNodeDrag={handleNodeDrag}
          onNodeDragStop={handleNodeDragStop}
          onConnect={handleConnect}
          onConnectStart={handleConnectStart}
          onConnectEnd={handleConnectEnd}
          onNodeDoubleClick={onNodeDoubleClick}
          onEdgeDoubleClick={onEdgeDoubleClick}
          onDragOver={(event) => {
            if (!patternInsert.handlePatternDragOver(event)) handleCanvasDragOver(event);
          }}
          onDrop={(event) => {
            if (!patternInsert.handlePatternDrop(event)) handleCanvasDrop(event);
          }}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          connectionLineType={ConnectionLineType.Straight}
          connectionMode={ConnectionMode.Loose}
          connectionRadius={30}
          connectionLineComponent={ConnectionPreviewLine}
          minZoom={MIN_ZOOM}
          // In a large diagram, only the elements and relationships in view are rendered.
          onlyRenderVisibleElements={displayNodes.length > LARGE_DIAGRAM_ELEMENTS}
          deleteKeyCode={null}
          // Fit once when the canvas mounts with elements. On an empty diagram
          // React Flow would otherwise zoom onto the first element dropped in,
          // pushing the next one off-screen.
          fitView={fitViewOnMount}
          // Moves with an input event are the user's; fits and animations have none.
          onMoveStart={(event) => {
            if (event) userMovedViewport.current = true;
          }}
          onMove={selectSeveralHint.onMove}
          fitViewOptions={fitViewOnMount ? canvasFitOptions(undefined, diagramStore.getState()) : undefined}
          className={`bg-canvas${overview ? " flow-overview" : ""}${isConnecting ? " flow-connecting" : ""}${isConnectionValid === true ? " flow-connecting-valid" : ""}${isConnectionValid === false ? " flow-connecting-invalid" : ""}`}
        >
          <AggregationMarkerDefs />
          {overview && <OverviewEdges edges={displayEdges} skip={selectedEdgeIds} />}
          {showBackgroundDots && (
            <Background
              variant={BackgroundVariant.Dots}
              gap={20}
              size={1.2}
              color="hsl(var(--canvas-grid))"
            />
          )}
          <CanvasAlignmentGuides guides={alignmentGuides} />
          <BalanceSpaceFrames />
          {isPatternView && !selectSeveralHint.shown && <PartsWithoutCopyName />}
          {selectSeveralHint.shown && <SelectSeveralHint onClose={selectSeveralHint.close} />}
          {displayNodes.length === 0 && (
            // An empty diagram says how to begin; it lets every click through.
            <div
              className="pointer-events-none absolute inset-0 z-[4] flex items-center justify-center p-6"
              data-testid="empty-diagram-hint"
            >
              <div className="max-w-sm text-center">
                <p className="text-sm font-medium text-foreground/80">This diagram is empty</p>
                <p className="mt-1 text-sm leading-6 text-muted-foreground">
                  {projectType === "metamodel"
                    ? "Click a kind under Add elements, such as Object, to define your first type. Then drag from one type to another to say how they may relate."
                    : "Click a type under Add elements to place your first element. Then drag from one element to another to relate them."}
                </p>
              </div>
            </div>
          )}
          {/* The fit button keeps the tutorial coach clear like every other fit. */}
          <Controls className="bg-raised border-border shadow-lg" showFitView={false}>
            <ControlButton onClick={() => void fitView(canvasFitOptions(300, diagramStore.getState()))} title="Fit view" aria-label="Fit view">
              <Maximize className="h-3 w-3" />
            </ControlButton>
          </Controls>

          <CanvasToolbar
            displayMode={displayMode}
            onDisplayModeChange={(mode) => onDisplayModeChange?.(mode)}
            preferences={preferences}
            selectedNodeIds={selectedNodeIds}
            canSavePattern={canSavePattern}
            onSavePattern={patternCreation.openPatternDialog}
            onCompleteWithPattern={
              patternInsert.canInsert && selectedNodes.length === 1 && selectedNodes[0].type === "part"
                ? () => patternInsert.completeWithPattern(selectedNodes[0].id)
                : undefined
            }
            onUpdateFromPattern={
              patternUpdate.hasCopies && !patternUpdate.loading ? () => void patternUpdate.start() : undefined
            }
            onAutoLayout={autoLayout}
            isLayingOut={isLayingOut}
            onLayoutSelected={layoutSelected}
            onCenterSelected={centerSelected}
            onScreenshot={takeScreenshot}
            onValidate={validation.handleValidate}
          />
        </ReactFlow>
        </EdgeRelationConfirmationProvider>
      ) : (
        <div className="flex h-full w-full items-center justify-center text-sm text-muted-foreground">
          Loading diagram…
        </div>
      )}
      </div>

      <SavePatternDialog {...patternCreation} />
      <PatternInsertDialog dialog={patternInsert.dialog} />
      <PatternUpdateDialog dialog={patternUpdate.dialog} />
      <MakeTypeDialog />

      <DiagramHelpDialog
        helpDialogOpen={helpDialogOpen}
        setHelpDialogOpen={setHelpDialogOpen}
        helpContent={helpContent}
      />

      <CanvasEdgeCreateMenu
        menu={edgeCreateMenu}
        sourceNodeId={pendingConnectionSource?.nodeId ?? null}
        onCreate={finalizeEdgeCreateNode}
        onCancel={closeEdgeCreateMenu}
      />

      <CanvasInspectorPanels
        onSaveNode={handleSaveNodeData}
        onDeleteNode={handleDeleteNode}
        onSaveEdge={handleSaveEdgeData}
        onDeleteEdge={handleDeleteEdge}
      />

      <MountWhenOpened open={aiAssistantOpen && projectType === "metamodel"}>
      <MetamodelAiAssistant
        open={aiAssistantOpen && projectType === "metamodel"}
        onClose={() => setAiAssistantOpen(false)}
        onApply={handleApplyAiProposal}
      />
      </MountWhenOpened>

      <MountWhenOpened open={modelRulesPanelVisible}>
      <ModelRulesPanel
        open={modelRulesPanelVisible}
        onClose={closeModelRules}
        height={modelRulesPanelHeight}
        onHeightChange={setModelRulesPanelHeight}
        onUnsavedChange={setRulesUnsaved}
        handleRef={rulesHandleRef}
      />
      </MountWhenOpened>

      <ScreenshotDialog
        open={isScreenshotOpen}
        onOpenChange={setIsScreenshotOpen}
        screenshot={screenshot}
        onCopy={copyToClipboard}
        onDownload={downloadImage}
      />

      <ValidationResultsDialog {...validation} />

      <UnsavedChangesDialog {...leaveConfirmation} isSaving={isSaving} />
      <SaveConflictDialog
        isSaving={isSaving}
        onOverwrite={() => void handleSaveAsync({ overwrite: true }).catch(() => undefined)}
        onReload={() => void discardAndReload()}
      />

      <CanvasDeleteDialog />
    </div>
  );
}

export function DiagramCanvas(props: DiagramCanvasProps) {
  return (
    <ReactFlowProvider>
      <DiagramStoreProvider>
        <DiagramModelProvider {...props}>
          <RelatedCalculationProvider>
            <InterfacesProvider>
              <HiddenRelationshipsProvider>
                <FlowInner {...props} />
              </HiddenRelationshipsProvider>
            </InterfacesProvider>
          </RelatedCalculationProvider>
        </DiagramModelProvider>
      </DiagramStoreProvider>
    </ReactFlowProvider>
  );
}
