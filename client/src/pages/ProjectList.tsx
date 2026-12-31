import { DEFAULT_LOCAL_USER_NAME } from "@shared/authorization";
import { TutorialCard, TutorialCards, tutorialOverview, useStoredTutorialProgress } from "@/components/tutorial/TutorialCard";
import { TUTORIALS, type TutorialDefinition } from "@shared/tutorial";
import { TutorialCoach } from "@/components/tutorial/TutorialCoach";
import { useTutorialCoachOnProjectList } from "@/components/tutorial/useTutorialCoach";
import { WorkspaceUnavailable } from "@/components/WorkspaceUnavailable";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { formatDateAndTime, formatTimeAgo } from "@/lib/dates";
import {
  Activity,
  ArrowDownRight,
  Box,
  Clock3,
  Copy,
  Download,
  Folder,
  Layers,
  Library,
  Link2,
  Plus,
  PlusSquare,
  Search,
  Settings2,
  Trash2,
  Upload,
} from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { getAppConfig } from "@/lib/app-config";
import {
  useDeleteProject,
  useImportProject,
  useImportEcore,
  useProjects,
  useUpdateProject,
} from "@/hooks/use-projects";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Card,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { api } from "@shared/routes";
import { backupSizeProblem } from "@shared/import-limits";
import { apiCall } from "@/lib/api-client";
import { ImportMetamodelsDialog, type ComparedMetamodel } from "@/components/projects/ImportMetamodelsDialog";
import { isWorkspaceBackup } from "@shared/project-file";
import { BLANK_MODEL, BLANK_OPTIONS, newModelOf, startAskedFor } from "@/lib/project-starts";
import {
  getRecentProjects,
  rememberRecentProject,
  type RecentProject,
} from "@/lib/recent-projects";
import type { Project, ProjectType } from "@shared/schema";
import { ProjectCreateDialog } from "@/components/projects/ProjectCreateDialog";
import { MetamodelLibraryDialog } from "@/components/projects/MetamodelLibraryDialog";
import { useProjectCreation, type CreateProjectRequest, type CreatedProject } from "@/components/projects/useProjectCreation";
import { ProjectEditDialog } from "@/components/projects/ProjectEditDialog";
import { metamodelSetupDraftOf, type MetamodelSetupDraft } from "@/components/projects/MetamodelSetupFields";
import { normalizeMetamodelSetup } from "@shared/metamodel-setup";
import { getProjectTypeMeta } from "@/components/projects/project-types";
import { ThemeSwitch } from "@/components/theme/ThemeSwitch";

type ProjectSort = "edited" | "name" | "created";
const SORT_STORAGE_KEY = "symlit.project-sort";

function sortProjects(projects: Project[], sortBy: ProjectSort): Project[] {
  const time = (value: Date | string | null | undefined) => (value ? new Date(value).getTime() : 0);
  return [...projects].sort((a, b) => {
    if (sortBy === "name") return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    if (sortBy === "created") return time(b.createdAt) - time(a.createdAt) || b.id - a.id;
    return time(b.updatedAt ?? b.createdAt) - time(a.updatedAt ?? a.createdAt) || b.id - a.id;
  });
}

function RecentProjectCard({
  project,
  openedAt,
}: {
  project: Project;
  openedAt: number;
}) {
  const typeMeta = getProjectTypeMeta(project.projectType);
  const TypeIcon = typeMeta.icon;

  return (
    <Card
      className="group relative min-w-[245px] border-border/60 bg-card/80 p-4 transition-all focus-within:border-primary/40 focus-within:ring-2 focus-within:ring-ring hover:-translate-y-0.5 hover:border-primary/30 hover:shadow-lg sm:min-w-[270px]"
      data-testid={`recent-project-${project.id}`}
    >
      <div className="flex items-start gap-3">
        <div className={`rounded-xl p-2.5 ${typeMeta.iconClassName}`}>
          <TypeIcon className="h-4 w-4" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">
            {/* A real link (opens in a new tab, shows its address); it covers the whole card. */}
            <Link
              href={`/project/${project.id}`}
              className="outline-none after:absolute after:inset-0 after:rounded-[inherit]"
              aria-label={`Open recent project ${project.name}`}
              onClick={() => rememberRecentProject(project.userId, project.id)}
            >
              {project.name}
            </Link>
          </p>
          <div className="mt-2 flex items-center gap-2">
            <Badge
              variant="outline"
              className={`h-5 px-1.5 text-[10px] ${typeMeta.badgeClassName}`}
            >
              {typeMeta.label}
            </Badge>
            <span className="truncate text-xs text-muted-foreground">
              {openedAt > 0
                ? formatTimeAgo(openedAt)
                : "Recently opened"}
            </span>
          </div>
        </div>
        <ArrowDownRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:translate-y-0.5 group-hover:text-primary" />
      </div>
    </Card>
  );
}

