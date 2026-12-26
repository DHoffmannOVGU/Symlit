import { useRoute } from "wouter";
import { useProject } from "@/hooks/use-projects";
import { GuessFirstView } from "@/components/guess/GuessFirstView";
import NotFound from "@/pages/not-found";

/** A guess before the model shows its number (an experiment): /project/:id/guess. */
export default function GuessFirstPage() {
  const [, params] = useRoute("/project/:id/guess");
  const projectId = Number(params?.id);
  const { data: project, isLoading } = useProject(projectId);
  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-muted-foreground" role="status">
        Loading…
      </div>
    );
  }
  if (!project || project.projectType !== "instance") return <NotFound />;
  return <GuessFirstView key={projectId} project={project} />;
}
