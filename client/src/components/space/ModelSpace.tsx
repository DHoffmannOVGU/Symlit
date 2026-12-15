/*
 * The 3D view (an experiment): the open project's diagrams and the diagrams
 * of the metamodels it builds on, as sheets in space. It reads the saved
 * diagrams and changes nothing; editing stays in the diagram editor.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import {
  ArrowUpRight,
  BarChart3,
  Building2,
  Camera,
  Check,
  Layers3,
  Loader2,
  Rotate3d,
  Scan,
  Share2,
  SlidersHorizontal,
  X,
  ZoomIn,
  type LucideIcon,
} from "lucide-react";
import type { Project } from "@shared/schema";
import { api, buildUrl } from "@shared/routes";
import { readProjectSymbols, type ProjectSymbol } from "@shared/symbols";
import { apiCall } from "@/lib/api-client";
import { apiRequest } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { ElementIcon } from "@/components/symbols/ElementIcon";
import { applyPreferredOrder } from "@/components/layout/sidebar/useViewOrdering";
import {
  buildSpaceModel,
  calculatedFromCsv,
  numberOf,
  numericAttributes,
  projectStack,
  SHEET_TITLE,
  type SpaceArrangement,
  type SpaceAttribute,
  type SpaceElement,
  type SpaceFlowInput,
  type SpaceHeightBy,
  type SpaceModel,
  type SpaceProjectInput,
  type SpaceViewInput,
} from "./space-model";
import { paintSheet, paintTitle, prepareFonts, prepareIcons, readPalette, sheetScales, type SheetPictures, type SpacePalette } from "./sheet-painter";
import { floorMargin, SpaceScene } from "./space-scene";

interface ModelSpaceProps {
  project: Project;
  /** Every project of the workspace: the metamodels the open one builds on are found here. */
  projects: Project[];
  /** The diagram the 3D view was opened from; "Diagram" goes back to it. */
  fromViewId?: number;
}

interface SpaceOptions {
  arrangement: SpaceArrangement;
  spacing: number;
  typeLinks: boolean;
  sameLinks: boolean;
  autoRotate: boolean;
}

const OPTIONS_KEY = "symlit-3d-options";
const VIEW_ORDER_KEY = "mbse.diagram-view-order";
const DEFAULT_OPTIONS: SpaceOptions = { arrangement: "layers", spacing: 1, typeLinks: true, sameLinks: true, autoRotate: false };

function storedOptions(): SpaceOptions {
  try {
    const stored = JSON.parse(window.localStorage.getItem(OPTIONS_KEY) ?? "{}") as Partial<SpaceOptions>;
    return {
      arrangement: stored.arrangement === "tower" ? "tower" : "layers",
      spacing: typeof stored.spacing === "number" ? Math.min(3, Math.max(0.3, stored.spacing)) : 1,
      typeLinks: stored.typeLinks !== false,
      sameLinks: stored.sameLinks !== false,
      // Turning starts on request, never by itself.
      autoRotate: false,
    };
  } catch {
    return DEFAULT_OPTIONS;
  }
}

/** The order the sidebar shows each project's diagrams in. */
function storedViewOrder(): Record<string, string[]> {
  try {
    return JSON.parse(window.localStorage.getItem(VIEW_ORDER_KEY) ?? "{}") as Record<string, string[]>;
  } catch {
    return {};
  }
}

const formatNumber = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 3 });

type AnchoredLabel =
  | { id: string; kind: "floor"; x: number; y: number; z: number; title: string; caption: string; metamodel: boolean }
  /**
   * A diagram's name. It stands where the name is written on the sheet, for
   * as long as that is too small to read and not shown; with `front` it hangs
   * below the sheet's front edge instead and stays.
   */
  | { id: string; kind: "sheet"; x: number; y: number; z: number; title: string; viewId: number; metamodel: boolean; front: boolean };

/**
 * Draws the labels lying over the 3D picture onto a saved picture of it: each
 * label's box, and its texts where and how the page shows them.
 */
