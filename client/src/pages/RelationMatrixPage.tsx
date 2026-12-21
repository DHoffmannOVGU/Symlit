import { useRoute } from "wouter";
import { useProject } from "@/hooks/use-projects";
import { RelationMatrixView } from "@/components/matrix/RelationMatrixView";
import NotFound from "@/pages/not-found";

/** Who relates to whom (an experiment): /project/:id/matrix. */
export default function RelationMatrixPage() {
  const [, params] = useRoute("/project/:id/matrix");
  const projectId = Number(params?.id);
  const { data: project, isLoading } = useProject(projectId);
  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-muted-foreground" role="status">
        Loading…
      </div>
    );
  }
  if (!project) return <NotFound />;
  return <RelationMatrixView key={projectId} project={project} />;
}
