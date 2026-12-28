import type { ProjectType } from "@shared/schema";
import { type MouseEvent } from "react";
import { Link, useRoute } from "wouter";
import { Button } from "@/components/ui/button";
import { Home } from "lucide-react";
import { Table2 as TableIcon, SquareDashed as BalanceIcon, List as ListIcon } from "lucide-react";
import { Download as DownloadIcon, ListChecks as ListChecksIcon, Shapes as DifferentIcon, Sparkles as SparklesIcon } from "lucide-react";
import { dispatchDiagramEvent } from "@/lib/diagram-events";
import { Separator } from "@/components/ui/separator";
import { SidebarFooter, SidebarMenu, SidebarMenuItem, SidebarMenuButton } from "@/components/ui/sidebar";
import { AI_ASSISTANT_ENABLED } from "@/lib/feature-flags";
import { supportsModelRules } from "@/components/flow/rules/model-rules";
import { ThemeSwitch } from "@/components/theme/ThemeSwitch";

export interface SidebarFooterActionsProps {
  projectType: ProjectType | undefined;
  currentViewId: number | undefined;
  canEditMetamodels: boolean;
  canSeeModelRules: boolean;
  setExportDialogOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setSheetsDialogOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setBalanceDialogOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setListsDialogOpen: React.Dispatch<React.SetStateAction<boolean>>;
  handleLinkClick: (event?: MouseEvent, href?: string) => void;
}

export function SidebarFooterActions({
  projectType,
  currentViewId,
  canEditMetamodels,
  canSeeModelRules,
  setExportDialogOpen,
  setSheetsDialogOpen,
  setBalanceDialogOpen,
  setListsDialogOpen,
  handleLinkClick,
}: SidebarFooterActionsProps) {
  // The page that compares three elements; the project's id is the address' (/project/<id>/…).
  const [, onProject] = useRoute("/project/:id");
  const [, inProject] = useRoute("/project/:id/*");
  const projectId = onProject?.id ?? inProject?.id;
  const differentHref = projectId ? `/project/${projectId}/different` : null;
  return (
    <SidebarFooter className="px-3 py-2 border-t border-fg/10 bg-sidebar gap-1">
              <Separator className="bg-fg/10" />
              {AI_ASSISTANT_ENABLED &&
              projectType === "metamodel" &&
              currentViewId &&
              canEditMetamodels ? (
                <Button
                  variant="ghost"
                  className="h-8 w-full justify-start text-fg/70 hover:text-fg hover:bg-fg/10"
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
                  className="h-8 w-full justify-start text-fg/70 hover:text-fg hover:bg-fg/10"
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
              <Button
                variant="ghost"
                className="h-8 w-full justify-start text-fg/70 hover:text-fg hover:bg-fg/10"
                onClick={() => setSheetsDialogOpen(true)}
                data-testid="button-sheets"
              >
                <TableIcon className="w-4 h-4 mr-2" />
                Sheets
              </Button>
              {projectType === "instance" ? (
                <Button
                  variant="ghost"
                  className="h-8 w-full justify-start text-fg/70 hover:text-fg hover:bg-fg/10"
                  onClick={() => setBalanceDialogOpen(true)}
                  data-testid="button-balance-spaces"
                >
                  <BalanceIcon className="w-4 h-4 mr-2" />
                  Balance spaces
                </Button>
              ) : (
                <Button
                  variant="ghost"
                  className="h-8 w-full justify-start text-fg/70 hover:text-fg hover:bg-fg/10"
                  onClick={() => setListsDialogOpen(true)}
                  data-testid="button-value-lists"
                >
                  <ListIcon className="w-4 h-4 mr-2" />
                  Lists
                </Button>
              )}
              <Button
                variant="ghost"
                className="h-8 w-full justify-start text-fg/70 hover:text-fg hover:bg-fg/10"
                onClick={() => setExportDialogOpen(true)}
                data-testid="button-export-project"
              >
                <DownloadIcon className="w-4 h-4 mr-2" />
                Export project
              </Button>
              {/* An experiment. Here and not in the diagram toolbar, which is full. */}
              {projectType === "instance" && differentHref ? (
                <Button asChild variant="ghost" className="h-8 w-full justify-start text-fg/70 hover:text-fg hover:bg-fg/10">
                  <Link
                    href={differentHref}
                    onClick={(event) => handleLinkClick(event, differentHref)}
                    title="Compare three elements at a time, and find out what the model does not say about them (an experiment)"
                    data-testid="button-open-different"
                  >
                    <DifferentIcon className="w-4 h-4 mr-2" />
                    Which one is different?
                  </Link>
                </Button>
              ) : null}
              <Separator className="bg-fg/10" />
              <SidebarMenu className="flex-row items-center gap-2">
                <SidebarMenuItem className="min-w-0 flex-1">
                  <SidebarMenuButton
                    asChild
                    className="w-full justify-start text-fg/60 hover:text-fg hover:bg-fg/5 gap-2 h-8"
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
                <ThemeSwitch compact />
              </SidebarMenu>
            </SidebarFooter>
  );
}
