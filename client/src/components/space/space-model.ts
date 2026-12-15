/*
 * The 3D view (an experiment): every diagram of the open project and of the
 * metamodels it builds on is a sheet in space, one floor per layer. The open
 * project is the top floor, the metamodels it builds on lie below it, and the
 * metamodels those build on below them.
 *
 * This module is the geometry of that picture and knows no renderer: which
 * projects form the stack, where each sheet lies, where its elements stand,
 * how its relationships run and which lines connect elements across sheets
 * (an element to its type, and an element to itself in another diagram).
 */
import { fitRoute, routeLabelPoint, type EdgeRoute, type RoutePoint, type RouteSide } from "@shared/edge-route";
import { normalizeHandleId, quantityLabel, relationshipQuantity } from "@shared/relationships";

export interface SpaceProjectInput {
  id: number;
  name: string;
  projectType: string;
  referencedMetamodels?: number[] | null;
}

export interface SpaceViewInput {
  id: number;
  projectId: number;
  name: string;
  viewType?: string | null;
}

export interface SpaceNodeInput {
  id: string;
  /** The project the element belongs to: a type shown in another metamodel's diagram keeps its own. */
  projectId?: number | null;
  type?: string | null;
  data?: unknown;
  position: { x: number; y: number };
  parentId?: string | null;
}

export interface SpaceEdgeInput {
  id: string;
  source: string;
  target: string;
  edgeType?: string | null;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  data?: unknown;
}

export interface SpaceFlowInput {
  nodes: SpaceNodeInput[];
  edges: SpaceEdgeInput[];
}

/** `layers`: one floor per layer of the stack. `tower`: every diagram is a floor of its own. */
export type SpaceArrangement = "layers" | "tower";

/** What an element's height shows: nothing, how many relationships it has, or a number attribute (`attr:<name>`). */
export type SpaceHeightBy = "flat" | "relationships" | `attr:${string}`;

export interface SpaceAttribute {
  id?: string;
  name: string;
  value: string;
  unit: string;
  type: string;
}

/** One appearance of an element: an element shown in three diagrams is three of these. */
export interface SpaceElement {
  /** `<viewId>:<nodeId>`. */
  key: string;
  nodeId: string;
  viewId: number;
  /** Index of its sheet in `SpaceModel.sheets`. */
  sheet: number;
  projectId: number;
  /** A type of a metamodel, or an element of a model. */
  isType: boolean;
  label: string;
  /** What the card shows above the name: the type's name, or the kind of a type. */
  typeLabel: string;
  description: string;
  color: string;
  icon: string;
  fill: "plain" | "tint" | "solid";
  cornerRadius: number;
  abstract: boolean;
  /** Its rectangle on the sheet, from the sheet's top-left corner. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** How far it stands up from its sheet. */
  rise: number;
  /** The number its height shows, when it shows one. */
  riseValue?: number;
  /** The appearance of its type that its "is a" line runs to, when the type is in the stack. */
  typeKey?: string;
  attributes: SpaceAttribute[];
}

export type LineStyle = "solid" | "dashed" | "dotted";
export type SourceMarker = "none" | "aggregation" | "composition";
export type TargetMarker = "none" | "arrow" | "arrowclosed" | "generalization";

export interface SpaceRelationship {
  id: string;
  source: string;
  target: string;
  /** The line on the sheet, from the sheet's top-left corner. */
  points: RoutePoint[];
  /** A right-angled route (drawn with rounded corners) rather than a plain line. */
  routed: boolean;
  label: string;
  labelAt: RoutePoint | null;
  kind: string;
  color?: string;
  lineStyle: LineStyle;
  sourceMarker: SourceMarker;
  targetMarker: TargetMarker;
}

export interface SpaceSheet {
  index: number;
  viewId: number;
  projectId: number;
  name: string;
  projectName: string;
  isMetamodel: boolean;
  /** Index of its floor in `SpaceModel.floors`. */
  floor: number;
  width: number;
  height: number;
  /** Where its back left corner is in space (the diagram's top-left). x runs right, z towards the viewer, y up. */
  x: number;
  y: number;
  z: number;
  elements: SpaceElement[];
  relationships: SpaceRelationship[];
}

