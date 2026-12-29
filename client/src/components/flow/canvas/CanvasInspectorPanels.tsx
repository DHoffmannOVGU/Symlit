import { useMemo } from "react";
import { lazyNamed, MountWhenOpened } from "@/lib/lazy";

// The panels load when first opened.
const NodeAttributePanel = lazyNamed(() => import("../panels/NodeAttributePanel"), "NodeAttributePanel");
const EdgeAttributePanel = lazyNamed(() => import("../panels/EdgeAttributePanel"), "EdgeAttributePanel");
import type { CustomEdgeData, NodeData } from "../types";
import { useDiagramStore } from "../state/DiagramStoreProvider";
import { useDiagramModel } from "../state/DiagramModelProvider";

export interface CanvasInspectorPanelsProps {
  onSaveNode: (nodeId: string, data: NodeData) => void;
  onDeleteNode: (nodeId: string) => void;
  onSaveEdge: (edgeId: string, data: CustomEdgeData) => void;
  onDeleteEdge: (edgeId: string) => void;
}

/** The attribute panels for the selected element or relationship. */
export function CanvasInspectorPanels({
  onSaveNode,
  onDeleteNode,
  onSaveEdge,
  onDeleteEdge,
}: CanvasInspectorPanelsProps) {
  const nodes = useDiagramStore((state) => state.nodes);
  const edges = useDiagramStore((state) => state.edges);
  const selectedNodeId = useDiagramStore((state) => state.selectedNodeId);
  const selectedEdgeId = useDiagramStore((state) => state.selectedEdgeId);
  const nodePanelOpen = useDiagramStore((state) => state.nodePanelOpen);
  const edgePanelOpen = useDiagramStore((state) => state.edgePanelOpen);
  const closeNodePanel = useDiagramStore((state) => state.closeNodePanel);
  const closeEdgePanel = useDiagramStore((state) => state.closeEdgePanel);
  const { availablePartDefs, availablePartDefNodes, availablePartDefEdges, configuredRelationTypes, parentMap, projectType, relationChoiceBetween } =
    useDiagramModel();

  const node = selectedNodeId ? (nodes.find((n) => n.id === selectedNodeId) ?? null) : null;
  const edge = selectedEdgeId ? (edges.find((e) => e.id === selectedEdgeId) ?? null) : null;

  // What the metamodel lets the selected relationship be.
  const edgeSource = edge ? nodes.find((candidate) => candidate.id === edge.source) : undefined;
  const edgeTarget = edge ? nodes.find((candidate) => candidate.id === edge.target) : undefined;
  const edgeChoice = useMemo(() => relationChoiceBetween(edgeSource, edgeTarget), [edgeSource, edgeTarget, relationChoiceBetween]);

  // The type the selected element is an instance of, for inherited attributes.
  const parentNodes = useMemo(() => {
    const typeId = (node?.data as NodeData | undefined)?.typeId;
    if (!typeId) return [];
    const parent =
      availablePartDefNodes.find((candidate) => candidate.id === typeId) ||
      nodes.find((candidate) => candidate.id === typeId);
    return parent ? [parent] : [];
  }, [node, nodes, availablePartDefNodes]);

  return (
    <>
      <MountWhenOpened open={nodePanelOpen && !!node}>
      {nodePanelOpen && node ? (
        <NodeAttributePanel
          key={node.id}
          node={node}
          open={nodePanelOpen}
          onClose={closeNodePanel}
          onSave={onSaveNode}
          onDelete={onDeleteNode}
          availablePartDefs={availablePartDefs}
          availablePartDefNodes={availablePartDefNodes}
          typeParentMap={parentMap}
          availablePartDefEdges={availablePartDefEdges}
          allNodes={nodes}
          allEdges={edges}
          parentNodes={parentNodes}
        />
      ) : null}
      </MountWhenOpened>

      <MountWhenOpened open={edgePanelOpen && !!edge}>
      {edgePanelOpen && edge ? (
        <EdgeAttributePanel
          key={edge.id}
          edge={edge}
          nodes={nodes}
          isOpen={edgePanelOpen}
          onClose={closeEdgePanel}
          onSave={onSaveEdge}
          onDelete={onDeleteEdge}
          allowedEdgeTypes={configuredRelationTypes}
          isModel={projectType === "instance"}
          choice={edgeChoice}
        />
      ) : null}
      </MountWhenOpened>
    </>
  );
}
