import { useRoute } from "wouter";
import { useProject } from "@/hooks/use-projects";
import { TalkView } from "@/components/talk/TalkView";
import NotFound from "@/pages/not-found";

/** The elements tell what a change does to them (an experiment): /project/:id/talk. */
export default function ElementsTalkPage() {
  const [, params] = useRoute("/project/:id/talk");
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
  return <TalkView key={projectId} project={project} />;
}
