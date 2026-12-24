import { useCallback } from "react";
import { useToast } from "@/hooks/use-toast";
import { useDiagramStore } from "./DiagramStoreProvider";
import { useDiagramModel } from "./DiagramModelProvider";

/**
 * Selecting elements and opening their panels. Elements from referenced
 * and linked projects are read-only: they are selected, but their panel does not open.
 */
export function useElementSelection() {
  const { isExternalNode, linkedHomeOf } = useDiagramModel();
  const { toast } = useToast();
  const selectNode = useDiagramStore((state) => state.selectNode);
  const selectEdge = useDiagramStore((state) => state.selectEdge);
  const openNodePanelInStore = useDiagramStore((state) => state.openNodePanel);
  const openEdgePanel = useDiagramStore((state) => state.openEdgePanel);
  const closeNodePanel = useDiagramStore((state) => state.closeNodePanel);
  const closeEdgePanel = useDiagramStore((state) => state.closeEdgePanel);
  const setNodePanelOpen = useDiagramStore((state) => state.setNodePanelOpen);

  const openNodePanel = useCallback(
    (nodeId: string) => {
      if (isExternalNode(nodeId)) {
        selectNode(nodeId);
        setNodePanelOpen(false);
        const home = linkedHomeOf(nodeId);
        if (home) {
          toast({
            title: "Edited in another project",
            description: `This element belongs to "${home.name}", which is linked to this project. Change it there; the change shows here.`,
          });
          return;
        }
        toast({ title: "Read-only type", description: "Types from a referenced metamodel are edited in their own metamodel." });
        return;
      }
      openNodePanelInStore(nodeId);
    },
    [isExternalNode, linkedHomeOf, openNodePanelInStore, selectNode, setNodePanelOpen, toast],
  );

  return { selectNode, selectEdge, openNodePanel, openEdgePanel, closeNodePanel, closeEdgePanel };
}
