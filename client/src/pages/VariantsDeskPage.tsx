import { useRoute } from "wouter";
import { useProject } from "@/hooks/use-projects";
import { VariantsDesk } from "@/components/variants/VariantsDesk";
import NotFound from "@/pages/not-found";

/** The variants desk of a model (an experiment): /project/:id/variants. */
export default function VariantsDeskPage() {
  const [, params] = useRoute("/project/:id/variants");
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
  return <VariantsDesk key={projectId} projectId={projectId} projectName={project.name} />;
}
