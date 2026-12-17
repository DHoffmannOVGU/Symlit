import { SidebarProjectHeader } from "./sidebar-parts/SidebarProjectHeader";
import { SidebarTabsContent } from "./sidebar-parts/SidebarTabsContent";
import { SidebarFooterActions } from "./sidebar-parts/SidebarFooterActions";
import { useViewOrdering } from "./sidebar/useViewOrdering";
import { useSidebarFlowData } from "./sidebar/useSidebarFlowData";
import { SidebarViewNodeList, type SidebarViewNodeListArgs } from "./sidebar-parts/SidebarViewNodeList";
import { ReferencedNodePalette } from "./sidebar-parts/ReferencedNodePalette";
import { MetamodelCreatePalette } from "./sidebar-parts/MetamodelCreatePalette";
import {
  useEffect,
  useMemo,
  useState,
  type DragEvent,
  type MouseEvent,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { useAuth } from "@/hooks/use-auth";
import type { FlowNode, Project, View } from "@shared/schema";
import type { ProjectType } from "@shared/schema";
import {
  getConfiguredMagicNodeTypes,
  type MetamodelSetup,
} from "@shared/metamodel-setup";
import { api } from "@shared/routes";
import { apiCall } from "@/lib/api-client";
import {
  dispatchDiagramEvent,
  subscribeDiagramEvent,
} from "@/lib/diagram-events";
import { lazyNamed, MountWhenOpened } from "@/lib/lazy";

// Loads when first opened (it brings the form library).
const SheetsDialog = lazyNamed(() => import("@/components/sheets/SheetsDialog"), "SheetsDialog");
const EditViewDialog = lazyNamed(() => import("@/components/layout/EditViewDialog"), "EditViewDialog");
import { Sidebar as ShadcnSidebar, useSidebar } from "@/components/ui/sidebar";
import {
  METAMODEL_NODE_DRAG_MIME,
  METAMODEL_NODE_TYPE_ITEMS,
  getDefaultNodeStyle,
  type SidebarCreateMetamodelNodeDetail,
  type SidebarCreateMetamodelNodeDragPayload,
  type SidebarNodeInsertMode,
  type SidebarNodeTransfer,
} from "./sidebar/SidebarConstants";
import { useProjectExport } from "./sidebar/useProjectExport";
import { ExportProjectDialog } from "./sidebar-parts/ExportProjectDialog";

interface SidebarProps {
  projectId: number;
  views: View[];
  currentViewId?: number;
  onCreateView: () => void;
  projectName?: string;
  projectType?: ProjectType;
  workspaceRole?: string | null;
  referencedProjects?: Project[];
  unavailableMetamodelIds?: number[];
  onRemoveReferencedMetamodel?: (id: number) => void;
  metamodelSetup?: MetamodelSetup | null;
  /** The project itself; with `editingMetamodelPattern` its types are offered as elements. */
  selfProject?: Project;
  /** The open diagram is a pattern of this metamodel, drawn as a model of it. */
  editingMetamodelPattern?: boolean;
}


export function Sidebar({
  projectId,
  views,
  currentViewId,
  onCreateView,
  projectName,
  projectType,
  workspaceRole,
  referencedProjects = [],
  unavailableMetamodelIds = [],
  onRemoveReferencedMetamodel,
  metamodelSetup,
  selfProject,
  editingMetamodelPattern = false,
}: SidebarProps) {
  const { username, role, capabilities, authKind, signOutUrl } = useAuth();
  const visibleRole = workspaceRole ?? role;
  const canEditMetamodels =
    capabilities.canEditMetamodels || visibleRole === "admin" || visibleRole === "architect";
  const canSeeModelRules =
    capabilities.canEditInstances ||
    capabilities.canEditMetamodels ||
    visibleRole === "admin" ||
    visibleRole === "architect" ||
    visibleRole === "engineer";
  const { setOpenMobile, isMobile } = useSidebar();
  const queryClient = useQueryClient();
  const [, setLocation] = useLocation();
  // A metamodel's pattern uses the metamodel's own types (and those it builds on).
  const paletteProjects = useMemo(
    () =>
      editingMetamodelPattern && selfProject
        ? [selfProject, ...referencedProjects.filter((project) => project.id !== selfProject.id)]
        : referencedProjects,
    [editingMetamodelPattern, referencedProjects, selfProject],
  );
  const [editingView, setEditingView] = useState<View | null>(null);
  const [expandedViews, setExpandedViews] = useState<Set<number>>(new Set());
  const [selectedNodeByViewId, setSelectedNodeByViewId] = useState<
    Map<number, string | null>
  >(() => new Map());
  const [includeReferencedMetamodelViews, setIncludeReferencedMetamodelViews] =
    useState<boolean>(false);
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [sheetsDialogOpen, setSheetsDialogOpen] = useState(false);
  const { isExporting, exportProject } = useProjectExport(projectId);
  const {
    draggedViewId,
    setViewDropTarget,
    finishViewReorder,
    viewDropTarget,
    setDraggedViewId,
    orderedViews,
  } = useViewOrdering({
    projectId,
    views,
  });
  const {
    referencedViews,
    referencedViewEntries,
    referencedFlowByViewId,
    getReferencedFlowQueriesForSelection,
    retryReferencedFlows,
    flowByViewId,
  } = useSidebarFlowData({
    views,
    expandedViews,
    referencedProjects: paletteProjects,
  });

  const hasReferencedMetamodels = referencedProjects.length > 0;
  const visibleMetamodelNodeTypes = useMemo(() => {
    const configuredTypes = new Set(getConfiguredMagicNodeTypes(metamodelSetup));
    return METAMODEL_NODE_TYPE_ITEMS.filter((item) =>
      configuredTypes.has(item.type),
    );
  }, [metamodelSetup]);

  const currentFlowQuery = useQuery({
    queryKey: [api.flow.get.path, currentViewId],
    queryFn: async () => {
      if (!currentViewId) return null;
      return apiCall(api.flow.get, {
        params: { viewId: currentViewId },
        allowNotFound: true,
      });
    },
    enabled: !!currentViewId,
    staleTime: 30_000,
  });

  const currentViewNodeIds = useMemo(() => {
    const ids = new Set<string>();
    const nodes = currentFlowQuery.data?.nodes ?? [];
    for (const node of nodes) ids.add(node.id);
    return ids;
  }, [currentFlowQuery.data]);


  const currentSelectedNodeId = useMemo(() => {
    if (!currentViewId) return null;
    return selectedNodeByViewId.get(currentViewId) ?? null;
  }, [currentViewId, selectedNodeByViewId]);

  const patternsQuery = useQuery({
    queryKey: [api.patterns.list.path, projectId],
    queryFn: async () => {
      const result = await apiCall(api.patterns.list, {
        params: { projectId },
        allowNotFound: true,
      });
      return result ?? [];
    },
    staleTime: 30_000,
  });


  const [isDiagramDirty, setIsDiagramDirty] = useState(false);

  useEffect(
    () =>
      subscribeDiagramEvent("diagram-dirty-state", (detail) => {
        setIsDiagramDirty(!!detail.isDirty);
      }),
    [],
  );

  const handleLinkClick = (event?: MouseEvent, href?: string) => {
    if (event && href && isDiagramDirty) {
      event.preventDefault();
      dispatchDiagramEvent("diagram-leave-request", { href });
      return;
    }
    if (isMobile) {
      setOpenMobile(false);
    }
  };


  const createPattern = async (pattern: { name: string; description?: string }) => {
    const created = await apiCall(api.patterns.createEmpty, {
      params: { projectId },
      body: pattern,
    });
    await queryClient.invalidateQueries({ queryKey: [api.patterns.list.path, projectId] });
    if (!created) return;
    const href = `/project/${projectId}/view/${created.id}`;
    if (isDiagramDirty) {
      dispatchDiagramEvent("diagram-leave-request", { href });
      return;
    }
    setLocation(href);
  };

  const toggleExpanded = (viewId: number, nextOpen?: boolean) => {
    setExpandedViews((prev) => {
      const next = new Set(prev);
      const shouldOpen = nextOpen ?? !next.has(viewId);
      if (shouldOpen) {
        next.add(viewId);
      } else {
        next.delete(viewId);
      }
      return next;
    });
  };

  useEffect(
    () =>
      subscribeDiagramEvent("selected-node-changed", (detail) => {
        setSelectedNodeByViewId((prev) => {
          const next = new Map(prev);
          next.set(detail.viewId, detail.nodeId);
          return next;
        });
      }),
    [],
  );

  const getNodeMeta = (node: FlowNode) => {
    const data = node.data as {
      label?: string;
      type?: string;
      icon?: string;
      color?: string;
    } | null;
    const label = typeof data?.label === "string" ? data.label.trim() : "";
    const typeLabel = typeof data?.type === "string" ? data.type.trim() : "";
    const defaults = getDefaultNodeStyle(node.type, typeLabel);
    const iconName =
      typeof data?.icon === "string" && data.icon.trim()
        ? data.icon
        : defaults.iconName;
    const color =
      typeof data?.color === "string" && data.color.trim()
        ? data.color
        : defaults.color;
    return {
      label: label || node.id,
      typeLabel,
      iconName,
      color,
    };
  };

  const getCanonicalTypeId = (node: FlowNode) => {
    const ownerProjectId =
      typeof node.projectId === "number" ? node.projectId : undefined;
    return ownerProjectId ? `mm:${ownerProjectId}:${node.id}` : node.id;
  };

  // Types of every referenced metamodel, once each (a type can appear in several diagrams).
  const referencedPaletteItems = useMemo(() => {
    const items = referencedViewEntries
      .flatMap(({ project, view }) => {
        const flowQuery = referencedFlowByViewId.get(view.id);
        const nodes = ((flowQuery?.data?.nodes ?? []) as FlowNode[])
          .slice()
          .sort((a, b) =>
            getNodeMeta(a).label.localeCompare(getNodeMeta(b).label),
          );
        return nodes.map((node) => ({
          project,
          view,
          node,
          meta: getNodeMeta(node),
        }));
      });

    const uniqueByType = new Map<
      string,
      (typeof items)[number] & { duplicateCount: number }
    >();

    for (const item of items) {
      const typeId = getCanonicalTypeId(item.node);
      const existing = uniqueByType.get(typeId);
      if (existing) {
        existing.duplicateCount += 1;
        continue;
      }
      uniqueByType.set(typeId, { ...item, duplicateCount: 1 });
    }

    return Array.from(uniqueByType.values()).sort((a, b) =>
      a.meta.label.localeCompare(b.meta.label),
    );
  }, [referencedFlowByViewId, referencedViewEntries]);

  const metamodelCreatePaletteItems = useMemo(() => {
    // Types of every referenced metamodel that a new type here can specialize.
    const items = referencedViewEntries
      .flatMap(({ project, view }) => {
        const flowQuery = referencedFlowByViewId.get(view.id);
        const nodes = ((flowQuery?.data?.nodes ?? []) as FlowNode[])
          .filter((node) =>
            ["partdef", "actiondef", "concerndef", "agentdef", "requirementdef", "eventdef", "capabilitydef", "measuredef"].includes(node.type || ""),
          )
          .slice()
          .sort((a, b) => getNodeMeta(a).label.localeCompare(getNodeMeta(b).label));
        return nodes.map((node) => ({
          project,
          view,
          node,
          meta: getNodeMeta(node),
        }));
      });

    const uniqueByType = new Map<
      string,
      (typeof items)[number] & { duplicateCount: number }
    >();

    for (const item of items) {
      const typeId = getCanonicalTypeId(item.node);
      const existing = uniqueByType.get(typeId);
      if (existing) {
        existing.duplicateCount += 1;
        continue;
      }
      uniqueByType.set(typeId, { ...item, duplicateCount: 1 });
    }

    return Array.from(uniqueByType.values()).sort((a, b) =>
      a.meta.label.localeCompare(b.meta.label),
    );
  }, [
    referencedFlowByViewId,
    referencedViewEntries,
  ]);

  const handleInsertNode = async (
    nodeId: string,
    options?: {
      mode?: SidebarNodeInsertMode;
      typeId?: string;
      typeLabel?: string;
      icon?: string;
      color?: string;
    },
  ) => {
    if (!currentViewId) return;
    dispatchDiagramEvent("insert-node-into-view", {
      nodeId,
      typeId: options?.typeId,
      viewId: currentViewId,
      mode: options?.mode,
      typeLabel: options?.typeLabel,
      icon: options?.icon,
      color: options?.color,
    });
  };

  const handleMetamodelNodeDragStart = (
    event: DragEvent<HTMLElement>,
    payload: SidebarNodeTransfer,
  ) => {
    if (!currentViewId) {
      event.preventDefault();
      return;
    }

    event.dataTransfer.effectAllowed = "copy";
    event.dataTransfer.setData(
      METAMODEL_NODE_DRAG_MIME,
      JSON.stringify(payload),
    );
    event.dataTransfer.setData("text/plain", payload.nodeId);
  };

  const handleMetamodelNodeTypeDragStart = (
    event: DragEvent<HTMLButtonElement>,
    payload: SidebarCreateMetamodelNodeDragPayload,
  ) => {
    if (!currentViewId) {
      event.preventDefault();
      return;
    }

    event.dataTransfer.effectAllowed = "copy";
    event.dataTransfer.setData(
      METAMODEL_NODE_DRAG_MIME,
      JSON.stringify(payload),
    );
    event.dataTransfer.setData("text/plain", payload.typeLabel ?? payload.nodeType);
  };

  const handleCreateMetamodelNode = (
    options: Omit<SidebarCreateMetamodelNodeDetail, "viewId">,
  ) => {
    if (!currentViewId) return;
    dispatchDiagramEvent("create-metamodel-node-in-view", {
      viewId: currentViewId,
      ...options,
    });
  };

  const renderViewNodeList = (args: SidebarViewNodeListArgs) => (
    <SidebarViewNodeList
      key={`${args.isReadOnly ? "referenced" : "local"}-${args.view.id}`}
      expandedViews={expandedViews}
      toggleExpanded={toggleExpanded}
      draggedViewId={draggedViewId}
      setViewDropTarget={setViewDropTarget}
      finishViewReorder={finishViewReorder}
      viewDropTarget={viewDropTarget}
      projectId={projectId}
      handleLinkClick={handleLinkClick}
      setDraggedViewId={setDraggedViewId}
      setEditingView={setEditingView}
      getNodeMeta={getNodeMeta}
      currentViewId={currentViewId}
      currentViewNodeIds={currentViewNodeIds}
      selectedNodeByViewId={selectedNodeByViewId}
      currentSelectedNodeId={currentSelectedNodeId}
      getCanonicalTypeId={getCanonicalTypeId}
      handleMetamodelNodeDragStart={handleMetamodelNodeDragStart}
      handleInsertNode={handleInsertNode}
      {...args}
    />
  );

  const renderReferencedNodePalette = () => (
    <ReferencedNodePalette
      referencedProjects={paletteProjects}
      unavailableMetamodelIds={unavailableMetamodelIds}
      getReferencedFlowQueriesForSelection={getReferencedFlowQueriesForSelection}
      onRemoveReferencedMetamodel={onRemoveReferencedMetamodel}
      retryReferencedFlows={retryReferencedFlows}
      referencedPaletteItems={referencedPaletteItems}
      getCanonicalTypeId={getCanonicalTypeId}
      currentViewId={currentViewId}
      currentViewNodeIds={currentViewNodeIds}
      handleMetamodelNodeDragStart={handleMetamodelNodeDragStart}
    />
  );

  const renderMetamodelCreatePalette = () => (
    <MetamodelCreatePalette
      referencedProjects={referencedProjects}
      getReferencedFlowQueriesForSelection={getReferencedFlowQueriesForSelection}
      visibleMetamodelNodeTypes={visibleMetamodelNodeTypes}
      currentViewId={currentViewId}
      handleCreateMetamodelNode={handleCreateMetamodelNode}
      handleMetamodelNodeTypeDragStart={handleMetamodelNodeTypeDragStart}
      retryReferencedFlows={retryReferencedFlows}
      metamodelCreatePaletteItems={metamodelCreatePaletteItems}
      getCanonicalTypeId={getCanonicalTypeId}
    />
  );

  return (
    <>
      <ShadcnSidebar className="border-r border-sidebar-border bg-sidebar text-fg z-20">
        <SidebarProjectHeader
          handleLinkClick={handleLinkClick}
          projectName={projectName}
          username={username}
          // Roles mean nothing in the single-user local edition; don't show one there.
          visibleRole={authKind === "local" ? null : visibleRole}
          signOutUrl={signOutUrl}
        />

        <SidebarTabsContent
          projectType={projectType}
          views={views}
          orderedViews={orderedViews}
          currentViewId={currentViewId}
          flowByViewId={flowByViewId}
          getNodeMeta={getNodeMeta}
          renderViewNodeList={renderViewNodeList}
          onCreateView={onCreateView}
          projectId={projectId}
          patternsQuery={patternsQuery}
          setEditingView={setEditingView}
          handleLinkClick={handleLinkClick}
          renderReferencedNodePalette={renderReferencedNodePalette}
          hasReferencedMetamodels={hasReferencedMetamodels}
          includeReferencedMetamodelViews={includeReferencedMetamodelViews}
          setIncludeReferencedMetamodelViews={setIncludeReferencedMetamodelViews}
          referencedViews={referencedViews}
          referencedFlowByViewId={referencedFlowByViewId}
          renderMetamodelCreatePalette={renderMetamodelCreatePalette}
          editingMetamodelPattern={editingMetamodelPattern}
          onCreatePattern={createPattern}
        />

        <SidebarFooterActions
          projectType={projectType}
          currentViewId={currentViewId}
          canEditMetamodels={canEditMetamodels}
          canSeeModelRules={canSeeModelRules}
          setExportDialogOpen={setExportDialogOpen}
          setSheetsDialogOpen={setSheetsDialogOpen}
          handleLinkClick={handleLinkClick}
        />
      </ShadcnSidebar>

      <ExportProjectDialog
        open={exportDialogOpen}
        onOpenChange={setExportDialogOpen}
        projectType={projectType ?? "metamodel"}
        referencedMetamodelCount={referencedProjects.length}
        views={views}
        isExporting={isExporting}
        onExport={async (options) => {
          // Close once the download has started; keep it open on errors so
          // the user can adjust and retry.
          if (await exportProject(options)) setExportDialogOpen(false);
        }}
      />

      <MountWhenOpened open={sheetsDialogOpen}>
        <SheetsDialog
          open={sheetsDialogOpen}
          onOpenChange={setSheetsDialogOpen}
          projectId={projectId}
          projectType={projectType ?? "metamodel"}
          canEdit={visibleRole !== "viewer"}
        />
      </MountWhenOpened>

      <MountWhenOpened open={!!editingView}>

        <EditViewDialog
        view={editingView}
        open={!!editingView}
        onOpenChange={(open) => !open && setEditingView(null)}
      />

      </MountWhenOpened>
    </>
  );
}