function paintLabels(context: CanvasRenderingContext2D, host: HTMLElement, nodes: Iterable<HTMLElement>, scale: number) {
  const origin = host.getBoundingClientRect();
  for (const node of nodes) {
    const box = node.firstElementChild;
    if (!(box instanceof HTMLElement) || node.style.display === "none" || node.style.visibility === "hidden") continue;
    const rect = box.getBoundingClientRect();
    if (rect.width === 0 || rect.right < origin.left || rect.left > origin.right || rect.bottom < origin.top || rect.top > origin.bottom) continue;
    const style = getComputedStyle(box);
    const x = (rect.left - origin.left) * scale;
    const y = (rect.top - origin.top) * scale;
    context.beginPath();
    context.roundRect(x, y, rect.width * scale, rect.height * scale, 6 * scale);
    context.fillStyle = style.backgroundColor;
    context.fill();
    context.lineWidth = scale;
    context.strokeStyle = style.borderTopColor;
    context.stroke();
    for (const part of Array.from(box.querySelectorAll("span"))) {
      const partRect = part.getBoundingClientRect();
      const partStyle = getComputedStyle(part);
      const left = (partRect.left - origin.left) * scale;
      const top = (partRect.top - origin.top) * scale;
      if (!part.textContent) {
        // The dot in front of a diagram's name.
        context.beginPath();
        context.arc(left + (partRect.width * scale) / 2, top + (partRect.height * scale) / 2, (partRect.width * scale) / 2, 0, Math.PI * 2);
        context.fillStyle = partStyle.backgroundColor;
        context.fill();
        continue;
      }
      context.save();
      context.beginPath();
      context.rect(left, top - 2 * scale, partRect.width * scale, (partRect.height + 4) * scale);
      context.clip();
      context.font = `${partStyle.fontWeight} ${Number.parseFloat(partStyle.fontSize) * scale}px ${partStyle.fontFamily}`;
      context.fillStyle = partStyle.color;
      context.textBaseline = "middle";
      const text = partStyle.textTransform === "uppercase" ? part.textContent.toUpperCase() : part.textContent;
      context.fillText(text, left, top + (partRect.height * scale) / 2 + scale * 0.5);
      context.restore();
    }
  }
}

const toolButton = "group/space-button relative h-9 min-w-9 justify-center gap-1.5 overflow-visible bg-background/90 px-2.5 backdrop-blur";
const toolHint =
  "pointer-events-none invisible absolute left-1/2 top-[calc(100%+0.35rem)] z-20 -translate-x-1/2 whitespace-nowrap rounded-md border bg-background/95 px-2 py-1 text-xs font-medium text-foreground opacity-0 shadow-sm transition-opacity duration-200 group-hover/space-button:visible group-hover/space-button:opacity-100 group-focus-visible/space-button:visible group-focus-visible/space-button:opacity-100";

function ToolButton({
  icon: Icon,
  label,
  hint,
  id,
  showLabel = false,
  active = false,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  /** Shown on hover where the label alone does not say enough. */
  hint?: string;
  id: string;
  showLabel?: boolean;
  active?: boolean;
  onClick?: () => void;
}) {
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={onClick}
      aria-label={label}
      aria-pressed={active || undefined}
      data-testid={`button-space-${id}`}
      className={cn(toolButton, !showLabel && "w-9 px-0", active && "border-primary bg-primary/10 text-primary hover:bg-primary/15")}
    >
      <Icon className="h-4 w-4 shrink-0" />
      {showLabel ? <span className="hidden text-xs font-medium xl:inline">{label}</span> : null}
      <span className={cn(toolHint, showLabel && !hint && "xl:hidden")}>{hint ?? label}</span>
    </Button>
  );
}

