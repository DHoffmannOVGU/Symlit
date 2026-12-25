import type { NodeMeta, ViewDropTarget, InsertNodeOptions } from "./types";
import { type DragEvent, type MouseEvent } from "react";
import { Link } from "wouter";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Box, Settings2, ChevronRight, ArrowRight, Check, GripVertical } from "lucide-react";
import { ElementIcon } from "@/components/symbols/ElementIcon";
import type { FlowNode, View } from "@shared/schema";
import { Collapsible, CollapsibleContent } from "@/components/ui/collapsible";
import {
  SidebarMenuItem,
  SidebarMenuButton,
  SidebarMenuAction,
  SidebarMenuSub,
  SidebarMenuSubItem,
  SidebarMenuSubButton,
} from "@/components/ui/sidebar";
import { type SidebarNodeInsertMode, type SidebarNodeTransfer } from "../sidebar/SidebarConstants";
import { elementInk, elementTint } from "@/lib/element-colors";

export type SidebarViewNodeListArgs = {
    view: View;
    nodes: FlowNode[];
    flowState?: { isLoading?: boolean; isError?: boolean };
    isCurrentView: boolean;
    isReadOnly: boolean;
    sourceLabel?: string;
    insertMode?: SidebarNodeInsertMode;
    showReadOnlyBadge?: boolean;
    /** A read-only diagram that opens in the project it belongs to. */
    openInProject?: number;
  };

export interface SidebarViewNodeListContext {
  expandedViews: Set<number>;
  toggleExpanded: (viewId: number, nextOpen?: boolean) => void;
  draggedViewId: number | null;
  setViewDropTarget: React.Dispatch<React.SetStateAction<ViewDropTarget | null>>;
  finishViewReorder: (targetViewId: number, position: "before" | "after") => void;
  viewDropTarget: ViewDropTarget | null;
  projectId: number;
  handleLinkClick: (event?: MouseEvent, href?: string) => void;
  setDraggedViewId: React.Dispatch<React.SetStateAction<number | null>>;
  setEditingView: React.Dispatch<React.SetStateAction<View | null>>;
  getNodeMeta: (node: FlowNode) => NodeMeta;
  currentViewId: number | undefined;
  currentViewNodeIds: Set<string>;
  selectedNodeByViewId: Map<number, string | null>;
  currentSelectedNodeId: string | null;
  getCanonicalTypeId: (node: FlowNode) => string;
  handleMetamodelNodeDragStart: (event: DragEvent<HTMLElement>, payload: SidebarNodeTransfer) => void;
  handleInsertNode: (nodeId: string, options?: InsertNodeOptions) => Promise<void>;
}