export interface SpaceFloor {
  index: number;
  /** How many steps below the open project its projects lie. */
  level: number;
  y: number;
  projects: Array<{ id: number; name: string; isMetamodel: boolean }>;
  sheets: number[];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** A line between two appearances: an element and its type, or the same element in two diagrams. */
export interface SpaceLink {
  kind: "type" | "same";
  from: string;
  to: string;
  color: string;
}

export interface SpaceModel {
  arrangement: SpaceArrangement;
  floors: SpaceFloor[];
  sheets: SpaceSheet[];
  /** Every appearance, by its key. */
  elements: Map<string, SpaceElement>;
  /** The appearances of each element, by element id. */
  appearances: Map<string, string[]>;
  links: SpaceLink[];
  /** The smallest distance between two floors. */
  floorGap: number;
  bounds: { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number };
  /** What the tallest element's height stands for, when heights show numbers. */
  tallest: { value: number; unit: string } | null;
  stats: { elements: number; types: number; relationships: number; typeLinks: number; sameLinks: number };
}

export interface StackProject {
  project: SpaceProjectInput;
  level: number;
}

const recordOf = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const textOf = (value: unknown): string => (typeof value === "string" ? value : "");

/**
 * The open project and every metamodel it builds on, directly or through
 * another metamodel, each with its level: 0 for the open project, and for a
 * metamodel one more than the lowest project that builds on it, so that it
 * lies below everything that uses it.
 */
export function projectStack(openProjectId: number, projects: SpaceProjectInput[]): StackProject[] {
  const byId = new Map(projects.map((project) => [project.id, project]));
  const open = byId.get(openProjectId);
  if (!open) return [];
  const level = new Map<number, number>([[open.id, 0]]);
  // Levels only grow, and no further than the number of projects: stored
  // references that form a circle cannot keep this going.
  let changed = true;
  for (let pass = 0; changed && pass <= projects.length; pass += 1) {
    changed = false;
    for (const [id, own] of Array.from(level)) {
      for (const referenced of byId.get(id)?.referencedMetamodels ?? []) {
        if (referenced === openProjectId || !byId.has(referenced)) continue;
        if ((level.get(referenced) ?? -1) < own + 1) {
          level.set(referenced, own + 1);
          changed = true;
        }
      }
    }
  }
  return Array.from(level, ([id, own]) => ({ project: byId.get(id)!, level: own })).sort((a, b) => a.level - b.level);
}

/** The colour and icon of each kind of type, as the editor draws them. */
const KIND_STYLE: Record<string, { color: string; icon: string }> = {
  partdef: { color: "#22c55e", icon: "Box" },
  actiondef: { color: "#f59e0b", icon: "Zap" },
  concerndef: { color: "#a855f7", icon: "Shield" },
  agentdef: { color: "#0ea5e9", icon: "Bot" },
  requirementdef: { color: "#14b8a6", icon: "BadgeCheck" },
  eventdef: { color: "#ec4899", icon: "Radio" },
  capabilitydef: { color: "#6366f1", icon: "Gem" },
  measuredef: { color: "#ea580c", icon: "Gauge" },
};

const KIND_OF_LABEL: Record<string, string> = {
  Object: "partdef",
  Behavior: "actiondef",
  Action: "actiondef",
  Concern: "concerndef",
  Performer: "agentdef",
  Agent: "agentdef",
  Need: "requirementdef",
  Requirement: "requirementdef",
  Event: "eventdef",
  Capability: "capabilitydef",
  Measure: "measuredef",
};

const kindStyle = (nodeType: string | null | undefined, kindLabel: string) =>
  KIND_STYLE[nodeType ?? ""] ?? KIND_STYLE[KIND_OF_LABEL[kindLabel] ?? ""] ?? KIND_STYLE.partdef;

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/** The size the editor draws a card at: the size it was resized to, else the usual size for its name. */
export function cardSize(data: Record<string, unknown>): { width: number; height: number } {
  const resized = recordOf(data._nodeStyle);
  if (typeof resized.width === "number" && typeof resized.height === "number" && resized.width > 0 && resized.height > 0) {
    return { width: resized.width, height: resized.height };
  }
  const label = textOf(data.label);
  return {
    width: label.length <= 18 ? 184 : Math.min(304, Math.round(label.length * 9.6 + 50)),
    height: label.length > 28 ? 122 : 119,
  };
}

const RELATION_LOOK: Record<string, { lineStyle: LineStyle; sourceMarker: SourceMarker; targetMarker: TargetMarker }> = {
  association: { lineStyle: "solid", sourceMarker: "none", targetMarker: "arrowclosed" },
  aggregation: { lineStyle: "solid", sourceMarker: "aggregation", targetMarker: "arrowclosed" },
  composition: { lineStyle: "solid", sourceMarker: "composition", targetMarker: "arrowclosed" },
  generalization: { lineStyle: "solid", sourceMarker: "none", targetMarker: "generalization" },
  dependency: { lineStyle: "dashed", sourceMarker: "none", targetMarker: "arrow" },
  realization: { lineStyle: "dashed", sourceMarker: "none", targetMarker: "generalization" },
  equivalence: { lineStyle: "dotted", sourceMarker: "none", targetMarker: "none" },
};

type Rect = { x: number; y: number; width: number; height: number };

const SIDES: readonly RouteSide[] = ["top", "right", "bottom", "left"];

function anchorPoint(rect: Rect, side: RouteSide, offset: number): RoutePoint {
  const at = Math.min(1, Math.max(0, offset));
  if (side === "top") return { x: rect.x + rect.width * at, y: rect.y };
  if (side === "bottom") return { x: rect.x + rect.width * at, y: rect.y + rect.height };
  if (side === "left") return { x: rect.x, y: rect.y + rect.height * at };
  return { x: rect.x + rect.width, y: rect.y + rect.height * at };
}

function anchorOf(data: Record<string, unknown>, end: "source" | "target", handle: string | null | undefined) {
  const anchor = recordOf(data[`${end}Anchor`]);
  const side = SIDES.includes(anchor.side as RouteSide) ? (anchor.side as RouteSide) : normalizeHandleId(end, handle);
  return { side, offset: typeof anchor.offset === "number" ? anchor.offset : 0.5 };
}

const isVertical = (side: RouteSide) => side === "top" || side === "bottom";

/** A relationship without a route from Magic layout: a straight line between facing sides, else a line with corners. */
function plainLine(source: RoutePoint, sourceSide: RouteSide, target: RoutePoint, targetSide: RouteSide): RoutePoint[] {
  const facing =
    (sourceSide === "top" && targetSide === "bottom") ||
    (sourceSide === "bottom" && targetSide === "top") ||
    (sourceSide === "left" && targetSide === "right") ||
    (sourceSide === "right" && targetSide === "left");
  if (facing) return [source, target];
  if (isVertical(sourceSide) && isVertical(targetSide)) {
    const y = sourceSide === "top" ? Math.min(source.y, target.y) - 40 : Math.max(source.y, target.y) + 40;
    return [source, { x: source.x, y }, { x: target.x, y }, target];
  }
  if (!isVertical(sourceSide) && !isVertical(targetSide)) {
    const x = sourceSide === "left" ? Math.min(source.x, target.x) - 40 : Math.max(source.x, target.x) + 40;
    return [source, { x, y: source.y }, { x, y: target.y }, target];
  }
  return isVertical(sourceSide) ? [source, { x: source.x, y: target.y }, target] : [source, { x: target.x, y: source.y }, target];
}

function storedRoute(value: unknown): EdgeRoute | undefined {
  const route = recordOf(value);
  if (!Array.isArray(route.points) || route.points.length < 2) return undefined;
  const points = route.points.filter(
    (point): point is RoutePoint => typeof recordOf(point).x === "number" && typeof recordOf(point).y === "number",
  );
  if (points.length !== route.points.length) return undefined;
  const label = recordOf(route.label);
  return {
    points,
    ...(typeof label.x === "number" && typeof label.y === "number" ? { label: { x: label.x, y: label.y } } : {}),
    ...(route.labelShared === true ? { labelShared: true } : {}),
  };
}

function relationshipLabel(data: Record<string, unknown>): string {
  const multiplicity = textOf(data.multiplicity).trim();
  const quantity = relationshipQuantity(data);
  return [textOf(data.label).trim(), multiplicity ? `[${multiplicity}]` : "", quantity === undefined ? "" : quantityLabel(quantity)]
    .filter(Boolean)
    .join(" · ");
}

function attributesOf(data: Record<string, unknown>): SpaceAttribute[] {
  if (!Array.isArray(data.attributes)) return [];
  return data.attributes.flatMap((entry) => {
    const attribute = recordOf(entry);
    const name = textOf(attribute.name).trim();
    if (!name) return [];
    return [
      {
        ...(typeof attribute.id === "string" ? { id: attribute.id } : {}),
        name,
        value: typeof attribute.value === "number" ? String(attribute.value) : textOf(attribute.value),
        unit: textOf(attribute.unit),
        type: textOf(attribute.type) || "string",
      },
    ];
  });
}

/** The number an attribute value holds, or undefined when it is not a plain number. */
export function numberOf(value: string): number | undefined {
  const text = value.trim();
  if (!/^-?\d+([.,]\d+)?(e[+-]?\d+)?$/i.test(text)) return undefined;
  const number = Number(text.replace(",", "."));
  return Number.isFinite(number) ? number : undefined;
}

/** Room around a diagram on its sheet; the top has the diagram's name. */
const SHEET_MARGIN = 90;
const SHEET_TOP = 144;
/** The diagram's name as written on its sheet: where it starts, its baseline and its size. */
export const SHEET_TITLE = { left: 56, baseline: 82, size: 46 } as const;
const SHEET_MIN_WIDTH = 560;
const SHEET_MIN_HEIGHT = 380;
/** Free space between two sheets on a floor. */
const SHEET_GAP = 170;
/** How far a flat element stands up from its sheet. */
export const FLAT_RISE = 18;

type DraftSheet = Omit<SpaceSheet, "floor" | "x" | "y" | "z"> & { level: number };

function draftSheet(
  index: number,
  view: SpaceViewInput,
  project: SpaceProjectInput,
  level: number,
  flow: SpaceFlowInput,
  calculated: Map<string, SpaceAttribute[]>,
): DraftSheet {
  // Where every element is in the diagram: an element inside another is placed from that one's corner.
  const nodeById = new Map(flow.nodes.map((node) => [node.id, node]));
  const absolute = new Map<string, RoutePoint>();
  const positionOf = (node: SpaceNodeInput, depth = 0): RoutePoint => {
    const known = absolute.get(node.id);
    if (known) return known;
    const parent = node.parentId && depth < 50 ? nodeById.get(node.parentId) : undefined;
    const base = parent ? positionOf(parent, depth + 1) : { x: 0, y: 0 };
    const point = { x: base.x + node.position.x, y: base.y + node.position.y };
    absolute.set(node.id, point);
    return point;
  };

  const rects = new Map<string, Rect>();
  for (const node of flow.nodes) {
    const at = positionOf(node);
    rects.set(node.id, { ...at, ...cardSize(recordOf(node.data)) });
  }

  const relationships: SpaceRelationship[] = [];
  for (const edge of flow.edges) {
    const sourceRect = rects.get(edge.source);
    const targetRect = rects.get(edge.target);
    if (!sourceRect || !targetRect) continue;
    const data = recordOf(edge.data);
    const sourceAnchor = anchorOf(data, "source", edge.sourceHandle);
    const targetAnchor = anchorOf(data, "target", edge.targetHandle);
    const source = anchorPoint(sourceRect, sourceAnchor.side, sourceAnchor.offset);
    const target = anchorPoint(targetRect, targetAnchor.side, targetAnchor.offset);
    const route = storedRoute(data.route);
    const fitted = fitRoute(route, source, sourceAnchor.side, target, targetAnchor.side);
    const points =
      fitted ??
      (edge.source === edge.target
        ? // An element related to itself: a loop beside it.
          [source, { x: source.x + 46, y: source.y }, { x: source.x + 46, y: source.y - 46 }, { x: source.x - 30, y: source.y - 46 }, { x: source.x - 30, y: sourceRect.y }]
        : plainLine(source, sourceAnchor.side, target, targetAnchor.side));
    const kind = textOf(data.edgeType) || edge.edgeType || "association";
    const label = fitted && route?.labelShared ? "" : relationshipLabel(data);
    relationships.push({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      points,
      routed: points.length > 2,
      label,
      labelAt: label ? ((fitted && route?.label) || routeLabelPoint(points)) : null,
      kind,
      ...(HEX_COLOR.test(textOf(data.strokeColor)) ? { color: textOf(data.strokeColor) } : {}),
      ...(RELATION_LOOK[kind] ?? RELATION_LOOK.association),
      ...(data.lineStyle === "solid" || data.lineStyle === "dashed" || data.lineStyle === "dotted" ? { lineStyle: data.lineStyle } : {}),
    });
  }

  // The sheet holds everything drawn: the cards, the lines and their labels.
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const include = (x: number, y: number) => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };
  rects.forEach((rect) => {
    include(rect.x, rect.y);
    include(rect.x + rect.width, rect.y + rect.height);
  });
  for (const relationship of relationships) {
    for (const point of relationship.points) include(point.x, point.y);
    if (relationship.labelAt) {
      const half = relationship.label.length * 3.4 + 10;
      include(relationship.labelAt.x - half, relationship.labelAt.y - 12);
      include(relationship.labelAt.x + half, relationship.labelAt.y + 12);
    }
  }
  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 0;
    maxY = 0;
  }
  const contentWidth = maxX - minX + 2 * SHEET_MARGIN;
  const contentHeight = maxY - minY + SHEET_TOP + SHEET_MARGIN;
  const width = Math.max(SHEET_MIN_WIDTH, contentWidth);
  const height = Math.max(SHEET_MIN_HEIGHT, contentHeight);
  // A small diagram sits in the middle of the smallest sheet.
  const originX = minX - SHEET_MARGIN - (width - contentWidth) / 2;
  const originY = minY - SHEET_TOP - (height - contentHeight) / 2;

  const isMetamodel = project.projectType === "metamodel";
  const elements = flow.nodes.map((node): SpaceElement => {
    const data = recordOf(node.data);
    const rect = rects.get(node.id)!;
    const isType = node.type !== "part" && node.type !== "default";
    const kind = kindStyle(node.type, textOf(data.type));
    const fill = data.fill === "tint" || data.fill === "solid" ? data.fill : "plain";
    return {
      key: `${view.id}:${node.id}`,
      nodeId: node.id,
      viewId: view.id,
      sheet: index,
      projectId: node.projectId ?? project.id,
      isType,
      label: textOf(data.label) || "Unnamed",
      typeLabel: textOf(data.type) || (isType ? "Object" : "Element"),
      description: textOf(data.description),
      color: HEX_COLOR.test(textOf(data.color)) ? textOf(data.color) : kind.color,
      icon: textOf(data.icon) || kind.icon,
      fill,
      cornerRadius: data.shape === "square" ? 4 : data.shape === "pill" ? Math.min(rect.width, rect.height) / 2 : 12,
      abstract: data.abstract === true,
      x: rect.x - originX,
      y: rect.y - originY,
      width: rect.width,
      height: rect.height,
      rise: FLAT_RISE,
      attributes: calculated.get(node.id) ?? attributesOf(data),
    };
  });

  return {
    index,
    level,
    viewId: view.id,
    projectId: project.id,
    name: view.name,
    projectName: project.name,
    isMetamodel,
    width,
    height,
    elements,
    relationships: relationships.map((relationship) => ({
      ...relationship,
      points: relationship.points.map((point) => ({ x: point.x - originX, y: point.y - originY })),
      labelAt: relationship.labelAt ? { x: relationship.labelAt.x - originX, y: relationship.labelAt.y - originY } : null,
    })),
  };
}