function ProjectCard({
  project,
  onDelete,
  onEdit,
  onDuplicate,
  onNewModel,
  allProjects,
}: {
  project: Project;
  onDelete: (id: number) => void;
  onEdit: (project: Project) => void;
  onDuplicate: (project: Project) => void;
  onNewModel: (metamodel: Project) => void;
  allProjects?: Project[];
}) {
  const referencedMetamodels =
    allProjects?.filter((candidate) =>
      (project.referencedMetamodels ?? []).includes(candidate.id),
    ) ?? [];
  const typeMeta = getProjectTypeMeta(project.projectType);
  const TypeIcon = typeMeta.icon;
  // Projects that would lose their types when this metamodel is deleted.
  const dependents =
    project.projectType === "metamodel"
      ? (allProjects?.filter((candidate) =>
          (candidate.referencedMetamodels ?? []).includes(project.id),
        ) ?? [])
      : [];
  const changedAt = project.updatedAt ?? project.createdAt;

  return (
    <Card
      className="group relative flex h-full flex-col overflow-hidden border-border/60 transition-all duration-300 focus-within:ring-2 focus-within:ring-ring hover:-translate-y-1 hover:shadow-xl"
      data-testid={`card-project-${project.id}`}
    >
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-2">
          <div className={`mb-3 rounded-xl p-2.5 ${typeMeta.iconClassName}`}>
            <TypeIcon className="h-5 w-5" />
          </div>
          <div className="relative z-10 flex items-center gap-1">
            {project.projectType === "metamodel" && (
              <Button
                variant="ghost"
                size="icon"
                className="text-muted-foreground opacity-100 transition-all hover:text-primary sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
                onClick={(event) => {
                  event.stopPropagation();
                  onNewModel(project);
                }}
                title="New model from this metamodel"
                aria-label={`New model from ${project.name}`}
                data-testid={`button-new-model-${project.id}`}
              >
                <PlusSquare className="h-4 w-4" />
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon"
              className="text-muted-foreground opacity-100 transition-all hover:text-primary sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
              onClick={(event) => {
                event.stopPropagation();
                onDuplicate(project);
              }}
              title="Duplicate"
              aria-label={`Duplicate ${project.name}`}
              data-testid={`button-duplicate-project-${project.id}`}
            >
              <Copy className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="text-muted-foreground opacity-100 transition-all hover:text-primary sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
              onClick={(event) => {
                event.stopPropagation();
                onEdit(project);
              }}
              data-testid={`button-edit-project-${project.id}`}
              aria-label={`Edit project ${project.name}`}
            >
              <Settings2 className="h-4 w-4" />
            </Button>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-muted-foreground opacity-100 transition-all hover:text-destructive sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
                  onClick={(event) => event.stopPropagation()}
                  data-testid={`button-delete-project-${project.id}`}
                  aria-label={`Delete project ${project.name}`}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Delete Project?</AlertDialogTitle>
                  <AlertDialogDescription>
                    This will permanently delete "{project.name}" and all its
                    diagrams. This action cannot be undone.
                  </AlertDialogDescription>
                  {dependents.length > 0 && (
                    <div
                      className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
                      data-testid="delete-project-dependents"
                    >
                      <p className="font-medium">
                        {dependents.length === 1 ? "1 project uses" : `${dependents.length} projects use`} this
                        metamodel:
                      </p>
                      <ul className="mt-1 list-disc pl-5">
                        {dependents.map((dependent) => (
                          <li key={dependent.id}>{dependent.name}</li>
                        ))}
                      </ul>
                      <p className="mt-2">
                        Their elements stay, but lose their types, and types from this metamodel placed in
                        their diagrams disappear. Export this metamodel first if you may need it again.
                      </p>
                    </div>
                  )}
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction
                    className="bg-destructive hover:bg-destructive/90"
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      onDelete(project.id);
                    }}
                    data-testid="button-confirm-delete"
                  >
                    Delete
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        </div>
        <CardTitle className="text-xl">
          {/* A real link (opens in a new tab, shows its address); it covers the whole card. */}
          <Link
            href={`/project/${project.id}`}
            className="outline-none after:absolute after:inset-0"
            aria-label={`Open project ${project.name}`}
            onClick={() => rememberRecentProject(project.userId, project.id)}
          >
            {project.name}
          </Link>
          {project.shareToken ? (
            <Link2
              className="ml-2 inline h-4 w-4 align-middle text-primary"
              aria-label="Shared by a public link"
              data-testid={`icon-project-shared-${project.id}`}
            >
              <title>Shared by a public link</title>
            </Link2>
          ) : null}
        </CardTitle>
        {project.description && (
          <CardDescription className="mb-2 line-clamp-2">{project.description}</CardDescription>
        )}
        {referencedMetamodels.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {referencedMetamodels.map((referenced) => (
              <Badge
                key={referenced.id}
                variant="secondary"
                className="h-5 border-violet-200 bg-violet-50 px-1.5 text-[10px] text-violet-700"
              >
                {referenced.name}
              </Badge>
            ))}
          </div>
        )}
      </CardHeader>
      <CardFooter className="mt-auto flex items-center justify-between gap-2 border-t bg-slate-50/50 pt-4 text-sm text-muted-foreground">
        <span title={changedAt ? formatDateAndTime(changedAt) : undefined}>
          {changedAt
            ? `Edited ${formatTimeAgo(changedAt)}`
            : "Unknown date"}
        </span>
        <ArrowDownRight className="h-3.5 w-3.5 opacity-0 transition-opacity group-hover:opacity-100" />
      </CardFooter>
    </Card>
  );
}

