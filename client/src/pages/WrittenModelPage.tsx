import { useRoute } from "wouter";
import { useProject } from "@/hooks/use-projects";
import { WrittenModel } from "@/components/written/WrittenModel";
import NotFound from "@/pages/not-found";

/** A model written as sentences (an experiment): /project/:id/write. */
export default function WrittenModelPage() {
  const [, params] = useRoute("/project/:id/write");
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
  return <WrittenModel key={projectId} projectId={projectId} projectName={project.name} />;
}
