import { useToast } from "@/hooks/use-toast";
import { emitTutorialSignal } from "@/lib/tutorial-signals";
import { Suspense, useCallback, useState, useEffect } from "react";
import { useRoute, Redirect, Link, useLocation, useSearch } from "wouter";
import { useAuth } from "@/hooks/use-auth";
import {
  useProject,
  useProjects,
  useUpdateProject,
} from "@/hooks/use-projects";
import { useView, useViews } from "@/hooks/use-views";
import { Sidebar } from "@/components/layout/Sidebar";
import { DiagramCanvas } from "@/components/flow/canvas/DiagramCanvas";
import { CreateViewDialog } from "@/components/layout/CreateViewDialog";
import { lazyNamed, MountWhenOpened } from "@/lib/lazy";

// Loads when first opened (it brings the form library).
const EditViewDialog = lazyNamed(() => import("@/components/layout/EditViewDialog"), "EditViewDialog");
import { Layers, Loader2, Plus, ArrowRight, Settings2, Save, Check, Rotate3d } from "lucide-react";
import {
  SidebarProvider,
  SidebarTrigger,
  SidebarInset,
} from "@/components/ui/sidebar";
import { MetamodelSelector } from "@/components/projects/MetamodelSelector";
import { projectsBuildingOn } from "@/lib/metamodel-references";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardFooter,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { format } from "date-fns";
import type { Project, ProjectType, View } from "@shared/schema";
import type { MetamodelSetup } from "@shared/metamodel-setup";
import {
  dispatchDiagramEvent,
  subscribeDiagramEvent,
} from "@/lib/diagram-events";
import { rememberRecentProject } from "@/lib/recent-projects";
import { TutorialCoach } from "@/components/tutorial/TutorialCoach";
import { useTutorialCoach } from "@/components/tutorial/useTutorialCoach";
import { WorkspaceUnavailable } from "@/components/WorkspaceUnavailable";
import { ModelingTimeline } from "@/components/timeline/ModelingTimeline";
import { useTimeline } from "@/hooks/use-timeline";
import type { TimelineMarker } from "@shared/timeline";
import { ProjectSymbolsProvider } from "@/components/symbols/ProjectSymbols";

const NO_PROJECTS: Project[] = [];

// Loads when the timeline's marker is first moved back.
const TimelinePreviewCanvas = lazyNamed(() => import("@/components/timeline/TimelinePreviewCanvas"), "TimelinePreviewCanvas");

// The 3D view (an experiment) brings its own renderer: it loads when the view is opened.
const ModelSpace = lazyNamed(() => import("@/components/space/ModelSpace"), "ModelSpace");

/** Leaves a page that cannot be shown, saying why instead of silently landing elsewhere. */
function RedirectWithNotice({ to, title, description }: { to: string; title: string; description: string }) {
  const { toast } = useToast();
  useEffect(() => {
    toast({ title, description });
  }, [description, title, toast]);
  return <Redirect to={to} />;
}

