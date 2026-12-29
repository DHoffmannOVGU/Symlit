import { useRoute } from "wouter";
import { useProject } from "@/hooks/use-projects";
import { OddOneOut } from "@/components/odd-one-out/OddOneOut";
import NotFound from "@/pages/not-found";

/** Which one is different? (an experiment): /project/:id/different. */
export default function OddOneOutPage() {
  const [, params] = useRoute("/project/:id/different");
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
  return <OddOneOut key={projectId} projectId={projectId} projectName={project.name} />;
}
