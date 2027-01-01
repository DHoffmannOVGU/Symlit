import { useCallback, useRef, useState } from "react";
import { useReactFlow } from "@xyflow/react";
import { useDiagramStore, useDiagramStoreApi } from "../state/DiagramStoreProvider";
import { NODE_HEIGHT, NODE_WIDTH, nodeSize } from "../utils/node-size";
import { shownLines } from "@shared/interfaces";
import { movedTo } from "@shared/placement";
import { applyEdgeLayout } from "@shared/edge-route";
import { api } from "@shared/routes";
import { apiCall } from "@/lib/api-client";
import { useToast } from "@/hooks/use-toast";
import { canvasFitOptions } from "../utils/fit-options";

/** Auto layout, laying out the selection and aligning selected elements; all undoable. */
export function useLayoutActions(viewId: number) {
  const { toast } = useToast();
  const diagramStore = useDiagramStoreApi();
  const setNodes = useDiagramStore((state) => state.setNodes);
  const setEdges = useDiagramStore((state) => state.setEdges);
  const takeSnapshot = useDiagramStore((state) => state.takeSnapshot);
  const { fitView } = useReactFlow();
  // A dense diagram takes a few seconds: the button shows it, and a second click does not start another.
  const layoutRunning = useRef(false);
  const [isLayingOut, setIsLayingOut] = useState(false);

  /**
   * Auto layout: the server places the elements and routes the relationships
   * in right angles (server/services/magic-layout.ts). The open diagram is
   * sent as it is, with the sizes the elements are drawn at; the answer is
   * applied here, as one undoable change, and saved with the diagram.
   * Gives whether the diagram was laid out.
   */
  const autoLayout = useCallback(async (): Promise<boolean> => {
    const before = diagramStore.getState();
    if (before.nodes.length === 0 || layoutRunning.current) return false;
    layoutRunning.current = true;
    setIsLayingOut(true);
    try {
      const layout = await apiCall(api.flow.layout, {
        params: { viewId },
        body: {
          preview: {
            nodes: before.nodes.map((node) => ({
              id: node.id,
              type: node.type,
              position: movedTo(node, node.position),
              parentId: node.parentId ?? null,
              ...nodeSize(node),
              data: {
                ...(typeof node.data?.label === "string" ? { label: node.data.label } : {}),
                ...(typeof node.data?.typeId === "string" ? { typeId: node.data.typeId } : {}),
              },
            })),
            edges: before.edges.map((edge) => ({
              id: edge.id,
              source: edge.source,
              target: edge.target,
              // All of its data: the server knows which parts its label shows and keeps room for them.
              data: { ...edge.data, edgeType: edge.type ?? edge.data?.edgeType },
            })),
          },
        },
      });
      const positions = new Map(layout.nodes.map((node) => [node.id, node.position]));
      const routed = new Map(layout.edges.map((edge) => [edge.id, edge]));
      // The diagram may have changed while the server worked: apply to what is there now.
      const { nodes, edges } = diagramStore.getState();
      takeSnapshot();
      setNodes(nodes.map((node) => (positions.has(node.id) ? { ...node, position: positions.get(node.id)! } : node)));
      setEdges(edges.map((edge) => applyEdgeLayout(edge, routed.get(edge.id))));
      requestAnimationFrame(() => {
        fitView(canvasFitOptions(800, diagramStore.getState()));
      });
      return true;
    } catch (error) {
      toast({
        title: "Auto layout did not work",
        description: error instanceof Error ? error.message : "The diagram was not changed.",
        variant: "destructive",
      });
      return false;
    } finally {
      layoutRunning.current = false;
      setIsLayingOut(false);
    }
  }, [diagramStore, fitView, setEdges, setNodes, takeSnapshot, toast, viewId]);

  const layoutSelected = useCallback(
    async (direction: "TB" | "LR", selectedNodeIds: string[]) => {
      if (selectedNodeIds.length === 0) return;
      const { layoutSelectedNodesWithDagre } = await import("../utils/dagre-layout");
      const { nodes, edges, folding } = diagramStore.getState();
      takeSnapshot();
      setNodes(layoutSelectedNodesWithDagre(nodes, shownLines(edges, folding), selectedNodeIds, direction));
    },
    [diagramStore, setNodes, takeSnapshot],
  );

  /** Aligns the selected elements' centres on one vertical ("x") or horizontal ("y") line. */
  const centerSelected = useCallback(
    (axis: "x" | "y", selectedNodeIds: string[]) => {
      const ids = new Set(selectedNodeIds);
      const nodes = diagramStore.getState().nodes;
      const selected = nodes.filter((node) => ids.has(node.id));
      if (selected.length === 0) return;
      takeSnapshot();
      const size = (node: (typeof nodes)[number]) =>
        axis === "x" ? (node.width ?? NODE_WIDTH) : (node.height ?? NODE_HEIGHT);
      const center =
        selected.reduce((sum, node) => sum + node.position[axis] + size(node) / 2, 0) / selected.length;
      setNodes(
        nodes.map((node) =>
          ids.has(node.id) ? { ...node, position: { ...node.position, [axis]: center - size(node) / 2 } } : node,
        ),
      );
    },
    [diagramStore, setNodes, takeSnapshot],
  );

  return { autoLayout, isLayingOut, layoutSelected, centerSelected };
}
