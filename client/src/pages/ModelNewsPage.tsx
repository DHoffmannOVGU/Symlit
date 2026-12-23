import { useRoute } from "wouter";
import { useProject } from "@/hooks/use-projects";
import { FrontPage } from "@/components/news/FrontPage";
import NotFound from "@/pages/not-found";

/** The model's front page (an experiment): /project/:id/news. */
export default function ModelNewsPage() {
  const [, params] = useRoute("/project/:id/news");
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
  return <FrontPage key={projectId} project={project} />;
}
