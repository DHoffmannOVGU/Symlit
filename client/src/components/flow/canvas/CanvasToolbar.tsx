import { useCallback, useMemo } from "react";
import { emitTutorialSignal } from "@/lib/tutorial-signals";
import type { CustomEdgeData } from "../edges/CustomEdges";
import { useDiagramStore } from "../state/DiagramStoreProvider";
import { useDiagramModel } from "../state/DiagramModelProvider";
import { DiagramToolbar } from "./DiagramToolBar";
import { computeStraightenedEdge } from "./straightenEdge";
import type { DiagramCanvasPreferences } from "./useDiagramCanvasPreferences";

export interface CanvasToolbarProps {
  displayMode: "graph" | "table";
  onDisplayModeChange: (mode: "graph" | "table") => void;
  preferences: DiagramCanvasPreferences;
  selectedNodeIds: string[];
  canSavePattern: boolean;
  onSavePattern: () => void;
  /** Offered when one model element is selected. */
  onCompleteWithPattern?: () => void;
  /** Offered when the diagram holds copies of patterns. */
  onUpdateFromPattern?: () => void;
  /** Gives whether the diagram was laid out. */
  onAutoLayout: () => Promise<boolean>;
  isLayingOut: boolean;
  onLayoutSelected: (direction: "TB" | "LR", nodeIds: string[]) => void;
  onCenterSelected: (axis: "x" | "y", nodeIds: string[]) => void;
  onScreenshot: () => void;
  onValidate: () => void;
}

/** The canvas toolbar, wired to the open diagram. */
export function CanvasToolbar({
  displayMode,
  onDisplayModeChange,
  preferences,
  selectedNodeIds,
  canSavePattern,
  onSavePattern,
  onCompleteWithPattern,
  onUpdateFromPattern,
  onAutoLayout,
  isLayingOut,
  onLayoutSelected,
  onCenterSelected,
  onScreenshot,
  onValidate,
}: CanvasToolbarProps) {
  const { projectType } = useDiagramModel();
  const nodes = useDiagramStore((state) => state.nodes);
  const edges = useDiagramStore((state) => state.edges);
  const setEdges = useDiagramStore((state) => state.setEdges);
  const takeSnapshot = useDiagramStore((state) => state.takeSnapshot);
  const undo = useDiagramStore((state) => state.undo);
  const redo = useDiagramStore((state) => state.redo);
  const canUndo = useDiagramStore((state) => state.past.length > 0);
  const canRedo = useDiagramStore((state) => state.future.length > 0);
  const setHelpDialogOpen = useDiagramStore((state) => state.setHelpDialogOpen);

  const selectedEdge = useMemo(() => edges.find((edge) => edge.selected) ?? null, [edges]);
  const straightenSelectedEdge = useCallback(() => {
    if (!selectedEdge) return;
    const patch = computeStraightenedEdge(selectedEdge, nodes);
    if (!patch) return;
    takeSnapshot();
    setEdges((current) =>
      current.map((edge) =>
        edge.id === selectedEdge.id
          ? { ...edge, data: patch.data, sourceHandle: patch.sourceHandle, targetHandle: patch.targetHandle }
          : edge,
      ),
    );
  }, [nodes, selectedEdge, setEdges, takeSnapshot]);

  const {
    snapNodesEnabled,
    setSnapEnabled,
    showBackgroundDots,
    setShowBackgroundDots,
    alwaysShowAccent,
    setAlwaysShowAccent,
    showNodeDescriptions,
    setShowNodeDescriptions,
  } = preferences;
  return (
    <DiagramToolbar
      projectType={projectType}
      displayMode={displayMode}
      onDisplayModeChange={onDisplayModeChange}
      canUndo={canUndo}
      canRedo={canRedo}
      canStraightenEdge={Boolean(
        (selectedEdge?.data as CustomEdgeData | undefined)?.pathType === "straight",
      )}
      canLayoutSelection={selectedNodeIds.length > 1}
      canAutoLayout={nodes.length > 0}
      canSavePattern={canSavePattern}
      onSavePattern={onSavePattern}
      onCompleteWithPattern={onCompleteWithPattern}
      onUpdateFromPattern={onUpdateFromPattern}
      onUndo={undo}
      onRedo={redo}
      snapNodesEnabled={snapNodesEnabled}
      alwaysShowAccent={alwaysShowAccent}
      showBackgroundDots={showBackgroundDots}
      showNodeDescriptions={showNodeDescriptions}
      onAutoLayout={() => {
        void onAutoLayout().then((done) => {
          if (done) emitTutorialSignal("auto-layout");
        });
      }}
      isLayingOut={isLayingOut}
      onLayoutSelectedVertical={() => onLayoutSelected("TB", selectedNodeIds)}
      onLayoutSelectedHorizontal={() => onLayoutSelected("LR", selectedNodeIds)}
      onCenterSelectedVertical={() => onCenterSelected("x", selectedNodeIds)}
      onCenterSelectedHorizontal={() => onCenterSelected("y", selectedNodeIds)}
      onScreenshot={onScreenshot}
      onValidate={onValidate}
      onStraightenEdge={straightenSelectedEdge}
      onToggleSnap={() => setSnapEnabled((current) => !current)}
      onToggleAlwaysShowAccent={() => setAlwaysShowAccent((current) => !current)}
      onToggleBackgroundDots={() => setShowBackgroundDots((current) => !current)}
      onToggleNodeDescriptions={() => setShowNodeDescriptions((current) => !current)}
      autoSave={preferences.autoSave}
      onToggleAutoSave={() => preferences.setAutoSave((current) => !current)}
      onOpenHelp={() => setHelpDialogOpen(true)}
    />
  );
}
