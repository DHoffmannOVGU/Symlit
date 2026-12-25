import { ScrollingTabsContent } from "./ScrollingTabsContent";
import type { FlowQuery, NodeMeta, ReferencedViewGroup } from "./types";
import type { ProjectType } from "@shared/schema";
import type { View } from "@shared/schema";
import type { PatternListing } from "@shared/routes";
import type { UseQueryResult } from "@tanstack/react-query";
import { type SidebarViewNodeListArgs } from "./SidebarViewNodeList";
import { type MouseEvent } from "react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Plus } from "lucide-react";
import type { FlowNode } from "@shared/schema";
import { dispatchDiagramEvent } from "@/lib/diagram-events";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
} from "@/components/ui/sidebar";
import { SidebarViewList } from "./SidebarViewList";
import { SidebarPatternPalette } from "./SidebarPatternPalette";

export interface SidebarTabsContentProps {
  projectType: ProjectType | undefined;
  views: View[];
  orderedViews: View[];
  currentViewId: number | undefined;
  flowByViewId: Map<number, FlowQuery>;
  getNodeMeta: (node: FlowNode) => NodeMeta;
  renderViewNodeList: (args: SidebarViewNodeListArgs) => React.JSX.Element;
  onCreateView: () => void;
  projectId: number;
  patternsQuery: UseQueryResult<PatternListing[]>;
  setEditingView: React.Dispatch<React.SetStateAction<View | null>>;
  handleLinkClick: (event?: MouseEvent, href?: string) => void;
  renderReferencedNodePalette: () => React.JSX.Element;
  hasReferencedMetamodels: boolean;
  includeReferencedMetamodelViews: boolean;
  setIncludeReferencedMetamodelViews: React.Dispatch<React.SetStateAction<boolean>>;
  referencedViews: ReferencedViewGroup[];
  referencedFlowByViewId: Map<number, FlowQuery>;
  renderMetamodelCreatePalette: () => React.JSX.Element;
  /**
   * The open diagram is one of this metamodel's patterns: it is drawn as a
   * model of the metamodel, so "Add elements" offers its types as elements.
   */
  editingMetamodelPattern?: boolean;
  /** The diagrams of the projects linked to this model. */
  linkedProjectList?: React.ReactNode;
  onCreatePattern?: (pattern: { name: string; description?: string }) => Promise<void>;
}

