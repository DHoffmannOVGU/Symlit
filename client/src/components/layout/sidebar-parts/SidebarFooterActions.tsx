import type { ProjectType } from "@shared/schema";
import { type MouseEvent } from "react";
import { Link, useRoute } from "wouter";
import { Button } from "@/components/ui/button";
import { Home, Rotate3d } from "lucide-react";
import { Download as DownloadIcon, ListChecks as ListChecksIcon, Sparkles as SparklesIcon } from "lucide-react";
import { dispatchDiagramEvent } from "@/lib/diagram-events";
import { Separator } from "@/components/ui/separator";
import { SidebarFooter, SidebarMenu, SidebarMenuItem, SidebarMenuButton } from "@/components/ui/sidebar";
import { AI_ASSISTANT_ENABLED } from "@/lib/feature-flags";
import { supportsModelRules } from "@/components/flow/rules/model-rules";
import { cn } from "@/lib/utils";

export interface SidebarFooterActionsProps {
  projectId: number;
  projectType: ProjectType | undefined;
  currentViewId: number | undefined;
  canEditMetamodels: boolean;
  canSeeModelRules: boolean;
  setExportDialogOpen: React.Dispatch<React.SetStateAction<boolean>>;
  handleLinkClick: (event?: MouseEvent, href?: string) => void;
}

export function SidebarFooterActions({
  projectId,
  projectType,
  currentViewId,
  canEditMetamodels,
  canSeeModelRules,
  setExportDialogOpen,
  handleLinkClick,
}: SidebarFooterActionsProps) {
  const [isSpaceView] = useRoute("/project/:id/3d");
  // From a diagram, the 3D view knows where to go back to.
  const spaceHref = `/project/${projectId}/3d${currentViewId ? `?from=${currentViewId}` : ""}`;
  return (
    <SidebarFooter className="px-3 py-2 border-t border-white/10 bg-[#1e293b] gap-1">
              <Separator className="bg-white/10" />
              {AI_ASSISTANT_ENABLED &&
              projectType === "metamodel" &&
              currentViewId &&
              canEditMetamodels ? (
                <Button
                  variant="ghost"
                  className="h-8 w-full justify-start text-white/70 hover:text-white hover:bg-white/10"
                  onClick={() => dispatchDiagramEvent("metamodel-ai-assistant-toggle-request", { viewId: currentViewId })}
                  data-testid="button-ai-model-assistant"
                >
                  <SparklesIcon className="w-4 h-4 mr-2" />
                  AI Model Assistant
                </Button>
              ) : null}
              {supportsModelRules(projectType) &&
              currentViewId &&
              canSeeModelRules ? (
                <Button
                  variant="ghost"
                  className="h-8 w-full justify-start text-white/70 hover:text-white hover:bg-white/10"
                  onClick={() =>
                    dispatchDiagramEvent("model-rules-toggle-request", {
                      viewId: currentViewId,
                    })
                  }
                  data-testid="button-model-rules"
                >
                  <ListChecksIcon className="w-4 h-4 mr-2" />
                  Model rules
                </Button>
              ) : null}
              {/* An experiment. It is here and not in the diagram toolbar: that one is full (one more button wraps it over the canvas). */}
              <Button
                asChild
                variant="ghost"
                className={cn(
                  "h-8 w-full justify-start text-white/70 hover:text-white hover:bg-white/10",
                  isSpaceView && "bg-white/10 text-white",
                )}
              >
                <Link
                  href={spaceHref}
                  onClick={(event) => {
                    // Already there: stay, and keep the diagram it was opened from.
                    if (isSpaceView) event.preventDefault();
                    else handleLinkClick(event, spaceHref);
                  }}
                  aria-current={isSpaceView ? "page" : undefined}
                  title="All diagrams of this project and of its metamodels, in 3D (an experiment)"
                  data-testid="button-open-3d"
                >
                  <Rotate3d className="w-4 h-4 mr-2" />
                  3D view
                </Link>
              </Button>
              <Button
                variant="ghost"
                className="h-8 w-full justify-start text-white/70 hover:text-white hover:bg-white/10"
                onClick={() => setExportDialogOpen(true)}
                data-testid="button-export-project"
              >
                <DownloadIcon className="w-4 h-4 mr-2" />
                Export Project
              </Button>
              <Separator className="bg-white/10" />
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    asChild
                    className="w-full justify-start text-white/60 hover:text-white hover:bg-white/5 gap-2 h-8"
                  >
                    <Link
                      href="/projects"
                      onClick={(event) => handleLinkClick(event, "/projects")}
                    >
                      <Home className="w-4 h-4" />
                      <span className="font-medium">All projects</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarFooter>
  );
}