/**
 * The top of the page while there is nothing to continue: one suggested
 * tutorial, and beside it the ways to start a project of one's own.
 */
function StartPanel({
  tutorial,
  startHere,
  projects,
  onSelectStart,
  onOpenLibrary,
  onImport,
}: {
  /** The tutorial to suggest; none once all are done or begun. */
  tutorial: TutorialDefinition | null;
  startHere: boolean;
  projects: Project[] | undefined;
  onSelectStart: (startId: string) => void;
  onOpenLibrary: () => void;
  onImport: () => void;
}) {
  return (
    <section aria-labelledby="start-heading" className="space-y-4" data-testid="start-panel">
      <div className="max-w-3xl">
        <h2 id="start-heading" className="text-lg font-semibold tracking-tight">
          Model a system in your own vocabulary
        </h2>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">
          First define the types of things you care about and how they may relate: a metamodel. Then build models from
          them, calculate with their attributes, and let rules check the result.
        </p>
      </div>
      <div className={tutorial ? "grid gap-4 lg:grid-cols-5" : undefined}>
        {tutorial && (
          <div className="lg:col-span-3">
            <TutorialCard
              tutorial={tutorial}
              number={TUTORIALS.indexOf(tutorial) + 1}
              projects={projects}
              startHere={startHere}
              featured
            />
          </div>
        )}
        <div className="rounded-2xl border bg-card p-5 lg:col-span-2">
          <h3 className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            {tutorial ? "Or start your own" : "Start a project"}
          </h3>
          <div className={tutorial ? "mt-3 grid gap-1" : "mt-3 grid gap-1 sm:grid-cols-2 lg:grid-cols-3"}>
            {BLANK_OPTIONS.map((option) => {
              const meta = getProjectTypeMeta(option.projectType);
              const Icon = meta.icon;
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => onSelectStart(option.id)}
                  className="group flex items-start gap-3 rounded-xl p-2 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  data-testid={`button-template-${option.id}`}
                >
                  <div className={`rounded-lg p-2 ${meta.iconClassName}`}>
                    <Icon className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium leading-5">{option.name}</p>
                    <p className="text-xs leading-4 text-muted-foreground">{option.description}</p>
                  </div>
                  <ArrowDownRight className="mt-1 h-3.5 w-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                </button>
              );
            })}
            <button
              type="button"
              onClick={onOpenLibrary}
              className="group flex items-start gap-3 rounded-xl p-2 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              data-testid="button-open-library-from-start"
            >
              <div className="rounded-lg bg-primary/10 p-2 text-primary">
                <Library className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium leading-5">Ready-made metamodel</p>
                <p className="text-xs leading-4 text-muted-foreground">
                  PPR, requirements or Process FMEA from the library, with an example model if you like.
                </p>
              </div>
              <ArrowDownRight className="mt-1 h-3.5 w-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
            </button>
          </div>
          <p className="mt-3 border-t pt-3 text-xs text-muted-foreground">
            Have a project file, an Ecore model or an XMI?{" "}
            <button type="button" className="font-medium text-primary underline-offset-2 hover:underline" onClick={onImport}>
              Import it
            </button>
          </p>
        </div>
      </div>
    </section>
  );
}

