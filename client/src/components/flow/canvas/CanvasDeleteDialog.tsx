import { useQuery } from "@tanstack/react-query";
import { api } from "@shared/routes";
import { apiCall } from "@/lib/api-client";
import { deletedTypeConsequence } from "@/lib/type-usage";
import { DeleteConfirmDialog } from "../dialogs/DeleteConfirmDialog";
import { useDiagramModel } from "../state/DiagramModelProvider";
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
  const { projectId, projectType } = useDiagramModel();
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
      consequence={pendingDelete && usage ? deletedTypeConsequence(pendingDelete.nodeIds, usage) : null}
      onOpenChange={(open) => {
        if (!open) cancelDelete();
      }}
      onConfirm={confirmDelete}
    />
  );
}
