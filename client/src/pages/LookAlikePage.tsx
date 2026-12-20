import { useRoute } from "wouter";
import { useProject } from "@/hooks/use-projects";
import { LookAlikeView } from "@/components/alike/LookAlikeView";
import NotFound from "@/pages/not-found";

/** These look alike (an experiment): /project/:id/alike. */
export default function LookAlikePage() {
  const [, params] = useRoute("/project/:id/alike");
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
  return <LookAlikeView key={projectId} project={project} />;
}