function ProjectGrid({
  projects,
  onDelete,
  onEdit,
  onDuplicate,
  onNewModel,
  isLoading,
  allProjects,
}: {
  projects?: Project[];
  onDelete: (id: number) => void;
  onEdit: (project: Project) => void;
  onDuplicate: (project: Project) => void;
  onNewModel: (metamodel: Project) => void;
  isLoading: boolean;
  allProjects?: Project[];
}) {
  if (isLoading) {
    return (
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
        {[1, 2, 3].map((index) => (
          <div
            key={index}
            className="h-48 animate-pulse rounded-xl bg-slate-200"
          />
        ))}
      </div>
    );
  }
  if (!projects?.length) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-300 bg-card py-16 text-center">
        <Folder className="mx-auto mb-3 h-7 w-7 text-slate-400" />
        <h3 className="text-base font-medium text-foreground">No project matches</h3>
        <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
          Try another search, or look under All.
        </p>
      </div>
    );
  }
  return (
    <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
      {projects.map((project, index) => (
        <div
          key={project.id}
          className="duration-300 animate-in fade-in-0 slide-in-from-bottom-5 fill-mode-both"
          style={{ animationDelay: `${index * 50}ms` }}
        >
          <ProjectCard
            project={project}
            onDelete={onDelete}
            onEdit={onEdit}
            onDuplicate={onDuplicate}
            onNewModel={onNewModel}
            allProjects={allProjects}
          />
        </div>
      ))}
    </div>
  );
}

