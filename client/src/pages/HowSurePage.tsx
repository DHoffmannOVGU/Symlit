import { useRoute } from "wouter";
import { useProject } from "@/hooks/use-projects";
import { HowSureView } from "@/components/sure/HowSureView";
import NotFound from "@/pages/not-found";

/** How sure is this number (an experiment): /project/:id/sure. */
export default function HowSurePage() {
  const [, params] = useRoute("/project/:id/sure");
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
  return <HowSureView key={projectId} project={project} />;
}