export function SidebarViewNodeList({
  expandedViews,
  toggleExpanded,
  draggedViewId,
  setViewDropTarget,
  finishViewReorder,
  viewDropTarget,
  projectId,
  handleLinkClick,
  setDraggedViewId,
  setEditingView,
  getNodeMeta,
  currentViewId,
  currentViewNodeIds,
  selectedNodeByViewId,
  currentSelectedNodeId,
  getCanonicalTypeId,
  handleMetamodelNodeDragStart,
  handleInsertNode,
  view,
  nodes,
  flowState,
  isCurrentView,
  isReadOnly,
  sourceLabel,
  insertMode,
  showReadOnlyBadge = true,
  openInProject,
}: SidebarViewNodeListContext & SidebarViewNodeListArgs) {
  return (
    (
    <Collapsible
      key={`${isReadOnly ? "referenced" : "local"}-${view.id}`}
      open={expandedViews.has(view.id)}
      onOpenChange={(open) => toggleExpanded(view.id, open)}
      onDragOver={(event) => {
        if (isReadOnly || draggedViewId === null || draggedViewId === view.id) {
          return;
        }
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        const bounds = event.currentTarget.getBoundingClientRect();
        setViewDropTarget({
          id: view.id,
          position:
            event.clientY < bounds.top + bounds.height / 2 ? "before" : "after",
        });
      }}
      onDrop={(event) => {
        if (isReadOnly) return;
        event.preventDefault();
        finishViewReorder(
          view.id,
          viewDropTarget?.id === view.id ? viewDropTarget.position : "before",
        );
      }}
    >
      <SidebarMenuItem
        className={cn(
          "group/item rounded-md transition-colors",
          viewDropTarget?.id === view.id &&
            (viewDropTarget.position === "before"
              ? "border-t-2 border-primary"
              : "border-b-2 border-primary"),
        )}
      >
        <SidebarMenuButton
          asChild={!isReadOnly || openInProject !== undefined}
          isActive={isCurrentView}
          tooltip={view.name}
          className={cn(
            "transition-all duration-200 pr-14",
            isCurrentView
              ? "bg-primary text-primary-foreground hover:bg-primary/90"
              : "text-fg/70 hover:bg-fg/5 hover:text-fg hover:pl-3",
            isReadOnly && openInProject === undefined && "cursor-default hover:pl-2",
          )}
        >
          {isReadOnly && openInProject !== undefined ? (
            <Link
              href={`/project/${openInProject}/view/${view.id}`}
              onClick={(event) => handleLinkClick(event, `/project/${openInProject}/view/${view.id}`)}
              className="flex items-center gap-3"
            >
              <Box className="w-4 h-4 shrink-0 text-fg/60" />
              <span className="truncate font-medium">{view.name}</span>
            </Link>
          ) : isReadOnly ? (
            <div className="flex items-center gap-3">
              <Box className="w-4 h-4 shrink-0 text-fg/60" />
              <span className="truncate font-medium">{view.name}</span>
              {showReadOnlyBadge && (
                <span className="rounded-full border border-fg/10 bg-fg/5 px-1.5 py-0.5 text-[9px] uppercase tracking-wide text-fg/60">
                  Read only
                </span>
              )}
            </div>
          ) : (
            <Link
              href={`/project/${projectId}/view/${view.id}`}
              onClick={(event) =>
                handleLinkClick(event, `/project/${projectId}/view/${view.id}`)
              }
              className="flex items-center gap-3"
            >
              <span
                draggable
                className="cursor-grab text-fg/60 opacity-0 transition-opacity hover:text-fg/70 group-hover/item:opacity-100 active:cursor-grabbing"
                title="Drag to reorder"
                aria-label={`Reorder ${view.name}`}
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                }}
                onDragStart={(event) => {
                  event.stopPropagation();
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData("text/plain", String(view.id));
                  setDraggedViewId(view.id);
                  setViewDropTarget(null);
                }}
                onDragEnd={() => {
                  setDraggedViewId(null);
                  setViewDropTarget(null);
                }}
              >
                <GripVertical className="h-4 w-4" />
              </span>
              <Box
                className={cn(
                  "w-4 h-4 shrink-0",
                  isCurrentView ? "text-fg" : "text-fg/60",
                )}
              />
              <span className="truncate font-medium">{view.name}</span>
            </Link>
          )}
        </SidebarMenuButton>
        <SidebarMenuAction
          onClick={() => toggleExpanded(view.id)}
          className={cn(
            "right-7 opacity-100 hover:bg-fg/10 text-fg/60 hover:text-fg",
            expandedViews.has(view.id) && "text-fg",
          )}
          title={expandedViews.has(view.id) ? "Hide elements" : "Show elements"}
          data-testid={`button-toggle-view-elements-${view.id}`}
          data-view-name={view.name}
        >
          <ChevronRight
            className={cn(
              "w-4 h-4 transition-transform",
              expandedViews.has(view.id) && "rotate-90",
            )}
          />
        </SidebarMenuAction>
        {!isReadOnly && (
          <SidebarMenuAction
            onClick={() => setEditingView(view)}
            className="opacity-0 group-hover/item:opacity-100 transition-opacity hover:bg-fg/10 text-fg/60 hover:text-fg"
            title="Diagram settings"
            data-testid={`button-configure-view-${view.id}`}
          >
            <Settings2 className="w-4 h-4" />
          </SidebarMenuAction>
        )}
        <CollapsibleContent>
          <SidebarMenuSub className="mt-1 gap-2">
            {sourceLabel && (
              <SidebarMenuSubItem>
                <SidebarMenuSubButton
                  asChild
                  size="sm"
                  className="text-fg/60"
                >
                  <span>{sourceLabel}</span>
                </SidebarMenuSubButton>
              </SidebarMenuSubItem>
            )}
            {flowState?.isLoading && (
              <SidebarMenuSubItem>
                <SidebarMenuSubButton
                  asChild
                  size="sm"
                  className="text-fg/60"
                >
                  <span>Loading elements…</span>
                </SidebarMenuSubButton>
              </SidebarMenuSubItem>
            )}
            {flowState?.isError && (
              <SidebarMenuSubItem>
                <SidebarMenuSubButton
                  asChild
                  size="sm"
                  className="text-red-300"
                >
                  <span>Failed to load elements</span>
                </SidebarMenuSubButton>
              </SidebarMenuSubItem>
            )}
            {!flowState?.isLoading &&
              !flowState?.isError &&
              nodes.length === 0 && (
                <SidebarMenuSubItem>
                  <SidebarMenuSubButton
                    asChild
                    size="sm"
                    className="text-fg/60"
                  >
                    <span>No elements yet</span>
                  </SidebarMenuSubButton>
                </SidebarMenuSubItem>
              )}
            {nodes.map((node) => {
              const meta = getNodeMeta(node);
              const iconBg = meta.color ? elementTint(meta.color) : "hsl(var(--muted))";
              const iconColor = meta.color ? elementInk(meta.color) : "hsl(var(--muted-foreground))";
              const alreadyInCurrentView =
                !isCurrentView && currentViewId
                  ? currentViewNodeIds.has(node.id)
                  : false;
              const isSelected = selectedNodeByViewId.get(view.id) === node.id;
              const isReferencedSelection =
                !isSelected &&
                !isCurrentView &&
                !!currentSelectedNodeId &&
                currentSelectedNodeId === node.id;
              const dragPayload =
                !isCurrentView && currentViewId && insertMode
                  ? {
                      nodeId: node.id,
                      typeId:
                        insertMode === "create-instance-node"
                          ? getCanonicalTypeId(node)
                          : undefined,
                      viewId: currentViewId,
                      mode: insertMode,
                      typeLabel: meta.label,
                      icon: meta.iconName,
                      color: meta.color,
                    }
                  : null;
              return (
                <SidebarMenuSubItem key={node.id}>
                  <SidebarMenuSubButton
                    asChild
                    size="sm"
                    className={cn(
                      "text-fg/70",
                      isSelected &&
                        "bg-fg/10 text-fg border border-fg/20",
                      isReferencedSelection &&
                        "border border-dashed border-fg/20 bg-fg/[0.04] text-fg/80",
                    )}
                  >
                    <div
                      className={cn(
                        "flex items-center gap-2 min-w-0 group/node",
                        dragPayload && "cursor-grab active:cursor-grabbing",
                      )}
                      draggable={Boolean(dragPayload)}
                      onDragStart={(event) =>
                        dragPayload
                          ? handleMetamodelNodeDragStart(event, dragPayload)
                          : undefined
                      }
                    >
                      <span
                        className="h-5 w-5 rounded flex items-center justify-center shrink-0"
                        style={{ backgroundColor: iconBg, color: iconColor }}
                      >
                        <ElementIcon name={meta.iconName} className="h-3.5 w-3.5" />
                      </span>
                      <span className="flex-1 min-w-0">
                        <span className="block truncate text-[13px] leading-tight">
                          {meta.label}
                        </span>
                        {meta.typeLabel && (
                          <span className="block text-[10px] uppercase tracking-wide text-fg/60 truncate">
                            {meta.typeLabel}
                          </span>
                        )}
                      </span>
                      {!isCurrentView && currentViewId && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className={cn(
                            "h-6 w-6 opacity-0 group-hover/node:opacity-100 transition-opacity",
                            alreadyInCurrentView
                              ? "text-fg/20 cursor-not-allowed"
                              : "text-fg/60 hover:text-fg hover:bg-fg/10",
                          )}
                          onClick={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            if (alreadyInCurrentView) return;
                            void handleInsertNode(node.id, {
                              mode: insertMode,
                              typeId:
                                insertMode === "create-instance-node"
                                  ? getCanonicalTypeId(node)
                                  : undefined,
                              typeLabel: meta.label,
                              icon: meta.iconName,
                              color: meta.color,
                            });
                          }}
                          title={
                            alreadyInCurrentView
                              ? "Already in this diagram"
                              : "Insert into this diagram"
                          }
                          data-testid={`button-insert-node-${node.id}`}
                          disabled={alreadyInCurrentView}
                        >
                          {alreadyInCurrentView ? (
                            <Check className="h-3.5 w-3.5" />
                          ) : (
                            <ArrowRight className="h-3.5 w-3.5" />
                          )}
                        </Button>
                      )}
                    </div>
                  </SidebarMenuSubButton>
                </SidebarMenuSubItem>
              );
            })}
          </SidebarMenuSub>
        </CollapsibleContent>
      </SidebarMenuItem>
    </Collapsible>
  )
  );
}
