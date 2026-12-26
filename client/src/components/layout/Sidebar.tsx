import { BALANCES_EVENT } from "@/components/balance/balance-selection";
import { SidebarProjectHeader } from "./sidebar-parts/SidebarProjectHeader";
import { SidebarTabsContent } from "./sidebar-parts/SidebarTabsContent";
import { SidebarFooterActions } from "./sidebar-parts/SidebarFooterActions";
import { useViewOrdering } from "./sidebar/useViewOrdering";
import { useSidebarFlowData } from "./sidebar/useSidebarFlowData";
import { SidebarViewNodeList, type SidebarViewNodeListArgs } from "./sidebar-parts/SidebarViewNodeList";
import { ReferencedNodePalette } from "./sidebar-parts/ReferencedNodePalette";
import { LinkedProjectList } from "./sidebar-parts/LinkedProjectList";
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
import { useToast } from "@/hooks/use-toast";
import type { Project, View } from "@shared/schema";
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
const SplitProjectDialog = lazyNamed(() => import("@/components/projects/SplitProjectDialog"), "SplitProjectDialog");
const SheetsDialog = lazyNamed(() => import("@/components/sheets/SheetsDialog"), "SheetsDialog");
const BalanceSpacesDialog = lazyNamed(() => import("@/components/balance/BalanceSpacesDialog"), "BalanceSpacesDialog");
const ValueListsDialog = lazyNamed(() => import("@/components/lists/ValueListsDialog"), "ValueListsDialog");
const EditViewDialog = lazyNamed(() => import("@/components/layout/EditViewDialog"), "EditViewDialog");
import { Sidebar as ShadcnSidebar, useSidebar } from "@/components/ui/sidebar";
import {
  METAMODEL_NODE_DRAG_MIME,
  METAMODEL_NODE_TYPE_ITEMS,
  type SidebarCreateMetamodelNodeDetail,
  type SidebarCreateMetamodelNodeDragPayload,
  type SidebarNodeInsertMode,
  type SidebarNodeTransfer,
} from "./sidebar/SidebarConstants";
import { useProjectExport } from "./sidebar/useProjectExport";
import { getCanonicalTypeId, getNodeMeta, uniquePaletteItems } from "./sidebar/palette-items";
import { isElementKind } from "@/components/flow/nodes/element-kinds";
import { ExportProjectDialog } from "./sidebar-parts/ExportProjectDialog";

const NO_PROJECTS: Project[] = [];

interface SidebarProps {
  projectId: number;
  views: View[];
  currentViewId?: number;
  onCreateView: () => void;
  projectName?: string;
  projectType?: ProjectType;
  workspaceRole?: string | null;
  referencedProjects?: Project[];
  /** Projects linked to this one: parts of the same model. */
  linkedProjects?: Project[];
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
  linkedProjects = NO_PROJECTS,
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
  const [splitDialogOpen, setSplitDialogOpen] = useState(false);
  const { toast } = useToast();
  const [sheetsDialogOpen, setSheetsDialogOpen] = useState(false);
  const [balanceDialogOpen, setBalanceDialogOpen] = useState(false);
  const [listsDialogOpen, setListsDialogOpen] = useState(false);
  const [balanceSpaceId, setBalanceSpaceId] = useState<string | undefined>(undefined);
  // A balance space's frame in the diagram opens the dialog on that space.
  useEffect(() => {
    const onOpen = (event: Event) => {
      setBalanceSpaceId((event as CustomEvent<{ spaceId?: string }>).detail?.spaceId);
      setBalanceDialogOpen(true);
    };
    window.addEventListener(BALANCES_EVENT, onOpen);
    return () => window.removeEventListener(BALANCES_EVENT, onOpen);
  }, []);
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
  const [leavingLoses, setLeavingLoses] = useState(false);

  useEffect(
    () =>
      subscribeDiagramEvent("diagram-dirty-state", (detail) => {
        setIsDiagramDirty(detail.isDirty);
        setLeavingLoses(detail.isDirty || detail.unsavedRules);
      }),
    [],
  );