type Placed = { sheet: number; x: number; z: number };

type Packable = { index: number; width: number; height: number };
type Row = { sheets: Packable[]; width: number; depth: number };

/** The sheets in rows no wider than `rowWidth`, in their order. */
function rowsWithin(sheets: Packable[], rowWidth: number): Row[] {
  const rows: Row[] = [];
  for (const sheet of sheets) {
    const row = rows[rows.length - 1];
    if (row && row.width + SHEET_GAP + sheet.width <= rowWidth + 0.5) {
      row.sheets.push(sheet);
      row.width += SHEET_GAP + sheet.width;
      row.depth = Math.max(row.depth, sheet.height);
    } else {
      rows.push({ sheets: [sheet], width: sheet.width, depth: sheet.height });
    }
  }
  return rows;
}

/**
 * Lays sheets out on a floor in rows, in their order, the back edges of a
 * row in line. Of all the ways to break the rows it takes the one with the
 * least empty floor, preferring a floor wider than deep: seen from the front,
 * depth is what gets lost.
 */
function packFloor(sheets: Packable[]): { placed: Placed[]; width: number; depth: number } {
  if (sheets.length === 0) return { placed: [], width: 0, depth: 0 };
  // A row is as wide as some run of neighbouring sheets: those are the widths worth trying.
  const rowWidths = new Set<number>();
  for (let start = 0; start < sheets.length; start += 1) {
    let run = -SHEET_GAP;
    for (let end = start; end < sheets.length; end += 1) {
      run += SHEET_GAP + sheets[end].width;
      rowWidths.add(run);
    }
  }
  let best: { rows: Row[]; width: number; depth: number; score: number } | null = null;
  for (const rowWidth of rowWidths) {
    const rows = rowsWithin(sheets, rowWidth);
    const width = Math.max(...rows.map((row) => row.width));
    const depth = rows.reduce((sum, row) => sum + row.depth, 0) + (rows.length - 1) * SHEET_GAP;
    const score = width * depth * (1 + 0.5 * Math.abs(Math.log(width / depth / 1.6)));
    if (!best || score < best.score - 1e-6) best = { rows, width, depth, score };
  }
  const { rows, width, depth } = best!;
  const placed: Placed[] = [];
  let z = 0;
  for (const row of rows) {
    let x = (width - row.width) / 2;
    for (const sheet of row.sheets) {
      placed.push({ sheet: sheet.index, x, z });
      x += sheet.width + SHEET_GAP;
    }
    z += row.depth + SHEET_GAP;
  }
  return { placed, width, depth };
}