export default function ProjectList() {
  const {
    user,
    userId,
    isLoading: authLoading,
    refreshSession,
    authKind,
    signOutUrl,
  } = useAuth();
  const appConfig = getAppConfig();
  const [, setLocation] = useLocation();
  const { data: projects, isLoading } = useProjects(userId);
  // A running tutorial can have steps that happen on this page.
  const tutorialCoach = useTutorialCoachOnProjectList(projects);
  // The page arranges itself by the tutorials' progress (tutorialOverview below).
  useStoredTutorialProgress();
  const { create, duplicate } = useProjectCreation();
  const deleteProject = useDeleteProject();
  const updateProject = useUpdateProject();
  const { toast } = useToast();
  // The sort choice is a personal preference: remembered in this browser.
  const [sortBy, setSortByState] = useState<ProjectSort>(() => {
    try {
      const stored = window.localStorage.getItem(SORT_STORAGE_KEY);
      return stored === "name" || stored === "created" ? stored : "edited";
    } catch {
      return "edited";
    }
  });
  const setSortBy = (value: ProjectSort) => {
    setSortByState(value);
    try {
      window.localStorage.setItem(SORT_STORAGE_KEY, value);
    } catch {
      // Storage can be unavailable (private window); the choice then lasts for this visit.
    }
  };
  const importProject = useImportProject();
  const [isBackingUp, setBackingUp] = useState(false);
  const [isCheckingImport, setCheckingImport] = useState(false);
  // A file whose metamodels the workspace has already: which to use is asked first.
  const [importChoice, setImportChoice] = useState<{ content: unknown; metamodels: ComparedMetamodel[] } | null>(null);
  const importEcore = useImportEcore();
  const isImporting = isCheckingImport || importProject.isPending || importEcore.isPending;
  const importInputRef = useRef<HTMLInputElement>(null);

  const [search, setSearch] = useState("");
  const [activeTab, setActiveTab] = useState<"all" | ProjectType>("all");
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [editProjectName, setEditProjectName] = useState("");
  const [editProjectDesc, setEditProjectDesc] = useState("");
  const [editMetamodelSetup, setEditMetamodelSetup] = useState<MetamodelSetupDraft | null>(null);
  const [recentProjectEntries, setRecentProjectEntries] = useState<RecentProject[]>([]);
  // The create dialog: open, optionally on a given start (and metamodel).
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [createDialog, setCreateDialog] = useState<{ open: boolean; start?: string; basedOn?: number | null }>({
    open: false,
  });

  useEffect(() => {
    if (editingProject) {
      setEditProjectName(editingProject.name);
      setEditProjectDesc(editingProject.description || "");
      setEditMetamodelSetup(editingProject.projectType === "metamodel" ? metamodelSetupDraftOf(editingProject.metamodelSetup) : null);
    }
  }, [editingProject]);

  useEffect(() => {
    setRecentProjectEntries(getRecentProjects(userId));
  }, [userId]);

  useEffect(() => {
    if (authLoading || !userId || typeof window === "undefined") return;
    // From a metamodel's table: a model of it (#608).
    const metamodelId = newModelOf(window.location.search);
    const asked = startAskedFor(window.location.search);
    if (metamodelId === null && !asked) return;
    setCreateDialog(metamodelId === null ? { open: true, ...asked } : { open: true, start: BLANK_MODEL, basedOn: metamodelId });
    window.history.replaceState({}, document.title, window.location.pathname);
  }, [authLoading, userId]);

  if (authLoading) return null;
  if (!user) return <WorkspaceUnavailable onRetry={() => void refreshSession()} />;

  /** An Ecore model, a model as XMI, or both (the XMI's metamodel). */
  const handleEcoreImport = async (files: File[]) => {
    const ecoreFile = files.find((file) => /\.ecore$/i.test(file.name));
    // EMF gives the models of a metamodel an ending of their own (`city.library`): beside an Ecore file, any other is one.
    const xmiFile = files.find((file) => /\.xmi$/i.test(file.name)) ?? files.find((file) => ecoreFile && !/\.(ecore|json)$/i.test(file.name));
    try {
      const result = await importEcore.mutateAsync({
        ecore: ecoreFile ? await ecoreFile.text() : undefined,
        xmi: xmiFile ? await xmiFile.text() : undefined,
        name: xmiFile ? xmiFile.name.replace(/\.[^.]+$/, "").replace(/_/g, " ") : undefined,
      });
      const extra = result.createdProjects - 1;
      toast({
        title: `Imported "${result.project.name}"`,
        description: [
          extra > 0 ? `With ${extra} more metamodel${extra === 1 ? "" : "s"}.` : "",
          ...result.notes.slice(0, 3),
          result.notes.length > 3 ? `And ${result.notes.length - 3} more notes.` : "",
        ]
          .filter(Boolean)
          .join(" "),
      });
      setLocation(
        result.firstViewId
          ? `/project/${result.project.id}/view/${result.firstViewId}`
          : `/project/${result.project.id}`,
      );
    } catch (error) {
      toast({
        title: "Import failed",
        description: error instanceof Error ? error.message : "The file could not be imported.",
        variant: "destructive",
      });
    }
  };

  const handleImport = async (file: File) => {
    let content: unknown;
    try {
      content = JSON.parse(await file.text());
    } catch {
      toast({
        title: "Not a project file",
        description: `"${file.name}" is not JSON. Import the file written by Export Project → JSON.`,
        variant: "destructive",
      });
      return;
    }
    if (!isWorkspaceBackup(content)) {
      setCheckingImport(true);
      try {
        const { metamodels } = await apiCall(api.projects.checkImport, { body: content });
        if (metamodels.some((metamodel) => metamodel.existing)) {
          setImportChoice({ content, metamodels });
          return;
        }
        await importContent(content, { metamodels });
        return;
      } catch {
        // The import itself says what is wrong with the file.
      } finally {
        setCheckingImport(false);
      }
    }
    await importContent(content);
  };

  const importContent = async (
    content: unknown,
    { useOwnMetamodels = false, metamodels = [] }: { useOwnMetamodels?: boolean; metamodels?: ComparedMetamodel[] } = {},
  ) => {
    try {
      const result = await importProject.mutateAsync({ file: content, useOwnMetamodels });
      // A workspace backup brings every project back as a new one; the list shows them (#84).
      if (isWorkspaceBackup(content)) {
        toast({
          title: `Restored ${result.createdProjects} project${result.createdProjects === 1 ? "" : "s"} from the backup`,
          description: "They were added as new projects next to the ones you have.",
        });
        return;
      }
      const extra = result.createdProjects - 1;
      toast({
        title: `Imported "${result.project.name}"`,
        description: [
          extra > 0
            ? `It brought ${extra} metamodel${extra === 1 ? "" : "s"} along; they were added as new projects.`
            : "It was added as a new project.",
          ...(result.usedMetamodels.length > 0 ? [`It uses your ${result.usedMetamodels.map((name) => `"${name}"`).join(" and ")}.`] : []),
          ...metamodels.flatMap(({ name, difference }) => (difference ? [`Your "${name}" could not be used: ${difference}.`] : [])),
        ].join(" "),
      });
      setLocation(
        result.firstViewId
          ? `/project/${result.project.id}/view/${result.firstViewId}`
          : `/project/${result.project.id}`,
      );
    } catch (error) {
      toast({
        title: "Import failed",
        description: error instanceof Error ? error.message : "The file could not be imported.",
        variant: "destructive",
      });
    }
  };

  /** Downloads every project of the workspace as one file, which Import reads back (#84). */
  const handleBackup = async () => {
    setBackingUp(true);
    try {
      const res = await apiRequest(api.projects.backup.method, api.projects.backup.path);
      const blob = await res.blob();
      const match = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") || "");
      const blobUrl = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = blobUrl;
      link.download = match?.[1] || "symlit-workspace.json";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(blobUrl);
      const problem = backupSizeProblem(JSON.parse(await blob.text()));
      if (problem) {
        toast({ title: "Backup created, but too large to import", description: problem, variant: "destructive" });
        return;
      }
      toast({ title: "Backup created", description: "Every project is in the file. Import restores them as new projects.", duration: 3000 });
    } catch (error) {
      toast({
        title: "Backup failed",
        description: error instanceof Error ? error.message : "The workspace could not be backed up.",
        variant: "destructive",
      });
    } finally {
      setBackingUp(false);
    }
  };

  const openCreateDialog = (start?: string, basedOn?: number | null) =>
    setCreateDialog({ open: true, start, basedOn });

  const opened = (result: CreatedProject, message: string) => {
    if (userId) rememberRecentProject(userId, result.project.id);
    toast({ title: message, description: `${result.project.name} is ready.` });
    setLocation(
      result.firstViewId
        ? `/project/${result.project.id}/view/${result.firstViewId}`
        : `/project/${result.project.id}`,
    );
  };

  const handleCreate = async (request: CreateProjectRequest) => {
    try {
      const result = await create.mutateAsync(request);
      setCreateDialog({ open: false });
      opened(result, "Project created");
    } catch (error) {
      toast({
        title: "Could not create the project",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    }
  };

  const handleDuplicate = async (project: Project) => {
    try {
      opened(await duplicate.mutateAsync(project), "Project duplicated");
    } catch (error) {
      toast({
        title: "Could not duplicate the project",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    }
  };

  const handleDelete = (id: number) => {
    // One delete at a time: a second click while the first runs would be answered "not found".
    if (!userId || deleteProject.isPending) return;
    deleteProject.mutate(
      { id, userId },
      {
        // The dialog stays open, so the project can be deleted again or kept.
        onError: (error) =>
          toast({
            title: "Could not delete the project",
            description: error instanceof Error ? error.message : "Please try again.",
            variant: "destructive",
          }),
      },
    );
  };

  const handleEditSave = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editingProject || !editProjectName.trim()) return;
    try {
      await updateProject.mutateAsync({
        id: editingProject.id,
        name: editProjectName.trim(),
        description: editProjectDesc.trim(),
        ...(editingProject.projectType === "metamodel" && editMetamodelSetup
          ? { metamodelSetup: normalizeMetamodelSetup({ version: 1, ...editMetamodelSetup, ecore: normalizeMetamodelSetup(editingProject.metamodelSetup)?.ecore }) }
          : {}),
      });
      toast({ title: "Project updated", description: "Project details were saved." });
      setEditingProject(null);
    } catch (error) {
      toast({
        title: "Update failed",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    }
  };

  const visibleProjects = projects;
  const filteredProjects = visibleProjects?.filter((project) => {
    const query = search.toLowerCase();
    return (
      (project.name.toLowerCase().includes(query) ||
        project.description?.toLowerCase().includes(query)) &&
      (activeTab === "all" || project.projectType === activeTab)
    );
  });
  const sortedProjects = filteredProjects ? sortProjects(filteredProjects, sortBy) : filteredProjects;
  const metamodelCount = visibleProjects?.filter((p) => p.projectType === "metamodel").length ?? 0;
  const instanceCount = visibleProjects?.filter((p) => p.projectType === "instance").length ?? 0;
  const recentProjects = recentProjectEntries
    .map((entry) => {
      const project = visibleProjects?.find((candidate) => candidate.id === entry.projectId);
      return project ? { project, openedAt: entry.openedAt } : null;
    })
    .filter((entry): entry is { project: Project; openedAt: number } => Boolean(entry));

  const hasProjects = !!visibleProjects?.length;
  const tutorials = tutorialOverview(projects);
  // Nothing to continue yet: no project, or only ones that were never opened
  // here and no tutorial begun. The page then leads with how to start.
  const showStart = !isLoading && (!hasProjects || (tutorials.newcomer && recentProjects.length === 0));
  // The tutorials come before the projects while someone is learning, and after them otherwise.
  const tutorialsFirst = showStart || tutorials.running;
  const tutorialCards = (
    <TutorialCards projects={projects} featuredId={showStart ? tutorials.next?.id : undefined} />
  );

  return (
    <div className="min-h-screen bg-background p-4 sm:p-6 md:p-10">
      <div className="mx-auto max-w-7xl space-y-7">
        {/* A compact header: the projects themselves should be visible without scrolling. */}
        <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <Activity className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-2xl font-semibold tracking-tight text-foreground">
                  {/* Greet by the configured name (SYMLIT_USER_NAME), not the internal login; the default name is no name. */}
                  Good to see you
                  {user.displayName && user.displayName !== DEFAULT_LOCAL_USER_NAME ? `, ${user.displayName}` : ""}.
                </h1>
                <span
                  className="rounded-full border border-primary/20 bg-primary/5 px-2.5 py-0.5 text-xs font-medium text-primary"
                  title={
                    authKind === "browser"
                      ? "Your projects are stored on the server for this browser. Use Back up all to keep a copy or to move them to another browser."
                      : undefined
                  }
                  data-testid="badge-workspace-kind"
                >
                  {authKind === "browser" ? "Workspace in this browser" : appConfig.edition === "hosted" ? "Your workspace" : "Local workspace"}
                </span>
              </div>
              <p className="text-sm text-muted-foreground">Your Symlit projects: metamodels and the models built from them.</p>
            </div>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <ThemeSwitch className="self-start sm:mr-1 sm:self-auto" />
            <input
              ref={importInputRef}
              type="file"
              accept="application/json,.json,.ecore,.xmi,.xml"
              multiple
              className="hidden"
              aria-label="Project file to import"
              data-testid="input-import-project"
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                event.target.value = "";
                if (files.some((file) => /\.(ecore|xmi)$/i.test(file.name))) void handleEcoreImport(files);
                else if (files[0]) void handleImport(files[0]);
              }}
            />
            <Button
              variant="outline"
              className="w-full sm:w-auto"
              disabled={isImporting}
              onClick={() => importInputRef.current?.click()}
              title="Open a project file (a JSON export), an Ecore model, or a model as XMI (with its .ecore) as a new project"
              data-testid="button-import-project"
            >
              <Upload className="mr-2 h-4 w-4" />
              {isImporting ? "Importing…" : "Import"}
            </Button>
            {hasProjects && <Button
              variant="outline"
              className="w-full sm:w-auto"
              disabled={isBackingUp}
              onClick={() => void handleBackup()}
              title="Download every project of this workspace as one file; Import restores them"
              data-testid="button-backup-workspace"
            >
              <Download className="mr-2 h-4 w-4" />
              {isBackingUp ? "Backing up…" : "Back up all"}
            </Button>}
            <Button
              variant="outline"
              className="w-full sm:w-auto"
              onClick={() => setLibraryOpen(true)}
              title="Verified metamodels (PPR, requirements, Process FMEA) to copy into your projects"
              data-testid="button-open-library"
            >
              <Library className="mr-2 h-4 w-4" />
              Library
            </Button>
            <Button onClick={() => openCreateDialog()} className="w-full sm:w-auto" data-testid="button-new-project">
              <Plus className="mr-2 h-4 w-4" />
              New project
            </Button>
          </div>
        </header>

        {showStart && (
          <StartPanel
            tutorial={tutorials.next}
            startHere={tutorials.newcomer}
            projects={projects}
            onSelectStart={openCreateDialog}
            onOpenLibrary={() => setLibraryOpen(true)}
            onImport={() => importInputRef.current?.click()}
          />
        )}

        {tutorialsFirst && tutorialCards}

        {!search.trim() && activeTab === "all" && recentProjects.length > 0 && (
          <section aria-labelledby="recent-projects-heading" className="space-y-3">
            <div className="flex items-center gap-2">
              <Clock3 className="h-4 w-4 text-primary" />
              <h2 id="recent-projects-heading" className="text-sm font-semibold tracking-tight">Continue where you left off</h2>
              <span className="text-xs text-muted-foreground">Recent projects</span>
            </div>
            <div className="flex gap-4 overflow-x-auto pb-2">
              {recentProjects.map(({ project, openedAt }) => <RecentProjectCard key={project.id} project={project} openedAt={openedAt} />)}
            </div>
          </section>
        )}

        {hasProjects && <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as "all" | ProjectType)} className="w-full">
          <div className="flex flex-col gap-4 rounded-2xl border border-border/60 bg-card/60 p-3 md:flex-row md:items-center md:justify-between">
            <div className="relative w-full md:max-w-md">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input className="border-slate-200 bg-background pl-10" placeholder="Search by name or description..." value={search} onChange={(event) => setSearch(event.target.value)} aria-label="Search projects by name or description" data-testid="input-search-projects" />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Select value={sortBy} onValueChange={(value) => setSortBy(value as ProjectSort)}>
                <SelectTrigger className="h-9 w-[170px] text-xs md:text-sm" aria-label="Sort projects" data-testid="select-sort-projects">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="edited">Last edited first</SelectItem>
                  <SelectItem value="name">Name (A–Z)</SelectItem>
                  <SelectItem value="created">Newest first</SelectItem>
                </SelectContent>
              </Select>
              <span className="hidden text-xs font-medium text-muted-foreground sm:inline">Filter:</span>
              <TabsList className="flex h-auto w-full justify-start gap-1 overflow-x-auto rounded-lg bg-muted/50 p-1 md:w-auto">
                <TabsTrigger value="all" data-testid="tab-all" className="flex-1 whitespace-nowrap px-3 py-2 text-xs md:flex-none md:text-sm">All ({visibleProjects?.length ?? 0})</TabsTrigger>
                <TabsTrigger value="metamodel" className="flex flex-1 gap-2 whitespace-nowrap px-3 py-2 text-xs md:flex-none md:text-sm" data-testid="tab-metamodel"><Layers className="h-3.5 w-3.5" />Metamodels ({metamodelCount})</TabsTrigger>
                <TabsTrigger value="instance" className="flex flex-1 gap-2 whitespace-nowrap px-3 py-2 text-xs md:flex-none md:text-sm" data-testid="tab-instance"><Box className="h-3.5 w-3.5" />Models ({instanceCount})</TabsTrigger>
              </TabsList>
            </div>
          </div>
          {(["all", "metamodel", "instance"] as const).map((tab) => (
            <TabsContent key={tab} value={tab}>
              <ProjectGrid
                projects={sortedProjects}
                onDelete={handleDelete}
                onEdit={setEditingProject}
                onDuplicate={(project) => void handleDuplicate(project)}
                onNewModel={(metamodel) => openCreateDialog(BLANK_MODEL, metamodel.id)}
                isLoading={isLoading}
                allProjects={visibleProjects}
              />
            </TabsContent>
          ))}
        </Tabs>}

        {!tutorialsFirst && tutorialCards}

        {/* AGPL-3.0 section 13: users of a hosted Symlit are offered its source code. */}
        <footer
          className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-slate-200 pt-4 text-xs text-muted-foreground"
          data-testid="footer-project-list"
        >
          <span>Symlit {appConfig.version}</span>
          <span aria-hidden="true">·</span>
          <span>AGPL-3.0</span>
          {appConfig.sourceUrl ? (
            <>
              <span aria-hidden="true">·</span>
              <a href={appConfig.sourceUrl} target="_blank" rel="noreferrer" className="underline-offset-2 hover:underline">
                Source code
              </a>
            </>
          ) : null}
          {authKind === "browser" ? (
            <span className="sm:ml-auto">
              Your projects are stored on the server for this browser. It finds them again for 30 days after your last visit; Back up all keeps a copy.
            </span>
          ) : null}
          {signOutUrl ? (
            <a href={signOutUrl} className="underline-offset-2 hover:underline sm:ml-auto">
              Sign out
            </a>
          ) : null}
        </footer>
      </div>

      <MetamodelLibraryDialog
        open={libraryOpen}
        onOpenChange={setLibraryOpen}
        onCopied={(result) => {
          setLibraryOpen(false);
          if (userId) rememberRecentProject(userId, result.firstViewProjectId);
          toast({
            title: "Metamodel copied",
            description: result.example
              ? `${result.project.name} is now one of your metamodels, with the example model ${result.example.name} built on it.`
              : `${result.project.name} is now one of your metamodels.`,
          });
          setLocation(
            result.firstViewId
              ? `/project/${result.firstViewProjectId}/view/${result.firstViewId}`
              : `/project/${result.firstViewProjectId}`,
          );
        }}
        onError={(message) => toast({ title: "Could not copy the metamodel", description: message, variant: "destructive" })}
      />
      <ProjectCreateDialog
        open={createDialog.open}
        onOpenChange={(open) => setCreateDialog((current) => ({ ...current, open }))}
        metamodels={(projects ?? []).filter((project) => project.projectType === "metamodel")}
        initialStart={createDialog.start}
        initialBasedOn={createDialog.basedOn ?? null}
        isCreating={create.isPending}
        onCreate={(request) => void handleCreate(request)}
        onOpenLibrary={() => {
          setCreateDialog({ open: false });
          setLibraryOpen(true);
        }}
      />
      {tutorialCoach.active && tutorialCoach.progress && tutorialCoach.definition && (
        <TutorialCoach
          tutorial={tutorialCoach.definition}
          progress={tutorialCoach.progress}
          place={tutorialCoach.place}
          noCopy={tutorialCoach.noCopy}
          removedProjects={tutorialCoach.removedProjects}
          onShowMe={(step) => void tutorialCoach.showMe(step)}
          onOpenStepDiagram={(step) => void tutorialCoach.openStepDiagram(step)}
          onHintShown={tutorialCoach.noteHint}
          onSkip={tutorialCoach.skip}
          onReturnToSkipped={tutorialCoach.returnToSkipped}
          onAnswer={tutorialCoach.answer}
          onCloseRecap={tutorialCoach.closeRecap}
          onRestart={() => tutorialCoach.restart()}
          onCollapsedChange={tutorialCoach.setCollapsed}
          onStartOwnProject={() => openCreateDialog()}
          onShowTutorials={() => document.getElementById("tutorials-heading")?.scrollIntoView({ block: "center" })}
          onRemoveTutorial={() => void tutorialCoach.remove()}
        />
      )}
      <ImportMetamodelsDialog
        metamodels={importChoice?.metamodels ?? null}
        onClose={() => setImportChoice(null)}
        onChoose={(useOwnMetamodels) => {
          const { content, metamodels } = importChoice!;
          setImportChoice(null);
          void importContent(content, { useOwnMetamodels, metamodels });
        }}
      />
      <ProjectEditDialog
        project={editingProject}
        name={editProjectName}
        description={editProjectDesc}
        isSaving={updateProject.isPending}
        onNameChange={setEditProjectName}
        onDescriptionChange={setEditProjectDesc}
        metamodelSetup={editMetamodelSetup}
        onMetamodelSetupChange={setEditMetamodelSetup}
        onClose={() => setEditingProject(null)}
        onSubmit={handleEditSave}
      />
    </div>
  );
}
