import { useMemo, type MouseEvent } from "react";
import { useQueries } from "@tanstack/react-query";
import { Link } from "wouter";
import { Link2 } from "lucide-react";
import { api } from "@shared/routes";
import type { FlowNode, Project } from "@shared/schema";
import { SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarMenu } from "@/components/ui/sidebar";
import { apiCall } from "@/lib/api-client";
import type { SidebarViewNodeListArgs } from "./SidebarViewNodeList";

interface LinkedProjectListProps {
  projects: Project[];
  expandedViews: Set<number>;
  getNodeLabel: (node: FlowNode) => string;
  renderViewNodeList: (args: SidebarViewNodeListArgs) => React.JSX.Element;
  handleLinkClick: (event?: MouseEvent, href?: string) => void;
}

/**
 * The projects linked to the open model, with their diagrams: each opens in
 * its own project, and its elements can be placed in the open diagram.
 */
export function LinkedProjectList({ projects, expandedViews, getNodeLabel, renderViewNodeList, handleLinkClick }: LinkedProjectListProps) {
  const viewQueries = useQueries({
    queries: projects.map((project) => ({
      queryKey: [api.views.list.path, project.id],
      queryFn: async () => apiCall(api.views.list, { params: { projectId: project.id } }),
      staleTime: 30_000,
    })),
  });
  const entries = projects.map((project, index) => ({ project, views: viewQueries[index].data ?? [], isError: viewQueries[index].isError }));
  const views = entries.flatMap((entry) => entry.views);
  const flowQueries = useQueries({
    queries: views.map((view) => ({
      queryKey: [api.flow.get.path, view.id],
      queryFn: async () => apiCall(api.flow.get, { params: { viewId: view.id }, allowNotFound: true }),
      enabled: expandedViews.has(view.id),
      staleTime: 30_000,
    })),
  });
  const flowOf = useMemo(() => new Map(views.map((view, index) => [view.id, flowQueries[index]])), [flowQueries, views]);

  return (
    <SidebarGroup data-testid="linked-projects">
      <SidebarGroupLabel className="text-fg/60">Linked projects</SidebarGroupLabel>
      <SidebarGroupContent className="space-y-3">
        {entries.map(({ project, views, isError }) => (
          <div key={project.id} data-testid={`linked-project-${project.id}`}>
            <Link
              href={`/project/${project.id}`}
              onClick={(event) => handleLinkClick(event, `/project/${project.id}`)}
              className="flex items-center gap-2 rounded-md px-2 py-1 text-xs font-semibold text-fg/75 hover:bg-fg/5 hover:text-fg"
            >
              <Link2 className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{project.name}</span>
            </Link>
            {isError && <p className="px-2 text-xs text-red-300">Its diagrams could not be loaded.</p>}
            <SidebarMenu>
              {views.map((view) => {
                const flow = flowOf.get(view.id);
                return renderViewNodeList({
                  view,
                  nodes: ((flow?.data?.nodes ?? []) as FlowNode[]).slice().sort((a, b) => getNodeLabel(a).localeCompare(getNodeLabel(b))),
                  flowState: flow,
                  isCurrentView: false,
                  isReadOnly: true,
                  openInProject: project.id,
                  insertMode: "insert-reference",
                });
              })}
            </SidebarMenu>
          </div>
        ))}
      </SidebarGroupContent>
    </SidebarGroup>
  );
}