export interface SpaceModelInput {
  openProjectId: number;
  projects: SpaceProjectInput[];
  /** The diagrams of each project of the stack, in their order. */
  viewsByProject: Map<number, SpaceViewInput[]>;
  flowsByView: Map<number, SpaceFlowInput>;
  arrangement?: SpaceArrangement;
  /** Stretches or shrinks the distance between floors. */
  spacing?: number;
  heightBy?: SpaceHeightBy;
  /** Attribute values as calculated (formulas worked out), by element id: used in place of the stored ones. */
  calculated?: Map<string, SpaceAttribute[]>;
}

export function buildSpaceModel(input: SpaceModelInput): SpaceModel {
  const arrangement = input.arrangement ?? "layers";
  const heightBy = input.heightBy ?? "flat";
  const calculated = input.calculated ?? new Map<string, SpaceAttribute[]>();
  const stack = projectStack(input.openProjectId, input.projects);

  const drafts: DraftSheet[] = [];
  for (const { project, level } of stack) {
    for (const view of input.viewsByProject.get(project.id) ?? []) {
      if (view.viewType === "pattern") continue;
      const flow = input.flowsByView.get(view.id) ?? { nodes: [], edges: [] };
      drafts.push(draftSheet(drafts.length, view, project, level, flow, calculated));
    }
  }

  // Floors, top to bottom.
  const floorOf = new Map<number, number>();
  const floorLevels: number[] = [];
  if (arrangement === "tower") {
    drafts.forEach((sheet, index) => {
      floorOf.set(sheet.index, index);
      floorLevels.push(sheet.level);
    });
  } else {
    for (const sheet of drafts) {
      if (!floorLevels.includes(sheet.level)) floorLevels.push(sheet.level);
      floorOf.set(sheet.index, floorLevels.indexOf(sheet.level));
    }
  }
  const packed = floorLevels.map((_, floor) => packFloor(drafts.filter((sheet) => floorOf.get(sheet.index) === floor)));
  const spacing = Math.min(3, Math.max(0.3, input.spacing ?? 1));
  // The floors share their front edge, so a floor shows below the front of the
  // one above it. How far it lies below depends on how deep the two are: seen
  // from the front at the usual angle, it then shows whole.
  const depths = packed.map((floor) => floor.depth).sort((a, b) => a - b);
  const towerGap = Math.min(1100, Math.max(280, (depths[Math.floor(depths.length / 2)] ?? 0) * 0.5));
  const floorY = [0];
  for (let index = 1; index < packed.length; index += 1) {
    const gap =
      arrangement === "tower"
        ? towerGap
        : Math.min(1500, Math.max(420, Math.min(packed[index - 1].depth, packed[index].depth) * 0.62 + 260));
    floorY.push(floorY[index - 1] - Math.round(gap * spacing));
  }
  const floorGap =
    floorY.length > 1 ? Math.min(...floorY.slice(1).map((y, index) => floorY[index] - y)) : Math.round(600 * spacing);

  const sheets: SpaceSheet[] = drafts.map(({ level: _level, ...sheet }) => ({ ...sheet, floor: floorOf.get(sheet.index) ?? 0, x: 0, y: 0, z: 0 }));
  const floors: SpaceFloor[] = packed.map((floor, index) => {
    for (const place of floor.placed) {
      const sheet = sheets[place.sheet];
      sheet.x = place.x - floor.width / 2;
      sheet.z = place.z - floor.depth;
      sheet.y = floorY[index];
    }
    const own = floor.placed.map((place) => sheets[place.sheet]);
    const projects: SpaceFloor["projects"] = [];
    for (const sheet of own) {
      if (!projects.some((project) => project.id === sheet.projectId)) {
        projects.push({ id: sheet.projectId, name: sheet.projectName, isMetamodel: sheet.isMetamodel });
      }
    }
    return {
      index,
      level: floorLevels[index],
      y: floorY[index],
      projects,
      sheets: own.map((sheet) => sheet.index),
      minX: -floor.width / 2,
      maxX: floor.width / 2,
      minZ: -floor.depth,
      maxZ: 0,
    };
  });

  const elements = new Map<string, SpaceElement>();
  const appearances = new Map<string, string[]>();
  for (const sheet of sheets) {
    for (const element of sheet.elements) {
      elements.set(element.key, element);
      const list = appearances.get(element.nodeId);
      if (list) list.push(element.key);
      else appearances.set(element.nodeId, [element.key]);
    }
  }

  // Where an "is a" line ends: the type in a diagram of its own metamodel, else wherever it is shown first.
  const homeOf = (nodeId: string): string | undefined => {
    const keys = appearances.get(nodeId);
    if (!keys) return undefined;
    return keys.find((key) => sheets[elements.get(key)!.sheet].projectId === elements.get(key)!.projectId) ?? keys[0];
  };
  for (const sheet of sheets) {
    const flow = input.flowsByView.get(sheet.viewId);
    if (!flow) continue;
    for (const node of flow.nodes) {
      const data = recordOf(node.data);
      const typeId = textOf(data.typeId);
      if (!typeId) continue;
      const typeNodeId = /^mm:\d+:(.+)$/.exec(typeId)?.[1] ?? typeId;
      const element = elements.get(`${sheet.viewId}:${node.id}`);
      const home = homeOf(typeNodeId);
      if (!element || !home || home === element.key) continue;
      element.typeKey = home;
      // An element that matches its type shows the type's colour and icon, also when its own copy is out of date.
      const matchesType = data.inheritStyle === true || (data.inheritStyle !== false && !data.icon && !data.color);
      if (matchesType && !element.isType) {
        const type = elements.get(home)!;
        element.color = type.color;
        element.icon = type.icon;
        element.fill = type.fill;
      }
    }
  }

  // Heights.
  let tallest: SpaceModel["tallest"] = null;
  const maxRise = Math.max(140, floorGap * 0.72);
  if (heightBy !== "flat") {
    const valueOf = new Map<string, number>();
    let unit = "";
    if (heightBy === "relationships") {
      // A relationship shown in several diagrams is one relationship.
      const counted = new Set<string>();
      for (const sheet of sheets) {
        const flow = input.flowsByView.get(sheet.viewId);
        for (const edge of flow?.edges ?? []) {
          const identity = textOf(recordOf(edge.data).copyOf) || edge.id;
          if (counted.has(identity)) continue;
          counted.add(identity);
          valueOf.set(edge.source, (valueOf.get(edge.source) ?? 0) + 1);
          if (edge.target !== edge.source) valueOf.set(edge.target, (valueOf.get(edge.target) ?? 0) + 1);
        }
      }
    } else {
      const name = heightBy.slice("attr:".length);
      for (const element of elements.values()) {
        const attribute = element.attributes.find((candidate) => candidate.name === name);
        const value = attribute ? numberOf(attribute.value) : undefined;
        if (value === undefined) continue;
        valueOf.set(element.nodeId, value);
        if (!unit && attribute?.unit) unit = attribute.unit;
      }
    }
    const max = Math.max(0, ...valueOf.values());
    if (max > 0) {
      tallest = { value: max, unit };
      for (const element of elements.values()) {
        const value = valueOf.get(element.nodeId);
        if (value === undefined) continue;
        element.riseValue = value;
        element.rise = FLAT_RISE + (maxRise - FLAT_RISE) * Math.max(0, value / max);
      }
    }
  }

  // Lines across sheets.
  const links: SpaceLink[] = [];
  for (const element of elements.values()) {
    if (element.typeKey) links.push({ kind: "type", from: element.key, to: element.typeKey, color: elements.get(element.typeKey)!.color });
  }
  let sameLinks = 0;
  for (const keys of appearances.values()) {
    for (let index = 1; index < keys.length; index += 1) {
      links.push({ kind: "same", from: keys[index - 1], to: keys[index], color: elements.get(keys[index])!.color });
      sameLinks += 1;
    }
  }

  const bounds = { minX: 0, maxX: 0, minY: 0, maxY: 0, minZ: 0, maxZ: 0 };
  if (sheets.length > 0) {
    bounds.minX = Math.min(...sheets.map((sheet) => sheet.x));
    bounds.maxX = Math.max(...sheets.map((sheet) => sheet.x + sheet.width));
    bounds.minZ = Math.min(...sheets.map((sheet) => sheet.z));
    bounds.maxZ = Math.max(...sheets.map((sheet) => sheet.z + sheet.height));
    bounds.minY = Math.min(...sheets.map((sheet) => sheet.y));
    bounds.maxY = Math.max(...sheets.map((sheet) => sheet.y + Math.max(FLAT_RISE, ...sheet.elements.map((element) => element.rise))));
  }

  let types = 0;
  let modelElements = 0;
  for (const keys of appearances.values()) {
    if (elements.get(keys[0])!.isType) types += 1;
    else modelElements += 1;
  }
  const relationshipIds = new Set<string>();
  for (const sheet of sheets) {
    for (const edge of input.flowsByView.get(sheet.viewId)?.edges ?? []) relationshipIds.add(textOf(recordOf(edge.data).copyOf) || edge.id);
  }

  return {
    arrangement,
    floors,
    sheets,
    elements,
    appearances,
    links,
    floorGap,
    bounds,
    tallest,
    stats: {
      elements: modelElements,
      types,
      relationships: relationshipIds.size,
      typeLinks: links.length - sameLinks,
      sameLinks,
    },
  };
}

