import { useRoute } from "wouter";
import { useProject } from "@/hooks/use-projects";
import { ValueBreakdownView } from "@/components/breakdown/ValueBreakdownView";
import NotFound from "@/pages/not-found";

/** Where a calculated number comes from (an experiment): /project/:id/breakdown. */
export default function ValueBreakdownPage() {
  const [, params] = useRoute("/project/:id/breakdown");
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
  return <ValueBreakdownView key={projectId} project={project} />;
}