  const handleLinkClick = (event?: MouseEvent, href?: string) => {
    if (event && href && leavingLoses) {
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
    if (leavingLoses) {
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

  // Types of every referenced metamodel, once each (a type can appear in several diagrams).
  const referencedPaletteItems = useMemo(
    () => uniquePaletteItems(referencedViewEntries, referencedFlowByViewId),
    [referencedFlowByViewId, referencedViewEntries],
  );

  // Types of every referenced metamodel that a new type here can specialize.
  const metamodelCreatePaletteItems = useMemo(
    () => uniquePaletteItems(referencedViewEntries, referencedFlowByViewId, (node) => isElementKind(node.type)),
    [referencedFlowByViewId, referencedViewEntries],
  );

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
          linkedProjectList={
            linkedProjects.length > 0 ? (
              <LinkedProjectList
                projects={linkedProjects}
                expandedViews={expandedViews}
                getNodeLabel={(node) => getNodeMeta(node).label}
                renderViewNodeList={renderViewNodeList}
                handleLinkClick={handleLinkClick}
              />
            ) : undefined
          }
        />

        <SidebarFooterActions
          projectType={projectType}
          currentViewId={currentViewId}
          canEditMetamodels={canEditMetamodels}
          canSeeModelRules={canSeeModelRules}
          setExportDialogOpen={setExportDialogOpen}
          setSheetsDialogOpen={setSheetsDialogOpen}
          setBalanceDialogOpen={(open) => {
            setBalanceSpaceId(undefined);
            setBalanceDialogOpen(open);
          }}
          setListsDialogOpen={setListsDialogOpen}
          onSplitProject={
            visibleRole === "viewer"
              ? undefined
              : () => {
                  if (isDiagramDirty) {
                    toast({ title: "Save your changes first", description: "Diagrams move as they are saved. Save this one, then split the project." });
                    return;
                  }
                  setSplitDialogOpen(true);
                }
          }
          handleLinkClick={handleLinkClick}
        />
      </ShadcnSidebar>

      <ExportProjectDialog
        open={exportDialogOpen}
        onOpenChange={setExportDialogOpen}
        projectType={projectType ?? "metamodel"}
        referencedMetamodelCount={referencedProjects.length}
        linkedProjectCount={linkedProjects.length}
        views={views}
        isExporting={isExporting}
        onExport={async (options) => {
          // Close once the download has started; keep it open on errors so
          // the user can adjust and retry.
          if (await exportProject(options)) setExportDialogOpen(false);
        }}
      />

      <MountWhenOpened open={splitDialogOpen}>
        <SplitProjectDialog
          open={splitDialogOpen}
          onOpenChange={setSplitDialogOpen}
          project={{ id: projectId, name: projectName ?? "" }}
          views={orderedViews}
          linkedProjects={linkedProjects}
          currentViewId={currentViewId}
        />
      </MountWhenOpened>

      <MountWhenOpened open={sheetsDialogOpen}>
        <SheetsDialog
          open={sheetsDialogOpen}
          onOpenChange={setSheetsDialogOpen}
          projectId={projectId}
          projectType={projectType ?? "metamodel"}
          canEdit={visibleRole !== "viewer"}
        />
      </MountWhenOpened>

      <MountWhenOpened open={balanceDialogOpen}>
        <BalanceSpacesDialog
          open={balanceDialogOpen}
          onOpenChange={setBalanceDialogOpen}
          projectId={projectId}
          canEdit={visibleRole !== "viewer"}
          onSaveDiagram={isDiagramDirty && currentViewId ? () => dispatchDiagramEvent("diagram-save-request", { viewId: currentViewId }) : undefined}
          initialSpaceId={balanceSpaceId}
        />
      </MountWhenOpened>

      <MountWhenOpened open={listsDialogOpen}>
        <ValueListsDialog open={listsDialogOpen} onOpenChange={setListsDialogOpen} projectId={projectId} canEdit={visibleRole !== "viewer"} />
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
