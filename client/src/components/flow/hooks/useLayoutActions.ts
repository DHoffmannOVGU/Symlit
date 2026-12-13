import { useCallback } from "react";
import { useReactFlow } from "@xyflow/react";
import { useDiagramStore, useDiagramStoreApi } from "../state/DiagramStoreProvider";
import { NODE_HEIGHT, NODE_WIDTH, nodeSize } from "../utils/node-size";
import { api } from "@shared/routes";
import { apiCall } from "@/lib/api-client";
import { useToast } from "@/hooks/use-toast";
import { canvasFitOptions } from "../utils/fit-options";

/** Auto Layout, Magic layout, laying out the selection and aligning selected elements; all undoable. */
export function useLayoutActions(viewId: number) {
  const { toast } = useToast();
  const diagramStore = useDiagramStoreApi();
  const setNodes = useDiagramStore((state) => state.setNodes);
  const setEdges = useDiagramStore((state) => state.setEdges);
  const takeSnapshot = useDiagramStore((state) => state.takeSnapshot);
  const { fitView } = useReactFlow();

  const autoLayout = useCallback(async () => {
    if (diagramStore.getState().nodes.length === 0) return;
    // The layout engine (dagre) loads on first use.
    const { getAutoLayout } = await import("../utils/autolayout");
    const { nodes, edges } = diagramStore.getState();
    takeSnapshot();
    const result = getAutoLayout(nodes, edges);
    setNodes(result.nodes);
    setEdges(result.edges);
    // Fit after the new positions have rendered.
    requestAnimationFrame(() => {
      fitView(canvasFitOptions(800));
    });
  }, [diagramStore, fitView, setEdges, setNodes, takeSnapshot]);

  /**
   * Magic layout: the server places the elements and routes the relationships
   * in right angles (server/services/magic-layout.ts). The open diagram is
   * sent as it is, with the sizes the elements are drawn at; the answer is
   * applied here, as one undoable change, and saved with the diagram.
   */
  const magicLayout = useCallback(async () => {
    const before = diagramStore.getState();
    if (before.nodes.length === 0) return;
    try {
      const layout = await apiCall(api.flow.layout, {
        params: { viewId },
        body: {
          preview: {
            nodes: before.nodes.map((node) => ({
              id: node.id,
              type: node.type,
              position: node.position,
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
              edgeType: edge.type ?? edge.data?.edgeType,
              data: { label: edge.data?.label, multiplicity: edge.data?.multiplicity },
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
      setEdges(
        edges.map((edge) => {
          const next = routed.get(edge.id);
          if (!next || !edge.data) return edge;
          return {
            ...edge,
            sourceHandle: next.sourceHandle,
            targetHandle: next.targetHandle,
            // Right-angled also once an element is moved and the route no longer applies.
            data: {
              ...edge.data,
              pathType: "smoothstep" as const,
              sourceAnchor: next.sourceAnchor,
              targetAnchor: next.targetAnchor,
              route: next.route,
            },
          };
        }),
      );
      requestAnimationFrame(() => {
        fitView(canvasFitOptions(800, diagramStore.getState()));
      });
    } catch (error) {
      toast({
        title: "Magic layout did not work",
        description: error instanceof Error ? error.message : "The diagram was not changed.",
        variant: "destructive",
      });
    }
  }, [diagramStore, fitView, setEdges, setNodes, takeSnapshot, toast, viewId]);

  const layoutSelected = useCallback(
    async (direction: "TB" | "LR", selectedNodeIds: string[]) => {
      if (selectedNodeIds.length === 0) return;
      const { layoutSelectedNodesWithDagre } = await import("../utils/dagre-layout");
      const { nodes, edges } = diagramStore.getState();
      takeSnapshot();
      setNodes(layoutSelectedNodesWithDagre(nodes, edges, selectedNodeIds, direction));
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

  return { autoLayout, magicLayout, layoutSelected, centerSelected };
}
