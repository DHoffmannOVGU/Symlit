import { useRoute } from "wouter";
import { LineUpView } from "@/components/lineup/LineUpView";
import { useProject } from "@/hooks/use-projects";
import NotFound from "@/pages/not-found";

/** A model's elements lined up by a date or a number (an experiment): /project/:id/line-up. */
export default function LineUpPage() {
  const [, params] = useRoute("/project/:id/line-up");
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
  return <LineUpView key={projectId} project={project} />;
}