export function ModelSpace({ project, projects, fromViewId }: ModelSpaceProps) {
  const [, setLocation] = useLocation();
  const [options, setOptions] = useState<SpaceOptions>(storedOptions);
  const [heightBy, setHeightBy] = useState<SpaceHeightBy>("flat");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [hover, setHover] = useState<{ key: string; x: number; y: number } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [sceneReady, setSceneReady] = useState(false);

  const hostRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<SpaceScene | null>(null);
  const labelNodes = useRef(new Map<string, HTMLElement>());
  const labelsRef = useRef<AnchoredLabel[]>([]);
  const openDiagramRef = useRef<(viewId: number) => void>(() => {});

  useEffect(() => {
    window.localStorage.setItem(OPTIONS_KEY, JSON.stringify(options));
  }, [options]);

  // Another project has other attributes to show as heights, and other elements to select.
  useEffect(() => {
    setHeightBy("flat");
    setSelectedKey(null);
  }, [project.id]);

  // --- what is shown: the open project and the metamodels below it ---

  const stack = useMemo(() => {
    const inputs: SpaceProjectInput[] = projects.map((entry) => ({
      id: entry.id,
      name: entry.name,
      projectType: entry.projectType,
      referencedMetamodels: (entry.referencedMetamodels as number[] | null) ?? [],
    }));
    if (!inputs.some((entry) => entry.id === project.id)) {
      inputs.push({ id: project.id, name: project.name, projectType: project.projectType, referencedMetamodels: (project.referencedMetamodels as number[] | null) ?? [] });
    }
    return projectStack(project.id, inputs);
  }, [project, projects]);

  const viewQueries = useQueries({
    queries: stack.map(({ project: entry }) => ({
      queryKey: [api.views.list.path, entry.id],
      queryFn: async () => apiCall(api.views.list, { params: { projectId: entry.id } }),
      staleTime: 0,
    })),
  });
  const viewsPending = viewQueries.some((query) => query.isPending);
  const viewsSignature = viewQueries.map((query) => (query.data ?? []).map((view) => `${view.id}:${view.name}:${view.viewType}`).join(",")).join("|");
  const viewsByProject = useMemo(() => {
    const order = storedViewOrder();
    const map = new Map<number, SpaceViewInput[]>();
    stack.forEach(({ project: entry }, index) => {
      const views = (viewQueries[index]?.data ?? []).filter((view) => view.viewType !== "pattern");
      map.set(
        entry.id,
        applyPreferredOrder(views, (view) => String(view.id), order[String(entry.id)]).map((view) => ({
          id: view.id,
          projectId: view.projectId,
          name: view.name,
          viewType: view.viewType,
        })),
      );
    });
    return map;
    // The queries' data is read when the signature says the diagrams changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stack, viewsSignature]);
  const allViews = useMemo(() => Array.from(viewsByProject.values()).flat(), [viewsByProject]);

  const flowQueries = useQueries({
    queries: allViews.map((view) => ({
      queryKey: [api.flow.get.path, view.id],
      queryFn: async () => apiCall(api.flow.get, { params: { viewId: view.id }, allowNotFound: true }),
      staleTime: 0,
    })),
  });
  const flowsPending = flowQueries.some((query) => query.isPending);
  const loadError = [...viewQueries, ...flowQueries].find((query) => query.error)?.error ?? null;
  // What the diagrams hold, as far as the server tells: it changes when a diagram was saved.
  const flowsSignature = flowQueries.map((query, index) => `${allViews[index]?.id}:${query.data?.revision ?? (query.data ? "loaded" : "none")}`).join("|");
  const flowsByView = useMemo(() => {
    const map = new Map<number, SpaceFlowInput>();
    allViews.forEach((view, index) => {
      const flow = flowQueries[index]?.data;
      if (flow) map.set(view.id, { nodes: flow.nodes, edges: flow.edges });
    });
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allViews, flowsSignature]);

  // What the formulas work out to: the elements export is where the server hands that out.
  const calculatedQuery = useQuery({
    queryKey: [api.projects.export.path, project.id, "calculated", flowsSignature],
    queryFn: async () => {
      const response = await apiRequest(api.projects.export.method, buildUrl(api.projects.export.path, { id: project.id }), { format: "elements-csv" });
      return calculatedFromCsv(await response.text());
    },
    enabled: !viewsPending && !flowsPending && allViews.length > 0,
    staleTime: 0,
  });
  const calculated = calculatedQuery.data;

  const loading = viewsPending || flowsPending || (allViews.length > 0 && calculatedQuery.isPending);

  /** The model laid out the plain way: what the sheets' pictures are drawn from. */
  const baseModel = useMemo(
    () =>
      loading
        ? null
        : buildSpaceModel({ openProjectId: project.id, projects: stack.map((entry) => entry.project), viewsByProject, flowsByView, calculated }),
    [calculated, flowsByView, loading, project.id, stack, viewsByProject],
  );
  const heightChoices = useMemo(() => (baseModel ? numericAttributes(baseModel) : []), [baseModel]);
  const model = useMemo(
    () =>
      baseModel
        ? buildSpaceModel({
            openProjectId: project.id,
            projects: stack.map((entry) => entry.project),
            viewsByProject,
            flowsByView,
            calculated,
            arrangement: options.arrangement,
            spacing: options.spacing,
            heightBy,
          })
        : null,
    [baseModel, calculated, flowsByView, heightBy, options.arrangement, options.spacing, project.id, stack, viewsByProject],
  );

  const symbols = useMemo(() => {
    const ids = new Set(stack.map((entry) => entry.project.id));
    const all: ProjectSymbol[] = [];
    for (const entry of projects) if (ids.has(entry.id)) all.push(...readProjectSymbols(entry.symbols));
    return all;
  }, [projects, stack]);

  // --- the scene ---

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    try {
      const scene = new SpaceScene(host, {
        onHover: (key, at) => setHover(key && at ? { key, x: at.x, y: at.y } : null),
        onSelect: (key) => setSelectedKey(key),
        onOpenElement: (key) => {
          setSelectedKey(key);
          scene.focusElement(key);
        },
        onOpenSheet: (viewId) => openDiagramRef.current(viewId),
      });
      scene.onFrame = () => {
        const width = host.clientWidth;
        for (const label of labelsRef.current) {
          const node = labelNodes.current.get(label.id);
          if (!node) continue;
          const at = scene.toScreen(label.x, label.y, label.z);
          node.style.display = at.visible ? "" : "none";
          // A layer's name ends at its corner; where that would push it out of the picture, it stays inside.
          const x = label.kind === "floor" ? Math.min(Math.max(at.x, node.offsetWidth + 8), width + node.offsetWidth - 8) : at.x;
          node.style.transform = `translate(${Math.round(x)}px, ${Math.round(at.y)}px)`;
          // Close enough to read the name written on the sheet: that one takes over. In the tower the tags
          // hang at the front of every floor and stay.
          node.style.visibility = label.kind === "sheet" && !label.front && scene.isTitleShown(label.viewId) ? "hidden" : "";
        }
      };
      sceneRef.current = scene;
      // For trying things out from the browser's console, and for scripted camera tours.
      (window as unknown as { __symlitSpace?: SpaceScene }).__symlitSpace = scene;
      setSceneReady(true);
      return () => {
        sceneRef.current = null;
        delete (window as unknown as { __symlitSpace?: SpaceScene }).__symlitSpace;
        setSceneReady(false);
        scene.dispose();
      };
    } catch (error) {
      console.error("The 3D view could not start:", error);
      setFailure("This browser could not start 3D graphics (WebGL). The diagrams are still there in 2D.");
    }
  }, []);

  // The sheets' pictures, drawn once per state of the model: laying it out differently reuses them.
  const [pictures, setPictures] = useState<{ base: SpaceModel; byView: Map<number, SheetPictures>; palette: SpacePalette } | null>(null);
  useEffect(() => {
    const scene = sceneRef.current;
    if (!baseModel || !sceneReady || !scene || !hostRef.current) return;
    let cancelled = false;
    const palette = readPalette(hostRef.current);
    void Promise.all([prepareIcons(baseModel.elements.values(), symbols), prepareFonts()]).then(([paintIcon]) => {
      if (cancelled) return;
      const scales = sheetScales(baseModel.sheets, scene.maxTextureSize);
      const byView = new Map<number, SheetPictures>();
      baseModel.sheets.forEach((sheet, index) =>
        byView.set(sheet.viewId, { sheet: paintSheet(sheet, palette, paintIcon, scales[index]), title: paintTitle(sheet, palette) }),
      );
      setPictures({ base: baseModel, byView, palette });
    });
    return () => {
      cancelled = true;
    };
  }, [baseModel, sceneReady, symbols]);

  const shown = useRef<{ base: SpaceModel; arrangement: SpaceArrangement } | null>(null);
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene || !model || !pictures || pictures.base !== baseModel) return;
    // The same model with other distances or heights: the camera stays where the user put it.
    const keepCamera = shown.current?.base === pictures.base && shown.current.arrangement === model.arrangement;
    scene.setModel(model, pictures.byView, pictures.palette, keepCamera);
    shown.current = { base: pictures.base, arrangement: model.arrangement };
  }, [baseModel, model, pictures]);

  useEffect(() => {
    sceneRef.current?.setOptions({ typeLinks: options.typeLinks, sameLinks: options.sameLinks, autoRotate: options.autoRotate });
  }, [options.autoRotate, options.sameLinks, options.typeLinks, sceneReady]);

  const selected = selectedKey ? (model?.elements.get(selectedKey) ?? null) : null;
  useEffect(() => {
    sceneRef.current?.setSelected(selected ? selected.key : null);
  }, [selected, model]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || /^(input|textarea|select)$/i.test(target.tagName))) return;
      if (event.key === "Escape") setSelectedKey(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // --- labels that follow the picture ---

  const labels = useMemo<AnchoredLabel[]>(() => {
    if (!model || !pictures || pictures.base !== baseModel) return [];
    const list: AnchoredLabel[] = [];
    if (model.arrangement === "layers") {
      for (const floor of model.floors) {
        if (floor.sheets.length === 0) continue;
        const metamodel = floor.projects.every((entry) => entry.isMetamodel);
        const margin = floorMargin(model, floor);
        list.push({
          id: `floor-${floor.index}`,
          kind: "floor",
          x: floor.minX - margin,
          y: floor.y - (margin > 0 ? 10 : 0),
          z: floor.maxZ + margin,
          title: floor.projects.map((entry) => entry.name).join(", "),
          caption: metamodel ? (floor.projects.length > 1 ? "Metamodels" : "Metamodel") : "Model",
          metamodel,
        });
      }
    }
    // In the tower the back of a sheet lies under the sheet above it: its name goes to the front, which is in the clear.
    const front = model.arrangement === "tower";
    for (const sheet of model.sheets) {
      list.push({
        id: `sheet-${sheet.viewId}`,
        kind: "sheet",
        x: sheet.x + (front ? 26 : SHEET_TITLE.left - 8),
        y: sheet.y,
        z: front ? sheet.z + sheet.height - 3 : sheet.z + SHEET_TITLE.baseline - SHEET_TITLE.size * 0.36,
        title: sheet.name,
        viewId: sheet.viewId,
        metamodel: sheet.isMetamodel,
        front,
      });
    }
    return list;
  }, [baseModel, model, pictures]);
  labelsRef.current = labels;

  const setLabelNode = useCallback((id: string, node: HTMLElement | null) => {
    if (node) labelNodes.current.set(id, node);
    else labelNodes.current.delete(id);
  }, []);

  // --- actions ---

  const backViewId = fromViewId ?? viewsByProject.get(project.id)?.[0]?.id;
  const openDiagram = (viewId: number) => {
    const sheet = model?.sheets.find((candidate) => candidate.viewId === viewId);
    setLocation(`/project/${sheet?.projectId ?? project.id}/view/${viewId}`);
  };
  openDiagramRef.current = openDiagram;
  const select = (key: string) => {
    setSelectedKey(key);
    sceneRef.current?.focusElement(key);
  };
  const savePicture = () => {
    const scene = sceneRef.current;
    const host = hostRef.current;
    if (!scene || !host) return;
    const colors = getComputedStyle(host);
    const picture = scene.snapshot((context, width, height) => {
      // The page's backdrop: light at the top middle, fading outwards.
      context.fillStyle = `hsl(${colors.getPropertyValue("--background").trim() || "210 40% 98%"})`;
      context.fillRect(0, 0, width, height);
      const glow = context.createRadialGradient(0, 0, 0, 0, 0, 1);
      glow.addColorStop(0, `hsl(${colors.getPropertyValue("--card").trim() || "0 0% 100%"})`);
      glow.addColorStop(0.55, `hsl(${colors.getPropertyValue("--background").trim() || "210 40% 98%"})`);
      glow.addColorStop(1, `hsl(${colors.getPropertyValue("--muted").trim() || "210 40% 96%"})`);
      context.save();
      context.translate(width / 2, 0);
      context.scale(width * 1.2, height * 0.9);
      context.fillStyle = glow;
      context.fillRect(-1, 0, 2, 2);
      context.restore();
    });
    const context = picture.getContext("2d");
    if (context) paintLabels(context, host, labelNodes.current.values(), picture.width / Math.max(1, host.clientWidth));
    const link = document.createElement("a");
    link.href = picture.toDataURL("image/png");
    link.download = `${project.name.replace(/[^\w-]+/g, "-").toLowerCase() || "model"}-3d.png`;
    link.click();
  };

  const heightLabel =
    heightBy === "flat" ? "Flat" : heightBy === "relationships" ? "Number of relationships" : heightBy.slice("attr:".length);
  const hovered = hover ? (model?.elements.get(hover.key) ?? null) : null;
  const empty = !loading && model !== null && model.sheets.length === 0;
  const preparing = !failure && (loading || (model !== null && model.sheets.length > 0 && (!pictures || pictures.base !== baseModel)));

  return (
    <div
      className="relative min-h-0 flex-1 overflow-hidden bg-background"
      style={{ backgroundImage: "radial-gradient(ellipse 120% 90% at 50% 0%, hsl(var(--card)) 0%, hsl(var(--background)) 55%, hsl(var(--muted)) 100%)" }}
      data-testid="space-view"
    >
      <div ref={hostRef} className="absolute inset-0" />

      {/* Names of the layers and the diagrams, placed over the picture after every frame. */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        {labels.map((label) =>
          label.kind === "floor" ? (
            <div key={label.id} ref={(node) => setLabelNode(label.id, node)} className="absolute left-0 top-0 will-change-transform" style={{ display: "none" }}>
              <div
                className={cn(
                  "flex -translate-x-full translate-y-1 items-center gap-2 whitespace-nowrap rounded-md border bg-background/90 px-2.5 py-1.5 shadow-sm backdrop-blur",
                  label.metamodel ? "border-violet-300" : "border-blue-300",
                )}
                data-testid="space-floor-label"
              >
                <span className={cn("text-[10px] font-semibold uppercase tracking-wider", label.metamodel ? "text-violet-600" : "text-blue-600")}>{label.caption}</span>
                <span className="max-w-[260px] truncate text-sm font-semibold text-foreground">{label.title}</span>
              </div>
            </div>
          ) : (
            <div key={label.id} ref={(node) => setLabelNode(label.id, node)} className="absolute left-0 top-0 will-change-transform" style={{ display: "none" }}>
              <button
                type="button"
                className={cn(
                  "pointer-events-auto flex items-center gap-1.5 whitespace-nowrap border bg-background/85 px-2 py-0.5 text-xs font-medium text-foreground shadow-sm backdrop-blur transition-colors hover:bg-background",
                  label.front ? "rounded-b-md border-t-0" : "-translate-y-1/2 rounded-md",
                  label.metamodel ? "border-violet-300" : "border-blue-300",
                  label.viewId === fromViewId && "ring-2 ring-primary/50",
                )}
                title={`${label.title}: click to read it, double-click to open the diagram`}
                onClick={() => sceneRef.current?.focusSheetSoon(label.viewId)}
                onDoubleClick={() => {
                  sceneRef.current?.cancelFocusSoon();
                  openDiagram(label.viewId);
                }}
                data-testid="space-sheet-label"
              >
                <span className={cn("h-1.5 w-1.5 rounded-full", label.metamodel ? "bg-violet-500" : "bg-blue-500")} />
                <span className="max-w-[220px] truncate">{label.title}</span>
              </button>
            </div>
          ),
        )}
      </div>

      {/* Toolbar */}
      <div className="absolute right-3 top-3 flex max-w-[calc(100%-1.5rem)] flex-wrap items-start justify-end gap-2">
        <div className="flex items-center gap-1">
          <ToolButton
            icon={Share2}
            id="diagram"
            label="Diagram"
            showLabel
            hint={backViewId ? "Back to the diagram" : "The project has no diagram yet"}
            onClick={() => (backViewId ? openDiagram(backViewId) : setLocation(`/project/${project.id}`))}
          />
          <ToolButton icon={Rotate3d} id="3d" label="3D" showLabel active />
        </div>
        <div aria-hidden className="mx-0.5 h-6 w-px self-center bg-border" />
        <div className="flex items-center gap-1">
          <ToolButton
            icon={Layers3}
            id="layers"
            label="Layers"
            showLabel
            hint="One floor per layer: the project on top, its metamodels below"
            active={options.arrangement === "layers"}
            onClick={() => setOptions((current) => ({ ...current, arrangement: "layers" }))}
          />
          <ToolButton
            icon={Building2}
            id="tower"
            label="Tower"
            showLabel
            hint="Every diagram is a floor of its own"
            active={options.arrangement === "tower"}
            onClick={() => setOptions((current) => ({ ...current, arrangement: "tower" }))}
          />
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className={cn(toolButton, heightBy !== "flat" && "border-primary bg-primary/10 text-primary hover:bg-primary/15")} data-testid="button-space-height">
              <BarChart3 className="h-4 w-4 shrink-0" />
              <span className="hidden max-w-[150px] truncate text-xs font-medium xl:inline">Height: {heightLabel}</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="max-h-[60vh] w-72 overflow-y-auto">
            <DropdownMenuLabel>What an element's height shows</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {(
              [
                ["flat", "Nothing (flat)"],
                ["relationships", "Number of relationships"],
              ] as const
            ).map(([value, label]) => (
              <DropdownMenuItem key={value} onSelect={() => setHeightBy(value)} data-testid={`space-height-${value}`}>
                <Check className={cn("h-4 w-4", heightBy === value ? "opacity-100" : "opacity-0")} />
                {label}
              </DropdownMenuItem>
            ))}
            {heightChoices.length > 0 && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">A number attribute</DropdownMenuLabel>
                {heightChoices.map((choice) => (
                  <DropdownMenuItem key={choice.name} onSelect={() => setHeightBy(`attr:${choice.name}`)}>
                    <Check className={cn("h-4 w-4 shrink-0", heightBy === `attr:${choice.name}` ? "opacity-100" : "opacity-0")} />
                    <span className="min-w-0 flex-1 truncate">{choice.name}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {choice.unit ? `${choice.unit} · ` : ""}
                      {choice.count} elements
                    </span>
                  </DropdownMenuItem>
                ))}
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        <div aria-hidden className="mx-0.5 h-6 w-px self-center bg-border" />
        <ToolButton icon={Scan} id="fit" label="Show everything" onClick={() => sceneRef.current?.fit()} />
        <ToolButton
          icon={Rotate3d}
          id="rotate"
          label={options.autoRotate ? "Stop turning" : "Turn slowly"}
          active={options.autoRotate}
          onClick={() => setOptions((current) => ({ ...current, autoRotate: !current.autoRotate }))}
        />
        <ToolButton icon={Camera} id="picture" label="Save a picture" onClick={savePicture} />
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="outline" size="sm" aria-label="3D view settings" className={cn(toolButton, "w-9 px-0")} data-testid="button-space-settings">
              <SlidersHorizontal className="h-4 w-4 shrink-0" />
              <span className={toolHint}>3D view settings</span>
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-72 space-y-4">
            <label className="flex items-center justify-between gap-3 text-sm">
              <span>
                Lines to types
                <span className="block text-xs text-muted-foreground">From every element to its type in the metamodel</span>
              </span>
              <Switch checked={options.typeLinks} onCheckedChange={(checked) => setOptions((current) => ({ ...current, typeLinks: checked }))} data-testid="switch-space-type-links" />
            </label>
            <label className="flex items-center justify-between gap-3 text-sm">
              <span>
                Lines between diagrams
                <span className="block text-xs text-muted-foreground">Where one element is shown in several diagrams</span>
              </span>
              <Switch checked={options.sameLinks} onCheckedChange={(checked) => setOptions((current) => ({ ...current, sameLinks: checked }))} data-testid="switch-space-same-links" />
            </label>
            <div className="space-y-2 text-sm">
              <div className="flex items-center justify-between">
                <span>Distance between floors</span>
                <span className="text-xs text-muted-foreground">{Math.round(options.spacing * 100)}%</span>
              </div>
              <Slider
                min={0.3}
                max={2.5}
                step={0.05}
                value={[options.spacing]}
                onValueChange={([value]) => setOptions((current) => ({ ...current, spacing: value }))}
                aria-label="Distance between floors"
              />
            </div>
          </PopoverContent>
        </Popover>
      </div>

      {/* What the pointer is on */}
      {hovered && hover && (!selected || selected.key !== hovered.key) && (
        <div
          className="pointer-events-none absolute z-10 max-w-[280px] rounded-md border bg-popover/95 px-2.5 py-1.5 text-xs shadow-md backdrop-blur"
          style={{ left: Math.min(hover.x + 14, (hostRef.current?.clientWidth ?? 9999) - 290), top: hover.y + 16 }}
          data-testid="space-tooltip"
        >
          <div className="font-semibold text-foreground">{hovered.label}</div>
          <div className="text-muted-foreground">
            {hovered.isType ? `${hovered.typeLabel} type` : hovered.typeLabel} · {model?.sheets[hovered.sheet]?.name}
          </div>
          {hovered.riseValue !== undefined && model?.tallest && (
            <div className="text-muted-foreground">
              {heightLabel}: {formatNumber(hovered.riseValue)} {model.tallest.unit}
            </div>
          )}
        </div>
      )}

      {/* The selected element */}
      {selected && model && (
        <SelectedElementCard
          element={selected}
          model={model}
          heightLabel={heightBy === "flat" ? null : heightLabel}
          onClose={() => setSelectedKey(null)}
          onSelect={select}
          onZoom={() => sceneRef.current?.focusElement(selected.key)}
          onOpenDiagram={() => openDiagram(selected.viewId)}
        />
      )}

      {/* What is shown, and how to move */}
      {model && model.sheets.length > 0 && (
        <div className="pointer-events-none absolute bottom-3 left-3 max-w-[min(560px,calc(100%-1.5rem))] space-y-1 text-xs text-muted-foreground" data-testid="space-summary">
          <div className="inline-block rounded-md border bg-background/85 px-2.5 py-1.5 shadow-sm backdrop-blur">
            <span className="font-medium text-foreground">
              {model.arrangement === "layers" ? `${model.floors.length} ${model.floors.length === 1 ? "layer" : "layers"}` : "Tower"} · {model.sheets.length}{" "}
              {model.sheets.length === 1 ? "diagram" : "diagrams"}
            </span>
            {" · "}
            {model.stats.elements} {model.stats.elements === 1 ? "element" : "elements"} · {model.stats.types} {model.stats.types === 1 ? "type" : "types"} · {model.stats.relationships}{" "}
            {model.stats.relationships === 1 ? "relationship" : "relationships"}
            {model.tallest && heightBy !== "flat" ? (
              <>
                {" · "}
                <span className="text-foreground">
                  Height: {heightLabel}, tallest {formatNumber(model.tallest.value)} {model.tallest.unit}
                </span>
              </>
            ) : null}
          </div>
          <div className="hidden md:block">Drag to turn, right-drag to move, scroll to zoom. Click an element for its connections. Double-click a diagram to read it, or its name to open it.</div>
        </div>
      )}

      {preparing && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-muted-foreground" role="status" aria-live="polite">
          <Loader2 className="h-7 w-7 animate-spin text-primary" />
          <span className="text-sm">Building the 3D view…</span>
        </div>
      )}
      {empty && !failure && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-center text-muted-foreground">
          <Layers3 className="h-8 w-8 opacity-50" />
          <p className="text-sm">This project has no diagrams yet, so there is nothing to show in 3D.</p>
        </div>
      )}
      {(failure || loadError) && (
        <div className="absolute inset-0 flex items-center justify-center p-6">
          <div className="max-w-md rounded-lg border bg-card p-5 text-center shadow-sm" role="alert">
            <p className="text-sm font-medium text-foreground">The 3D view could not be shown</p>
            <p className="mt-1 text-sm text-muted-foreground">{failure ?? (loadError instanceof Error ? loadError.message : "The diagrams could not be loaded.")}</p>
          </div>
        </div>
      )}
    </div>
  );
}

