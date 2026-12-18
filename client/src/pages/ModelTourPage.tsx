import { useRoute } from "wouter";
import { useProject } from "@/hooks/use-projects";
import { ModelTour } from "@/components/tour/ModelTour";
import NotFound from "@/pages/not-found";

/** A tour that a model drafts of itself (an experiment): /project/:id/tour. */
export default function ModelTourPage() {
  const [, params] = useRoute("/project/:id/tour");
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
  return <ModelTour key={projectId} project={project} />;
}
