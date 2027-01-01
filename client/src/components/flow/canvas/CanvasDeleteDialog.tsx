import { useQuery } from "@tanstack/react-query";
import { api } from "@shared/routes";
import { apiCall } from "@/lib/api-client";
import { deletedTypeConsequence } from "@/lib/type-usage";
import { DeleteConfirmDialog } from "../dialogs/DeleteConfirmDialog";
import { useDiagramModel } from "../state/DiagramModelProvider";
import { withFoldedInterfaces } from "@shared/interfaces";
import { useDiagramStore } from "../state/DiagramStoreProvider";

/**
 * Confirms deleting the elements the store has queued with `requestDelete`.
 * In a metamodel it says which models use the types (#491), once that is
 * known: deleting does not wait for it.
 */
export function CanvasDeleteDialog() {
  const pendingDelete = useDiagramStore((state) => state.pendingDelete);
  const cancelDelete = useDiagramStore((state) => state.cancelDelete);
  const confirmDelete = useDiagramStore((state) => state.confirmDelete);
  const { projectId, projectType, folding } = useDiagramModel();
  // The interfaces folded into a part go with it, and the dialog says so.
  const nodeIds = Array.from(withFoldedInterfaces(pendingDelete?.nodeIds ?? [], folding));
  const interfaces = nodeIds.length - (pendingDelete?.nodeIds.length ?? 0);
  const { data: usage } = useQuery({
    queryKey: [api.projects.typeUsage.path, projectId],
    queryFn: () => apiCall(api.projects.typeUsage, { params: { id: projectId } }),
    enabled: projectType === "metamodel" && (pendingDelete?.nodeIds.length ?? 0) > 0,
    // Models change in other tabs and diagrams: asked again for each deletion.
    staleTime: 0,
    gcTime: 0,
  });
  return (
    <DeleteConfirmDialog
      open={pendingDelete !== null}
      label={pendingDelete?.label}
      consequence={
        interfaces > 0
          ? `${interfaces === 1 ? "The interface" : `The ${interfaces} interfaces`} folded into it ${interfaces === 1 ? "is" : "are"} deleted too.`
          : pendingDelete && usage
            ? deletedTypeConsequence(pendingDelete.nodeIds, usage)
            : null
      }
      onOpenChange={(open) => {
        if (!open) cancelDelete();
      }}
      onConfirm={() => confirmDelete(nodeIds)}
    />
  );
}
