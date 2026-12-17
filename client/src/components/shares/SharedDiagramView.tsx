import { ReactFlowProvider } from "@xyflow/react";
import { useQuery } from "@tanstack/react-query";
import { Eye } from "lucide-react";
import type { ProjectType } from "@shared/schema";
import { api, buildUrl } from "@shared/routes";
import { DisplayOnlyDiagram } from "@/components/timeline/TimelinePreviewCanvas";
import { DiagramModelProvider } from "@/components/flow/state/DiagramModelProvider";
import { DiagramStoreProvider } from "@/components/flow/state/DiagramStoreProvider";

export interface SharedDiagramViewProps {
  token: string;
  projectId: number;
  projectType: ProjectType;
  viewId: number;
  viewName: string;
  referencedMetamodels: Array<{ id: number; name: string }>;
}

function SharedDiagramInner({ token, viewId, viewName }: SharedDiagramViewProps) {
  const flow = useQuery({
    queryKey: [api.shares.flow.path, token, viewId],
    queryFn: async () => {
      const response = await fetch(buildUrl(api.shares.flow.path, { token, viewId }), { credentials: "include" });
      if (!response.ok) throw new Error(`The diagram could not be loaded (${response.status}).`);
      return response.json();
    },
    // The owner may be working on it: what the link shows follows along.
    refetchInterval: 30_000,
  });
  return (
    <DisplayOnlyDiagram
      data={flow.data}
      isLoading={flow.isLoading}
      isError={flow.isError}
      testId="shared-diagram"
      banner={
        <>
          <Eye className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">
            <span className="font-semibold">View only.</span> {viewName}: click an element to read its values.
          </span>
        </>
      }
      loadingText="Loading the diagram…"
      errorText="This diagram could not be loaded. Reload the page to try again."
      missingText="This diagram is not shared (anymore)."
      detailsNote="As shared by its owner. Open a copy to change it."
    />
  );
}

/**
 * A diagram of a project shared by a public link, as it is now: rendered as in
 * the editor (types, styles and symbols of its metamodels), but nothing can be
 * changed. The owner's later changes appear on their own.
 */
export function SharedDiagramView(props: SharedDiagramViewProps) {
  return (
    <ReactFlowProvider>
      <DiagramStoreProvider>
        <DiagramModelProvider
          viewId={props.viewId}
          projectId={props.projectId}
          projectType={props.projectType}
          referencedMetamodelIds={props.referencedMetamodels.map((metamodel) => metamodel.id)}
          referencedMetamodels={props.referencedMetamodels}
        >
          <SharedDiagramInner {...props} />
        </DiagramModelProvider>
      </DiagramStoreProvider>
    </ReactFlowProvider>
  );
}
