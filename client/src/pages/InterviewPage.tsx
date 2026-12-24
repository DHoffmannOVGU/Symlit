import { useRoute } from "wouter";
import { useProject } from "@/hooks/use-projects";
import { Interview } from "@/components/interview/Interview";
import NotFound from "@/pages/not-found";

/** The model asks, the answers build it (an experiment): /project/:id/ask. */
export default function InterviewPage() {
  const [, params] = useRoute("/project/:id/ask");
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
  return <Interview key={projectId} projectId={projectId} projectName={project.name} />;
}