export function SidebarTabsContent({
  projectType,
  views,
  orderedViews,
  currentViewId,
  flowByViewId,
  getNodeMeta,
  renderViewNodeList,
  onCreateView,
  projectId,
  patternsQuery,
  setEditingView,
  handleLinkClick,
  renderReferencedNodePalette,
  hasReferencedMetamodels,
  includeReferencedMetamodelViews,
  setIncludeReferencedMetamodelViews,
  referencedViews,
  referencedFlowByViewId,
  renderMetamodelCreatePalette,
  editingMetamodelPattern = false,
  linkedProjectList,
  onCreatePattern,
}: SidebarTabsContentProps) {
  // Patterns go into diagrams of models; not into patterns or metamodel diagrams.
  const isModelDiagram = !!currentViewId && views.some((view) => view.id === currentViewId);
  const canInsertPattern = projectType === "instance" && isModelDiagram;
  const insertHint =
    projectType === "metamodel"
      ? "Inserted in models that use this metamodel"
      : currentViewId && !isModelDiagram
        ? "Open a diagram (not a pattern) to insert"
        : "Open a diagram to insert";
  const patternPalette = (
    <SidebarPatternPalette
      projectId={projectId}
      currentViewId={currentViewId}
      canInsert={canInsertPattern}
      insertHint={insertHint}
      patterns={(patternsQuery.data ?? []).map((pattern) => ({
        id: pattern.id,
        name: pattern.name,
        description: pattern.description,
        // Patterns of referenced metamodels can only be inserted.
        from: pattern.ownedByProject ? undefined : pattern.projectName,
        elementLabels: pattern.elementLabels,
        asksForName: pattern.asksForName,
        slotLabels: pattern.slots.map((slot) => slot.label),
      }))}
      isLoading={patternsQuery.isLoading}
      isError={patternsQuery.isError}
      onInsertPattern={(patternId, viewId) =>
        dispatchDiagramEvent("insert-pattern-into-view", {
          patternId,
          viewId,
        })
      }
      onConfigurePattern={(pattern) => {
        const fullPattern = (patternsQuery.data ?? []).find(
          (candidate) => candidate.id === pattern.id,
        );
        if (fullPattern) setEditingView(fullPattern);
      }}
      onCreatePattern={onCreatePattern}
      onNavigate={handleLinkClick}
    />
  );
  return (
    <SidebarContent className="bg-sidebar">
              {projectType === "instance" ? (
                <Tabs
                  // Keyed so the selected tab resets when switching between an
                  // instance model and a metamodel (their tab values differ).
                  key={`instance-${projectId}`}
                  defaultValue="metamodels"
                  className="flex h-full flex-col px-2 pt-3"
                >
                  <TabsList
                    className={cn(
                      "grid w-full bg-muted p-1 text-muted-foreground",
                      "grid-cols-2",
                    )}
                  >
                    <TabsTrigger
                      value="metamodels"
                      className="text-xs font-semibold data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-sm"
                    >
                      Add elements
                    </TabsTrigger>
                    <TabsTrigger
                      value="diagrams"
                      className="text-xs font-semibold data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-sm"
                    >
                      Diagrams
                    </TabsTrigger>
                  </TabsList>
    
                  <ScrollingTabsContent
                    value="diagrams"
                    className="mt-3 flex-1 space-y-3 overflow-y-auto pr-1"
                  >
                    <SidebarViewList
                      views={views}
                      orderedViews={orderedViews}
                      currentViewId={currentViewId}
                      flowByViewId={flowByViewId}
                      getNodeLabel={(node) => getNodeMeta(node).label}
                      renderViewNodeList={renderViewNodeList}
                      onCreateView={onCreateView}
                    />

                    {linkedProjectList}
    
                    {patternPalette}
                  </ScrollingTabsContent>
    
                  <ScrollingTabsContent
                    value="metamodels"
                    className="mt-3 flex-1 space-y-3 overflow-y-auto pr-1"
                  >
                    {renderReferencedNodePalette()}
                  </ScrollingTabsContent>
                </Tabs>
              ) : (
                <Tabs
                  key={`metamodel-${projectId}`}
                  defaultValue="node-types"
                  className="flex h-full flex-col px-2 pt-3"
                >
                  <TabsList
                    className={cn(
                      "grid w-full bg-muted p-1 text-muted-foreground",
                      "grid-cols-2",
                    )}
                  >
                    <TabsTrigger
                      value="node-types"
                      className="text-xs font-semibold data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-sm"
                    >
                      Add elements
                    </TabsTrigger>
                    <TabsTrigger
                      value="diagrams"
                      className="text-xs font-semibold data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-sm"
                    >
                      Diagrams
                    </TabsTrigger>
                  </TabsList>
    
                  <ScrollingTabsContent
                    value="diagrams"
                    className="mt-3 flex-1 overflow-y-auto pr-1"
                  >
                    <SidebarGroup>
                      <SidebarGroupContent>
                        {hasReferencedMetamodels && (
                          <div className="mb-3 px-1">
                            <label className="flex items-center gap-2 rounded-lg border border-fg/10 bg-fg/5 px-3 py-2 text-xs text-fg/75">
                              <Checkbox
                                checked={includeReferencedMetamodelViews}
                                onCheckedChange={(checked) =>
                                  setIncludeReferencedMetamodelViews(checked === true)
                                }
                              />
                              <span>Include referenced metamodel diagrams</span>
                            </label>
                          </div>
                        )}
                        <SidebarMenu>
                          {views.length === 0 ? (
                            <div className="px-4 py-8 text-center text-fg/60 text-xs italic">
                              No diagrams yet.
                            </div>
                          ) : (
                            orderedViews.map((view) => {
                              const flowQuery = flowByViewId.get(view.id);
                              const nodes = (
                                (flowQuery?.data?.nodes ?? []) as FlowNode[]
                              )
                                .slice()
                                .sort((a, b) =>
                                  getNodeMeta(a).label.localeCompare(
                                    getNodeMeta(b).label,
                                  ),
                                );
                              return renderViewNodeList({
                                view,
                                nodes,
                                flowState: flowQuery,
                                isCurrentView: view.id === currentViewId,
                                isReadOnly: false,
                              });
                            })
                          )}
    
                          {hasReferencedMetamodels && includeReferencedMetamodelViews &&
                            // While a pattern is open the metamodel's own types are offered as
                            // elements; its own diagrams are listed above already.
                            referencedViews.filter(({ project }) => project.id !== projectId).map(
                              ({ project, views, isLoading, isError }) => (
                                <div key={project.id} className="mt-3 mb-2">
                                  <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-fg/60">
                                    {project.name}
                                  </div>
                                  {isLoading && (
                                    <SidebarMenuItem>
                                      <SidebarMenuButton
                                        asChild
                                        className="text-fg/60"
                                      >
                                        <span>Loading referenced views...</span>
                                      </SidebarMenuButton>
                                    </SidebarMenuItem>
                                  )}
                                  {isError && (
                                    <SidebarMenuItem>
                                      <SidebarMenuButton
                                        asChild
                                        className="text-red-300"
                                      >
                                        <span>Failed to load referenced diagrams</span>
                                      </SidebarMenuButton>
                                    </SidebarMenuItem>
                                  )}
                                  {!isLoading && !isError && views.length === 0 && (
                                    <SidebarMenuItem>
                                      <SidebarMenuButton
                                        asChild
                                        className="text-fg/60"
                                      >
                                        <span>No diagrams available</span>
                                      </SidebarMenuButton>
                                    </SidebarMenuItem>
                                  )}
                                  {!isLoading &&
                                    !isError &&
                                    views.map((view) => {
                                      const flowQuery = referencedFlowByViewId.get(
                                        view.id,
                                      );
                                      const nodes = (
                                        (flowQuery?.data?.nodes ?? []) as FlowNode[]
                                      )
                                        .slice()
                                        .sort((a, b) =>
                                          getNodeMeta(a).label.localeCompare(
                                            getNodeMeta(b).label,
                                          ),
                                        );
                                      return renderViewNodeList({
                                        view,
                                        nodes,
                                        flowState: flowQuery,
                                        isCurrentView: false,
                                        isReadOnly: true,
                                        sourceLabel: project.description
                                          ? `${project.description}`
                                          : undefined,
                                        insertMode: "insert-reference",
                                        showReadOnlyBadge: false,
                                      });
                                    })}
                                </div>
                              ),
                            )}
                        </SidebarMenu>
                        <div className="px-2 pt-3">
                          <Button
                            variant="ghost"
                            className="w-full justify-center gap-2 rounded-md border border-fg/10 bg-fg/5 text-fg/75 hover:bg-fg/10 hover:text-fg"
                            onClick={onCreateView}
                            data-testid="button-create-view-sidebar"
                          >
                            <Plus className="w-4 h-4" />
                            Create view
                          </Button>
                        </div>
                      </SidebarGroupContent>
                    </SidebarGroup>
                    {patternPalette}
                  </ScrollingTabsContent>
    
                  <ScrollingTabsContent
                    value="node-types"
                    className="mt-3 flex-1 overflow-y-auto pr-1"
                  >
                    <SidebarGroup>
                      <SidebarGroupContent>
                        {editingMetamodelPattern
                          ? renderReferencedNodePalette()
                          : renderMetamodelCreatePalette()}
                      </SidebarGroupContent>
                    </SidebarGroup>
                  </ScrollingTabsContent>
                </Tabs>
              )}
            </SidebarContent>
  );
}