function SelectedElementCard({
  element,
  model,
  heightLabel,
  onClose,
  onSelect,
  onZoom,
  onOpenDiagram,
}: {
  element: SpaceElement;
  model: SpaceModel;
  heightLabel: string | null;
  onClose: () => void;
  onSelect: (key: string) => void;
  onZoom: () => void;
  onOpenDiagram: () => void;
}) {
  const type = element.typeKey ? model.elements.get(element.typeKey) : undefined;
  const appearances = model.appearances.get(element.nodeId) ?? [element.key];
  const instances = useMemo(() => {
    if (!element.isType) return 0;
    const ids = new Set<string>();
    for (const candidate of model.elements.values()) {
      if (candidate.typeKey && model.elements.get(candidate.typeKey)?.nodeId === element.nodeId) ids.add(candidate.nodeId);
    }
    return ids.size;
  }, [element, model]);
  const filled = element.attributes.filter((attribute: SpaceAttribute) => attribute.value.trim() !== "");
  const shownAttributes = filled.slice(0, 8);

  return (
    <div className="absolute bottom-3 right-3 top-16 flex w-[300px] max-w-[calc(100%-1.5rem)] flex-col justify-end" data-testid="space-selected">
      <div className="pointer-events-auto flex max-h-full flex-col overflow-hidden rounded-lg border bg-card/95 shadow-lg backdrop-blur">
        <div className="flex items-start gap-3 border-b p-3">
          <div className="rounded p-1.5" style={{ backgroundColor: `${element.color}22`, color: element.color }}>
            <ElementIcon name={element.icon} className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="break-words text-sm font-semibold leading-snug text-foreground">{element.label}</div>
            <div className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
              {element.isType ? `${element.typeLabel} type${element.abstract ? " · abstract" : ""}` : element.typeLabel}
            </div>
          </div>
          <button type="button" className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label="Close" onClick={onClose}>
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 text-xs">
          {element.description.trim() && <p className="whitespace-pre-line text-muted-foreground">{element.description.trim()}</p>}
          {type && (
            <div>
              <div className="mb-1 font-medium text-foreground">Is a</div>
              <button type="button" className="flex max-w-full items-center gap-2 rounded border px-2 py-1 text-left hover:bg-muted" onClick={() => onSelect(type.key)}>
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: type.color }} />
                <span className="min-w-0">
                  <span className="block truncate">{type.label}</span>
                  <span className="block truncate text-muted-foreground">in {model.sheets[type.sheet].projectName}</span>
                </span>
              </button>
            </div>
          )}
          {element.isType && (
            <div className="text-muted-foreground">
              {instances === 0 ? "No elements of this type in the layers above." : `${instances} ${instances === 1 ? "element" : "elements"} of this type in the layers above.`}
            </div>
          )}
          <div>
            <div className="mb-1 font-medium text-foreground">Shown in</div>
            <div className="flex flex-wrap gap-1">
              {appearances.map((key) => {
                const sheet = model.sheets[model.elements.get(key)!.sheet];
                return (
                  <button
                    key={key}
                    type="button"
                    className={cn("rounded border px-2 py-1 hover:bg-muted", key === element.key && "border-primary bg-primary/10 text-primary")}
                    onClick={() => onSelect(key)}
                  >
                    {sheet.name}
                  </button>
                );
              })}
            </div>
          </div>
          {heightLabel && element.riseValue !== undefined && (
            <div>
              <span className="font-medium text-foreground">Height</span>{" "}
              <span className="text-muted-foreground">
                {heightLabel}: {formatNumber(element.riseValue)} {model.tallest?.unit}
              </span>
            </div>
          )}
          {shownAttributes.length > 0 && (
            <div>
              <div className="mb-1 font-medium text-foreground">{element.isType ? "Attributes" : "Values"}</div>
              <dl className="space-y-0.5">
                {shownAttributes.map((attribute) => {
                  const number = numberOf(attribute.value);
                  return (
                    <div key={attribute.id ?? attribute.name} className="flex justify-between gap-3">
                      <dt className="min-w-0 truncate text-muted-foreground">{attribute.name}</dt>
                      <dd className="max-w-[55%] shrink-0 truncate text-right text-foreground">
                        {number !== undefined ? formatNumber(number) : attribute.value} {attribute.unit}
                      </dd>
                    </div>
                  );
                })}
              </dl>
              {filled.length > shownAttributes.length && <div className="mt-1 text-muted-foreground">and {filled.length - shownAttributes.length} more</div>}
            </div>
          )}
        </div>
        <div className="flex gap-2 border-t p-3">
          <Button size="sm" variant="outline" className="flex-1" onClick={onZoom} data-testid="button-space-zoom-element">
            <ZoomIn className="h-4 w-4" />
            Zoom in
          </Button>
          <Button size="sm" className="flex-1" onClick={onOpenDiagram} data-testid="button-space-open-diagram">
            <ArrowUpRight className="h-4 w-4" />
            Open diagram
          </Button>
        </div>
      </div>
    </div>
  );
}