/** Where an appearance is in space: the middle of its card, on its sheet and on its top. */
export function elementPosition(model: SpaceModel, element: SpaceElement) {
  const sheet = model.sheets[element.sheet];
  return {
    x: sheet.x + element.x + element.width / 2,
    z: sheet.z + element.y + element.height / 2,
    base: sheet.y,
    top: sheet.y + element.rise,
  };
}

/**
 * The number attributes heights can show: the names that hold a number on at
 * least two elements, the most widely used first.
 */
export function numericAttributes(model: SpaceModel, limit = 40): Array<{ name: string; count: number; unit: string }> {
  const found = new Map<string, { count: number; unit: string }>();
  for (const keys of model.appearances.values()) {
    const element = model.elements.get(keys[0])!;
    if (element.isType) continue;
    const seen = new Set<string>();
    for (const attribute of element.attributes) {
      if (seen.has(attribute.name) || numberOf(attribute.value) === undefined) continue;
      seen.add(attribute.name);
      const entry = found.get(attribute.name);
      if (entry) {
        entry.count += 1;
        if (!entry.unit) entry.unit = attribute.unit;
      } else {
        found.set(attribute.name, { count: 1, unit: attribute.unit });
      }
    }
  }
  return Array.from(found, ([name, entry]) => ({ name, ...entry }))
    .filter((entry) => entry.count >= 2)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, limit);
}

/**
 * The calculated attribute values in an elements CSV export (its `attributes`
 * column, one row per element and diagram), by element id. The export is the
 * one place the server hands out what formulas work out to.
 */
export function calculatedFromCsv(csv: string): Map<string, SpaceAttribute[]> {
  const rows = parseCsv(csv);
  const header = rows[0] ?? [];
  const idColumn = header.indexOf("element_id");
  const attributesColumn = header.indexOf("attributes");
  const result = new Map<string, SpaceAttribute[]>();
  if (idColumn === -1 || attributesColumn === -1) return result;
  for (const row of rows.slice(1)) {
    const id = row[idColumn];
    if (!id || result.has(id)) continue;
    try {
      result.set(id, attributesOf({ attributes: JSON.parse(row[attributesColumn] || "[]") }));
    } catch {
      // A row that does not parse leaves the element with its stored values.
    }
  }
  return result;
}

/** Rows of a CSV text: fields in double quotes may hold commas, line breaks and doubled quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
    } else {
      field += char;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}