export default function ProjectView() {
  const { toast } = useToast();
  const {
    user,
    userId,
    role,
    isLoading: authLoading,
    refreshSession,
  } = useAuth();
  const [, setLocation] = useLocation();

  // Routes: /project/:id, /project/:id/view/:viewId or /project/:id/3d
  const [, paramsProject] = useRoute("/project/:id");
  const [, paramsView] = useRoute("/project/:id/view/:viewId");
  const [isSpaceView, paramsSpace] = useRoute("/project/:id/3d");
  const search = useSearch();

  const projectId = Number(paramsProject?.id || paramsView?.id || paramsSpace?.id);
  const viewId = paramsView?.viewId ? Number(paramsView.viewId) : undefined;
  // The diagram the 3D view was opened from: where its "Diagram" button goes back to.
  const spaceFromViewId = isSpaceView ? Number(new URLSearchParams(search).get("from")) || undefined : undefined;

  const { data: project, isLoading: projectLoading } = useProject(projectId);
  const { data: views, isLoading: viewsLoading } = useViews(projectId);
  const { data: currentView } = useView(viewId ?? 0);
  const { data: allProjects } = useProjects(userId);
  const updateProject = useUpdateProject();

  const [isCreateViewOpen, setIsCreateViewOpen] = useState(false);
  const [editingView, setEditingView] = useState<View | null>(null);
  const [selectedMetamodelIds, setSelectedMetamodelIds] = useState<number[]>(
    [],
  );
  const [diagramDisplayMode, setDiagramDisplayMode] = useState<
    "graph" | "table"
  >("graph");
  const [activeDiagramDirtyState, setActiveDiagramDirtyState] = useState(false);
  const [activeDiagramSaveState, setActiveDiagramSaveState] = useState(false);
  // The modeling timeline's marker: null in the present, a step (or 0, the start) while looking back.
  const [timelineMarker, setTimelineMarker] = useState<TimelineMarker>(null);
  const { data: timeline } = useTimeline(projectId);
  const tutorialCoach = useTutorialCoach({
    project: project ?? undefined,
    allProjects,
    viewId,
    isDiagramDirty: activeDiagramDirtyState,
  });

  useEffect(() => {
    if (project?.referencedMetamodels) {
      setSelectedMetamodelIds(project.referencedMetamodels as number[]);
    }
  }, [project]);

  useEffect(() => {
    if (userId && project?.id) {
      rememberRecentProject(userId, project.id);
    }
  }, [project?.id, userId]);


  // Another diagram opens as a diagram, not as the table the last one was left in.
  useEffect(() => {
    if (!project?.projectType) return;
    setDiagramDisplayMode("graph");
  }, [projectId, viewId, project?.projectType]);

  useEffect(() => {
    if (!viewId) {
      setActiveDiagramDirtyState(false);
      setActiveDiagramSaveState(false);
      return;
    }

    const unsubscribeDirty = subscribeDiagramEvent(
      "diagram-dirty-state",
      (detail) => {
        if (detail.viewId !== viewId) return;
        setActiveDiagramDirtyState(detail.isDirty);
      },
    );
    const unsubscribeSave = subscribeDiagramEvent(
      "diagram-save-state",
      (detail) => {
        if (detail.viewId !== viewId) return;
        setActiveDiagramSaveState(detail.isSaving);
      },
    );
    return () => {
      unsubscribeDirty();
      unsubscribeSave();
    };
  }, [viewId]);

  const handleMetamodelChange = (ids: number[]) => {
    const before = selectedMetamodelIds;
    setSelectedMetamodelIds(ids);
    if (projectId) {
      updateProject.mutate(
        { id: projectId, referencedMetamodels: ids },
        {
          // Refused (such as a metamodel that already builds on this one): back to what is stored.
          onError: (error) => {
            setSelectedMetamodelIds(before);
            toast({ title: "The metamodels could not be changed", description: error instanceof Error ? error.message : undefined, variant: "destructive" });
          },
        },
      );
    }
  };


  // Another project has its own timeline: looking back ends when leaving this one.
  useEffect(() => {
    setTimelineMarker(null);
  }, [projectId]);

  /**
   * Moves the timeline's marker. Looking back replaces the editor with a
   * read-only view of the diagram, so unsaved changes have to be saved first:
   * they would otherwise be gone when coming back to now.
   */
  const handleTimelineMarkerChange = useCallback(
    (marker: TimelineMarker) => {
      if (marker !== null && viewId && (activeDiagramDirtyState || activeDiagramSaveState)) {
        toast({
          title: "Save your changes first",
          description: "The timeline shows saved states. Save the diagram, then look back.",
        });
        return;
      }
      setTimelineMarker(marker);
    },
    [activeDiagramDirtyState, activeDiagramSaveState, toast, viewId],
  );

  const handleSaveDiagram = () => {
    if (!viewId) return;
    dispatchDiagramEvent("diagram-save-request", { viewId });
  };

  const saveShortcut = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "\u2318S" : "Ctrl+S";

  // Auth check
  if (authLoading) return null;
  if (!user) return <WorkspaceUnavailable onRetry={() => void refreshSession()} />;

  // Loading state
  if (projectLoading || viewsLoading) {
    return (
      <div
        className="flex min-h-screen flex-col items-center justify-center gap-3 bg-slate-50 text-muted-foreground"
        role="status"
        aria-live="polite"
      >
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
        <span className="text-sm">Loading workspace...</span>
      </div>
    );
  }

  // Not found handling
  if (!project) {
    return (
      <RedirectWithNotice
        to="/projects"
        title="Project not found"
        description="It may have been deleted. Here are your projects."
      />
    );
  }
  // The address names a diagram that does not exist or belongs to another
  // project: showing it here would mix two projects (this one's sidebar and
  // types around the other one's diagram).
  if (viewId && currentView !== undefined && (currentView === null || currentView.projectId !== project.id)) {
    return (
      <RedirectWithNotice
        to={`/project/${project.id}`}
        title="Diagram not found"
        description={`"${project.name}" has no such diagram.`}
      />
    );
  }

  const timelineMarkerIndex = timeline?.steps.findIndex((step) => step.id === timelineMarker) ?? -1;
  const timelineMarkerTitle =
    timelineMarker === 0 || timelineMarkerIndex === -1 || !timeline
      ? "The model before the first step."
      : `The model after step ${timelineMarkerIndex + 1 + timeline.totalSteps - timeline.steps.length}: ${timeline.steps[timelineMarkerIndex].title}.`;

  // A metamodel can build on others, but not on one that builds on it (#100).
  const buildingOnThis =
    project.projectType === "metamodel" ? projectsBuildingOn(allProjects ?? [], projectId) : new Set<number>();
  const availableMetamodels = (
    allProjects?.filter(
      (p) => p.projectType === "metamodel" && p.id !== projectId && (!buildingOnThis.has(p.id) || selectedMetamodelIds.includes(p.id)),
    ) || []
  ).concat(
    selectedMetamodelIds
      .filter(
        (id) =>
          id !== projectId &&
          !allProjects?.some((candidate) => candidate.id === id),
      )
      .map(
        (id): Project => ({
          id,
          userId: project.userId,
          name: `Unavailable metamodel #${id}`,
          description: "This referenced metamodel is unavailable.",
          projectType: "metamodel",
          referencedMetamodels: [],
          templateId: null,
          metamodelSetup: null,
          symbols: [],
          createdAt: null,
          updatedAt: null,
        }),
      ),
  );
  const unavailableMetamodelIds = allProjects
    ? selectedMetamodelIds.filter(
        (id) => !allProjects.some((candidate) => candidate.id === id),
      )
    : [];
  const referencedMetamodels = availableMetamodels.filter((project) =>
    selectedMetamodelIds.includes(project.id),
  );
  // A metamodel's pattern is drawn as a model of that metamodel: elements of
  // its types (docs/decisions/patterns.md).
  const editingMetamodelPattern =
    project.projectType === "metamodel" &&
    currentView?.viewType === "pattern" &&
    currentView.id === viewId;
  const canvasProjectType = (editingMetamodelPattern ? "instance" : project.projectType) as ProjectType;

  return (
    <ProjectSymbolsProvider
      project={project}
      projects={allProjects ?? NO_PROJECTS}
      canEdit={project.userId === userId || role !== "viewer"}
      onSave={(symbols) => updateProject.mutateAsync({ id: projectId, symbols })}
    >
    <SidebarProvider>
      <div className="flex h-svh w-full overflow-hidden bg-background">
        <Sidebar
          projectId={projectId}
          views={views || []}
          currentViewId={viewId}
          onCreateView={() => setIsCreateViewOpen(true)}
          projectName={project.name}
          projectType={project.projectType as ProjectType}
          workspaceRole={project.userId === userId ? "admin" : role}
          referencedProjects={referencedMetamodels}
           unavailableMetamodelIds={unavailableMetamodelIds}
           onRemoveReferencedMetamodel={(id: number) =>
             handleMetamodelChange(
               selectedMetamodelIds.filter((selectedId) => selectedId !== id),
             )
           }
          metamodelSetup={
            project.projectType === "metamodel"
              ? (project.metamodelSetup as MetamodelSetup | null)
              : null
          }
          selfProject={project}
          editingMetamodelPattern={editingMetamodelPattern}
        />

        <SidebarInset className="flex flex-col flex-1 overflow-hidden">
          <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4 bg-card sticky top-0 z-10">
            <SidebarTrigger className="-ml-1" />
            {/* When space runs out the names on the left shrink; Save on the right always stays in view. */}
            <div className="flex min-w-0 flex-1 items-center justify-between gap-4">
              <div className="flex min-w-0 items-center gap-2 overflow-hidden">
                <span className="min-w-0 shrink text-sm font-semibold truncate max-w-[150px] md:max-w-[300px]">
                  {project.name}
                </span>
                {isSpaceView && (
                  <>
                    <span className="text-muted-foreground">/</span>
                    <span className="min-w-0 shrink-[2] truncate text-sm text-muted-foreground">3D view</span>
                    <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[10px] uppercase tracking-wider text-violet-700">
                      Experiment
                    </span>
                  </>
                )}
                {viewId && (
                  <>
                    <span className="text-muted-foreground">/</span>
                    {currentView?.viewType === "pattern" && (
                      <span className="text-[10px] uppercase tracking-wider text-amber-600 bg-amber-100 px-2 py-0.5 rounded-full">
                        Pattern
                      </span>
                    )}
                    <span className="min-w-0 shrink-[2] text-sm text-muted-foreground truncate max-w-[100px] md:max-w-[200px]">
                      {currentView?.name ?? views?.find((v) => v.id === viewId)?.name}
                    </span>
                  </>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {(project.projectType === "instance" || (project.projectType === "metamodel" && !editingMetamodelPattern)) && (
                  // Set once per project: in narrow windows it gives way to the names on the left.
                  // A metamodel builds on others: their types can be used and specialized here (#100).
                  <div className="max-w-[9.5rem] lg:max-w-none [&_button]:w-full [&_button]:min-w-0 lg:[&_button]:min-w-[200px]">
                    <MetamodelSelector
                      availableMetamodels={availableMetamodels}
                      selectedIds={selectedMetamodelIds}
                      onSelectionChange={handleMetamodelChange}
                      unavailableMetamodelIds={unavailableMetamodelIds}
                      emptyLabel={project.projectType === "metamodel" ? "Build on metamodels" : undefined}
                    />
                  </div>
                )}

                {viewId && (
                  <div className="order-last flex items-center gap-3">
                    <span
                      className="flex items-center gap-1.5 text-xs text-muted-foreground"
                      aria-live="polite"
                      data-testid="diagram-save-status"
                    >
                      {/* Narrow windows keep the mark and drop the words (still read to screen readers). */}
                      {activeDiagramSaveState ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          <span className="sr-only xl:not-sr-only">Saving…</span>
                        </>
                      ) : activeDiagramDirtyState ? (
                        <>
                          <span className="h-2 w-2 rounded-full bg-amber-500" />
                          <span className="sr-only xl:not-sr-only">Unsaved changes</span>
                        </>
                      ) : (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                          <span className="sr-only xl:not-sr-only">All changes saved</span>
                        </>
                      )}
                    </span>
                    <Button
                      onClick={handleSaveDiagram}
                      disabled={activeDiagramSaveState || !activeDiagramDirtyState}
                      variant={activeDiagramDirtyState || activeDiagramSaveState ? "default" : "outline"}
                      className="gap-2"
                      data-testid="button-save-diagram-header"
                      title={activeDiagramDirtyState ? `Save the diagram (${saveShortcut})` : "Nothing to save"}
                    >
                      <Save className="h-4 w-4" />
                      Save
                    </Button>
                  </div>
                )}



              </div>
            </div>
          </header>

          <main className="flex-1 relative flex flex-col overflow-hidden">
            <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
            {isSpaceView ? (
              <Suspense
                fallback={
                  <div className="flex flex-1 flex-col items-center justify-center gap-3 text-muted-foreground" role="status">
                    <Loader2 className="h-7 w-7 animate-spin text-primary" />
                    <span className="text-sm">Loading the 3D view…</span>
                  </div>
                }
              >
                <ModelSpace project={project} projects={allProjects ?? NO_PROJECTS} fromViewId={spaceFromViewId} />
              </Suspense>
            ) : viewId && timelineMarker !== null ? (
              <MountWhenOpened open>
                <TimelinePreviewCanvas
                  viewId={viewId}
                  projectId={projectId}
                  projectType={project.projectType as ProjectType}
                  metamodelSetup={
                    project.projectType === "metamodel"
                      ? (project.metamodelSetup as MetamodelSetup | null)
                      : null
                  }
                  referencedMetamodelIds={selectedMetamodelIds}
                  referencedMetamodels={referencedMetamodels}
                  marker={timelineMarker}
                  latestStepId={timeline?.steps.at(-1)?.id ?? 0}
                  title={timelineMarkerTitle}
                />
              </MountWhenOpened>
            ) : viewId ? (
              <DiagramCanvas
                viewId={viewId}
                projectId={projectId}
                projectType={canvasProjectType}
                metamodelSetup={
                  canvasProjectType === "metamodel"
                    ? (project.metamodelSetup as MetamodelSetup | null)
                    : null
                }
                referencedMetamodelIds={editingMetamodelPattern ? [project.id] : selectedMetamodelIds}
                referencedMetamodels={editingMetamodelPattern ? [project, ...referencedMetamodels] : referencedMetamodels}
                displayMode={diagramDisplayMode}
                onDisplayModeChange={(mode) => {
                  setDiagramDisplayMode(mode);
                  if (mode === "table") emitTutorialSignal("table-mode");
                }}
                isTutorialProject={tutorialCoach.active && tutorialCoach.place !== "elsewhere"}
              />
            ) : (
              <div className="flex-1 overflow-y-auto bg-slate-50/30 p-4 md:p-8">
                <div className="max-w-5xl mx-auto space-y-8">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div>
                      <h2 className="text-3xl font-bold tracking-tight text-foreground">
                        Views
                      </h2>
                      <p className="text-muted-foreground mt-1">
                        Open a diagram or create one to start modeling.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {views && views.some((view) => view.viewType !== "pattern") && (
                        <Button
                          onClick={() => setLocation(`/project/${projectId}/3d`)}
                          size="lg"
                          variant="outline"
                          className="gap-2"
                          title="All diagrams of this project and of its metamodels, in 3D (an experiment)"
                          data-testid="button-open-3d-hero"
                        >
                          <Rotate3d className="w-5 h-5" />
                          3D view
                        </Button>
                      )}
                      <Button
                        onClick={() => setIsCreateViewOpen(true)}
                        size="lg"
                        className="shadow-lg shadow-primary/20 hover:shadow-xl hover:shadow-primary/30 transition-all gap-2"
                        data-testid="button-create-view-hero"
                      >
                        <Plus className="w-5 h-5" />
                        New diagram
                      </Button>
                    </div>
                  </div>

                  {views && views.length > 0 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 md:gap-6">
                      {views.map((view) => (
                        <div key={view.id} className="relative group">
                          <Link href={`/project/${projectId}/view/${view.id}`}>
                            <Card
                              className="hover-elevate cursor-pointer border-border/60 transition-all group-hover:border-primary/30 h-full flex flex-col"
                              data-testid={`card-view-${view.id}`}
                            >
                              <CardHeader className="pb-3">
                                <div className="flex items-center gap-3 mb-2">
                                  <div className="p-2 rounded-md bg-primary/10 text-primary group-hover:bg-primary/20 transition-colors">
                                    <Layers className="w-5 h-5" />
                                  </div>
                                  <CardTitle className="text-lg group-hover:text-primary transition-colors">
                                    {view.name}
                                  </CardTitle>
                                </div>
                                <CardDescription className="line-clamp-2">
                                  {view.description ||
                                    "No description provided."}
                                </CardDescription>
                              </CardHeader>
                              <CardFooter className="mt-auto pt-4 border-t text-xs text-muted-foreground flex justify-between items-center">
                                <span>
                                  Created{" "}
                                  {view.createdAt
                                    ? format(
                                        new Date(view.createdAt),
                                        "MMM d, yyyy",
                                      )
                                    : "Recently"}
                                </span>
                                <ArrowRight className="w-4 h-4 opacity-0 group-hover:opacity-100 transition-opacity" />
                              </CardFooter>
                            </Card>
                          </Link>
                          <Button
                            variant="secondary"
                            size="icon"
                            className="absolute top-2 right-2 h-8 w-8 rounded-full shadow-md opacity-0 group-hover:opacity-100 transition-all hover:bg-primary hover:text-white z-10"
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setEditingView(view);
                            }}
                            data-testid={`button-configure-view-${view.id}`}
                          >
                            <Settings2 className="w-4 h-4" />
                          </Button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="text-center py-20 bg-card rounded-2xl border border-dashed border-border flex flex-col items-center">
                      <div className="w-16 h-16 bg-muted rounded-full flex items-center justify-center mb-4 text-muted-foreground">
                        <Layers className="w-8 h-8 opacity-50" />
                      </div>
                      <h3 className="text-xl font-medium">
                        No diagrams yet
                      </h3>
                      <p className="text-muted-foreground mt-1 max-w-sm mx-auto">
                        This project is empty. Create your first diagram to
                        get started.
                      </p>
                    </div>
                  )}
                </div>
              </div>
            )}
            </div>
            {/*
              Patterns are edited apart from the model and have no timeline. In a guided tutorial's
              own projects the screen belongs to the lesson (the coach already takes part of the
              canvas), so the timeline stays out of the way until the tutorial is over; its steps
              are recorded all the same.
            */}
            {!isSpaceView && currentView?.viewType !== "pattern" && !(tutorialCoach.active && tutorialCoach.place !== "elsewhere") && (
              <ModelingTimeline
                projectId={projectId}
                viewId={viewId}
                marker={timelineMarker}
                onMarkerChange={handleTimelineMarkerChange}
                views={views ?? []}
                onOpenView={(id) => setLocation(`/project/${projectId}/view/${id}`)}
              />
            )}
          </main>
        </SidebarInset>

        <CreateViewDialog
          open={isCreateViewOpen}
          onOpenChange={setIsCreateViewOpen}
          projectId={projectId}
        />
        <MountWhenOpened open={!!editingView}>
          <EditViewDialog
          view={editingView}
          open={!!editingView}
          onOpenChange={(open) => !open && setEditingView(null)}
        />
        </MountWhenOpened>
        {tutorialCoach.active && tutorialCoach.progress && tutorialCoach.place && tutorialCoach.definition && (
          <TutorialCoach
            tutorial={tutorialCoach.definition}
            progress={tutorialCoach.progress}
            place={tutorialCoach.place}
            noCopy={tutorialCoach.noCopy}
            removedProjects={tutorialCoach.removedProjects}
            placeName={tutorialCoach.placeName}
            diagram={tutorialCoach.diagram}
            diagrams={tutorialCoach.diagrams}
            onShowMe={(step) => void tutorialCoach.showMe(step)}
            onOpenStepDiagram={(step) => void tutorialCoach.openStepDiagram(step)}
            onHintShown={tutorialCoach.noteHint}
            onSkip={tutorialCoach.skip}
            onReturnToSkipped={tutorialCoach.returnToSkipped}
            onAnswer={tutorialCoach.answer}
            onCloseRecap={tutorialCoach.closeRecap}
            onRestart={async () => {
              try {
                await tutorialCoach.restart();
              } catch (error) {
                toast({
                  title: "Could not start the tutorial over",
                  description: error instanceof Error ? error.message : undefined,
                  variant: "destructive",
                });
              }
            }}
            onCollapsedChange={tutorialCoach.setCollapsed}
            onStartOwnProject={() => tutorialCoach.navigate("/projects?startTemplate=blank")}
            onShowTutorials={() => tutorialCoach.navigate("/projects")}
            onRemoveTutorial={async () => {
              try {
                await tutorialCoach.remove();
                setLocation("/projects");
              } catch (error) {
                toast({
                  title: "Could not remove the tutorial projects",
                  description: error instanceof Error ? error.message : undefined,
                  variant: "destructive",
                });
              }
            }}
          />
        )}
      </div>
    </SidebarProvider>
    </ProjectSymbolsProvider>
  );
}
