import { withoutCalculatedValues } from "@shared/related-formula";
import {
  STEP_BULK_THRESHOLD,
  type TimelineEdge,
  type TimelineNode,
  type TimelineOp,
  type TimelinePlacement,
  type TimelineStepKind,
  type TimelineView,
} from "@shared/timeline";

/*
 * The modeling timeline without the database: turning a save into steps,
 * inverting operations, and applying them to a model held in memory. The
 * database side (recording, showing an earlier state, restoring) is in
 * timeline.ts and uses these functions for all three, so what the timeline
 * shows for a step is what restoring to it gives.
 */

// ---------------------------------------------------------------------------
// Comparing stored values
// ---------------------------------------------------------------------------

/** Object keys in a fixed order, so equal values always serialise the same. */
export function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, canonical((value as Record<string, unknown>)[key])]),
  );
}

/**
 * Whether two stored values are equal. Two reads of an unchanged value
 * serialise the same, so the plain comparison settles most of them; only
 * values that differ, or hold their keys in another order, need the
 * canonical one. Every save compares every element, placement and
 * relationship of the diagram this way.
 */
const sameValue = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b) || JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

const recordOf = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/*
 * A save can rewrite stored data without the user having changed anything.
 * The editor does not count these as edits (hooks/diagram-serialization.ts),
 * and they are not steps either:
 *
 * - values of calculated attributes, which follow from the rest of the model;
 * - the style an element of a model shows because its type has it: the editor
 *   copies it onto the element and refreshes the copy when the type changes;
 * - the display settings the editor gives a relationship that has none yet
 *   (one made by an import, a template or the API).
 */

/** The style settings of an element (the keys of `ElementStyle` in client/src/lib/element-style.ts). */
export const ELEMENT_STYLE_KEYS = ["icon", "color", "borderWidth", "borderStyle", "shape", "fill", "showTypeLabel", "descriptionOnCard"] as const;

/** Whether an element of a model shows its type's style (`matchesTypeStyle` in the client). */
function showsTypeStyle(data: Record<string, unknown>): boolean {
  if (!data.typeId) return false;
  if (data.inheritStyle === true) return true;
  if (data.inheritStyle === false) return false;
  return !data.icon && !data.color;
}

/** An element's content as far as a change to it is the user's. */
function userContent(node: { type: string; data?: unknown }) {
  const data = recordOf(withoutCalculatedValues(node.data));
  if (node.type !== "part" || !showsTypeStyle(data)) return { type: node.type, data };
  const own: Record<string, unknown> = { ...data, inheritStyle: true };
  for (const key of ELEMENT_STYLE_KEYS) delete own[key];
  return { type: node.type, data: own };
}

const sameNodeContent = (a: { type: string; data?: unknown }, b: { type: string; data?: unknown }) =>
  sameValue(userContent(a), userContent(b));

/** The display settings the editor fills in on a relationship that has none (`normalizeEdgeData` in the client). */
export const EDGE_DISPLAY_DEFAULT_KEYS = ["pathType", "lineStyle", "sourceArrow", "targetArrow"] as const;

/** Whether a relationship is the same after a save, apart from display settings it did not have before. */
function sameEdgeForUser(before: TimelineEdge, after: TimelineEdge): boolean {
  const was = recordOf(withoutCalculatedValues(before.data));
  const is = recordOf(withoutCalculatedValues(after.data));
  const filled = { ...was };
  for (const key of EDGE_DISPLAY_DEFAULT_KEYS) {
    if (was[key] === undefined && is[key] !== undefined) filled[key] = is[key];
  }
  return sameValue({ ...before, data: filled }, { ...after, data: is });
}

/** Where a relationship's line runs: what Auto layout sets on it (`applyEdgeLayout` in shared/edge-route.ts). */
const EDGE_ROUTE_KEYS = ["route", "sourceAnchor", "targetAnchor"] as const;

/** Whether only the line of a relationship runs differently: its sides, places and route. */
function onlyRerouted(before: TimelineEdge, after: TimelineEdge): boolean {
  const withoutRoute = (edge: TimelineEdge): TimelineEdge => {
    const data = { ...recordOf(edge.data) };
    for (const key of EDGE_ROUTE_KEYS) delete data[key];
    return { ...edge, sourceHandle: null, targetHandle: null, data };
  };
  return sameEdgeForUser(withoutRoute(before), withoutRoute(after));
}

// ---------------------------------------------------------------------------
// Inverting
// ---------------------------------------------------------------------------

export function invertOp(op: TimelineOp): TimelineOp {
  switch (op.op) {
    case "node-create":
      return { op: "node-delete", node: op.node };
    case "node-delete":
      return { op: "node-create", node: op.node };
    case "node-update":
      return { op: "node-update", id: op.id, before: op.after, after: op.before };
    case "placement-add":
      return { ...op, op: "placement-remove" };
    case "placement-remove":
      return { ...op, op: "placement-add" };
    case "placement-move":
      return { ...op, before: op.after, after: op.before };
    case "edge-add":
      return { ...op, op: "edge-remove" };
    case "edge-remove":
      return { ...op, op: "edge-add" };
    case "edge-update":
      return { ...op, before: op.after, after: op.before };
    case "view-create":
      return { op: "view-delete", view: op.view };
    case "view-delete":
      return { op: "view-create", view: op.view };
  }
}

/** The operations that undo `ops`: each inverted, last first. */
export function invertOps(ops: TimelineOp[]): TimelineOp[] {
  return [...ops].reverse().map(invertOp);
}

// ---------------------------------------------------------------------------
// A project's model in memory
// ---------------------------------------------------------------------------

export type StateView = {
  view: TimelineView;
  placements: Map<string, TimelinePlacement>;
  edges: Map<string, TimelineEdge>;
};

export type ProjectState = {
  /** The project's own elements. */
  nodes: Map<string, TimelineNode>;
  /** Elements of the metamodels the project references: they can be placed, not changed. */
  external: Map<string, TimelineNode>;
  /** Every diagram of the project (patterns included, so their elements count as placed). */
  views: Map<number, StateView>;
  /** Element ids that exist in a project this one does not reference. */
  blockedNodeIds: Set<string>;
  /** Relationship ids that are in use in another project. */
  blockedEdgeIds: Set<string>;
};

export function emptyProjectState(): ProjectState {
  return { nodes: new Map(), external: new Map(), views: new Map(), blockedNodeIds: new Set(), blockedEdgeIds: new Set() };
}

function isPlaced(state: ProjectState, nodeId: string): boolean {
  for (const view of Array.from(state.views.values())) {
    if (view.placements.has(nodeId)) return true;
  }
  return false;
}

function edgeIdInUse(state: ProjectState, edgeId: string): boolean {
  if (state.blockedEdgeIds.has(edgeId)) return true;
  for (const view of Array.from(state.views.values())) {
    if (view.edges.has(edgeId)) return true;
  }
  return false;
}

/**
 * Applies operations to the model in memory and returns the ones that took
 * effect, as they took effect.
 *
 * The model may have moved on in ways the timeline did not record (an
 * element of a referenced metamodel was deleted, data was repaired). An
 * operation that no longer fits is therefore left out instead of failing,
 * and one that removes something records what was really there. The result
 * keeps every rule the editor relies on: relationships connect elements of
 * their diagram, an element exists exactly as long as it is placed
 * somewhere, and ids stay unique.
 */
export function applyOps(state: ProjectState, ops: TimelineOp[]): TimelineOp[] {
  const applied: TimelineOp[] = [];
  /** Elements that lost a placement or were created: deleted at the end when they are placed nowhere. */
  const loosened = new Set<string>();
  /** Elements created here. One that ends up placed nowhere was never created. */
  const created = new Set<string>();

  const removePlacement = (view: StateView, viewId: number, nodeId: string) => {
    const placement = view.placements.get(nodeId);
    if (!placement) return;
    for (const edge of Array.from(view.edges.values())) {
      if (edge.source !== nodeId && edge.target !== nodeId) continue;
      view.edges.delete(edge.id);
      applied.push({ op: "edge-remove", viewId, edge });
    }
    view.placements.delete(nodeId);
    loosened.add(nodeId);
    applied.push({ op: "placement-remove", viewId, nodeId, placement });
  };

  for (const op of ops) {
    switch (op.op) {
      case "node-create": {
        const { id } = op.node;
        if (state.nodes.has(id) || state.external.has(id) || state.blockedNodeIds.has(id)) break;
        state.nodes.set(id, op.node);
        loosened.add(id);
        created.add(id);
        applied.push(op);
        break;
      }
      case "node-delete": {
        const current = state.nodes.get(op.node.id);
        if (!current || isPlaced(state, current.id)) break;
        state.nodes.delete(current.id);
        loosened.delete(current.id);
        created.delete(current.id);
        applied.push({ op: "node-delete", node: current });
        break;
      }
      case "node-update": {
        const current = state.nodes.get(op.id);
        if (!current || sameNodeContent(current, op.after)) break;
        state.nodes.set(op.id, { id: op.id, type: op.after.type, data: op.after.data });
        applied.push({ op: "node-update", id: op.id, before: { type: current.type, data: current.data }, after: op.after });
        break;
      }
      case "placement-add": {
        const view = state.views.get(op.viewId);
        if (!view || view.placements.has(op.nodeId)) break;
        if (!state.nodes.has(op.nodeId) && !state.external.has(op.nodeId)) break;
        view.placements.set(op.nodeId, op.placement);
        applied.push(op);
        break;
      }
      case "placement-remove": {
        const view = state.views.get(op.viewId);
        if (view) removePlacement(view, op.viewId, op.nodeId);
        break;
      }
      case "placement-move": {
        const view = state.views.get(op.viewId);
        const current = view?.placements.get(op.nodeId);
        if (!view || !current || sameValue(current, op.after)) break;
        view.placements.set(op.nodeId, op.after);
        applied.push({ ...op, before: current });
        break;
      }
      case "edge-add": {
        const view = state.views.get(op.viewId);
        if (!view || edgeIdInUse(state, op.edge.id)) break;
        if (!view.placements.has(op.edge.source) || !view.placements.has(op.edge.target)) break;
        view.edges.set(op.edge.id, op.edge);
        applied.push(op);
        break;
      }
      case "edge-remove": {
        const view = state.views.get(op.viewId);
        const current = view?.edges.get(op.edge.id);
        if (!view || !current) break;
        view.edges.delete(current.id);
        applied.push({ op: "edge-remove", viewId: op.viewId, edge: current });
        break;
      }
      case "edge-update": {
        const view = state.views.get(op.viewId);
        const current = view?.edges.get(op.after.id);
        if (!view || !current || sameValue(current, op.after)) break;
        if (!view.placements.has(op.after.source) || !view.placements.has(op.after.target)) break;
        view.edges.set(current.id, op.after);
        applied.push({ op: "edge-update", viewId: op.viewId, before: current, after: op.after });
        break;
      }
      case "view-create": {
        if (state.views.has(op.view.id)) break;
        state.views.set(op.view.id, { view: op.view, placements: new Map(), edges: new Map() });
        applied.push(op);
        break;
      }
      case "view-delete": {
        const view = state.views.get(op.view.id);
        if (!view) break;
        for (const nodeId of Array.from(view.placements.keys())) removePlacement(view, op.view.id, nodeId);
        state.views.delete(op.view.id);
        applied.push({ op: "view-delete", view: view.view });
        break;
      }
    }
  }

  for (const nodeId of Array.from(loosened)) {
    const node = state.nodes.get(nodeId);
    if (!node || isPlaced(state, nodeId)) continue;
    state.nodes.delete(nodeId);
    if (created.has(nodeId)) {
      const index = applied.findIndex((op) => op.op === "node-create" && op.node.id === nodeId);
      applied.splice(index, 1);
    } else {
      applied.push({ op: "node-delete", node });
    }
  }
  return applied;
}

/** A copy of a model in memory that `applyOps` can change without changing the original. */
export function copyProjectState(state: ProjectState): ProjectState {
  const views = new Map<number, StateView>();
  for (const [id, entry] of Array.from(state.views)) {
    views.set(id, { view: entry.view, placements: new Map(entry.placements), edges: new Map(entry.edges) });
  }
  return { ...state, nodes: new Map(state.nodes), views };
}

/**
 * The operations that turn the model `before` into `after`, one per thing
 * that differs: what a restore records. Recording the operations a restore
 * went through instead keeps every change of every step it undid, and
 * undoing that restore keeps them all again, so steps grew threefold with
 * each restore that went back past an earlier one.
 *
 * The order keeps the model valid both ways, so the list can be applied and
 * its inverse too: removals first (relationships, placements, elements,
 * diagrams), then additions (diagrams, elements, placements, relationships),
 * then changes, which only touch what is there before and after. A
 * relationship that connects other elements now is removed and added again,
 * since a change could not be undone before its old ends are back.
 */
export function netOps(before: ProjectState, after: ProjectState): TimelineOp[] {
  const removed: TimelineOp[] = [];
  const removedPlacements: TimelineOp[] = [];
  const removedNodes: TimelineOp[] = [];
  const removedViews: TimelineOp[] = [];
  const addedViews: TimelineOp[] = [];
  const addedNodes: TimelineOp[] = [];
  const addedPlacements: TimelineOp[] = [];
  const added: TimelineOp[] = [];
  const changed: TimelineOp[] = [];

  const viewIds = new Set([...Array.from(before.views.keys()), ...Array.from(after.views.keys())]);
  for (const viewId of Array.from(viewIds)) {
    const was = before.views.get(viewId);
    const is = after.views.get(viewId);
    // A diagram that differs (deleted and made again) is removed and added whole, like one that came or went.
    const same = !!was && !!is && sameValue(was.view, is.view);
    if (was && !same) {
      for (const edge of Array.from(was.edges.values())) removed.push({ op: "edge-remove", viewId, edge });
      for (const [nodeId, placement] of Array.from(was.placements)) removedPlacements.push({ op: "placement-remove", viewId, nodeId, placement });
      removedViews.push({ op: "view-delete", view: was.view });
    }
    if (is && !same) {
      addedViews.push({ op: "view-create", view: is.view });
      for (const [nodeId, placement] of Array.from(is.placements)) addedPlacements.push({ op: "placement-add", viewId, nodeId, placement });
      for (const edge of Array.from(is.edges.values())) added.push({ op: "edge-add", viewId, edge });
    }
    if (!was || !is || !same) continue;

    for (const [id, edge] of Array.from(was.edges)) {
      const next = is.edges.get(id);
      if (next && next.source === edge.source && next.target === edge.target) {
        if (!sameValue(edge, next)) changed.push({ op: "edge-update", viewId, before: edge, after: next });
      } else {
        removed.push({ op: "edge-remove", viewId, edge });
      }
    }
    for (const [id, edge] of Array.from(is.edges)) {
      const old = was.edges.get(id);
      if (!old || old.source !== edge.source || old.target !== edge.target) added.push({ op: "edge-add", viewId, edge });
    }
    for (const [nodeId, placement] of Array.from(was.placements)) {
      const next = is.placements.get(nodeId);
      if (!next) removedPlacements.push({ op: "placement-remove", viewId, nodeId, placement });
      else if (!sameValue(placement, next)) changed.push({ op: "placement-move", viewId, nodeId, before: placement, after: next });
    }
    for (const [nodeId, placement] of Array.from(is.placements)) {
      if (!was.placements.has(nodeId)) addedPlacements.push({ op: "placement-add", viewId, nodeId, placement });
    }
  }

  for (const [id, node] of Array.from(before.nodes)) {
    const next = after.nodes.get(id);
    if (!next) removedNodes.push({ op: "node-delete", node });
    else if (!sameValue({ type: node.type, data: node.data }, { type: next.type, data: next.data })) {
      changed.push({ op: "node-update", id, before: { type: node.type, data: node.data }, after: { type: next.type, data: next.data } });
    }
  }
  for (const [id, node] of Array.from(after.nodes)) {
    if (!before.nodes.has(id)) addedNodes.push({ op: "node-create", node });
  }

  return [...removed, ...removedPlacements, ...removedNodes, ...removedViews, ...addedViews, ...addedNodes, ...addedPlacements, ...added, ...changed];
}

/** The ids an operation list may bring (back) into the model: what has to be checked against other projects. */
export function introducedIds(ops: TimelineOp[]): { nodeIds: string[]; edgeIds: string[] } {
  const nodeIds = new Set<string>();
  const edgeIds = new Set<string>();
  for (const op of ops) {
    if (op.op === "node-create") nodeIds.add(op.node.id);
    else if (op.op === "placement-add") nodeIds.add(op.nodeId);
    else if (op.op === "edge-add") edgeIds.add(op.edge.id);
  }
  return { nodeIds: Array.from(nodeIds), edgeIds: Array.from(edgeIds) };
}

// ---------------------------------------------------------------------------
// From a save to steps
// ---------------------------------------------------------------------------

/** What a save can change, read before and after it. */
export type ViewSnapshot = {
  /**
   * The project's own elements among those placed in the diagram before or
   * after the save, as far as they exist at this point.
   */
  nodes: Map<string, TimelineNode>;
  placements: Map<string, TimelinePlacement>;
  edges: Map<string, TimelineEdge>;
};

export type StepDraft = {
  kind: TimelineStepKind;
  /** The element or relationship of a step about one. */
  subjectId: string | null;
  count: number;
  ops: TimelineOp[];
};

/** Looks up the name of an element for a step's title. */
export type LabelLookup = (nodeId: string) => string | undefined;

export function labelOfData(data: unknown): string {
  const label = data && typeof data === "object" && !Array.isArray(data) ? (data as { label?: unknown }).label : undefined;
  return typeof label === "string" ? label.trim() : "";
}

/**
 * The steps a save made, from the diagram as stored before and after it.
 *
 * Each changed element or relationship is a step of its own, unless more
 * than `STEP_BULK_THRESHOLD` changed the same way (a paste, a pattern, an
 * import): those are one step. Moved elements are always one step, with the
 * lines that were redrawn around them (Auto layout does both).
 *
 * The order keeps the model valid after every step: elements come before
 * the relationships that connect them, and relationships go before the
 * elements they connected.
 */
export function diffView(viewId: number, before: ViewSnapshot, after: ViewSnapshot): StepDraft[] {
  const groups = new Map<TimelineStepKind, Array<{ subjectId: string; ops: TimelineOp[] }>>();
  const add = (kind: TimelineStepKind, subjectId: string, ops: TimelineOp[]) => {
    const list = groups.get(kind) ?? [];
    list.push({ subjectId, ops });
    groups.set(kind, list);
  };
  const moves: TimelineOp[] = [];
  const reroutes: TimelineOp[] = [];

  for (const [nodeId, placement] of Array.from(after.placements)) {
    const previous = before.placements.get(nodeId);
    if (!previous) {
      const node = after.nodes.get(nodeId);
      if (node && !before.nodes.has(nodeId)) {
        add("element-added", nodeId, [
          { op: "node-create", node },
          { op: "placement-add", viewId, nodeId, placement },
        ]);
      } else {
        add("element-placed", nodeId, [{ op: "placement-add", viewId, nodeId, placement }]);
      }
    } else if (!sameValue(previous, placement)) {
      moves.push({ op: "placement-move", viewId, nodeId, before: previous, after: placement });
    }
    const was = before.nodes.get(nodeId);
    const is = after.nodes.get(nodeId);
    if (was && is && !sameNodeContent(was, is)) {
      add("element-changed", nodeId, [
        { op: "node-update", id: nodeId, before: { type: was.type, data: was.data }, after: { type: is.type, data: is.data } },
      ]);
    }
  }

  for (const [edgeId, edge] of Array.from(after.edges)) {
    const previous = before.edges.get(edgeId);
    if (!previous) add("relationship-added", edgeId, [{ op: "edge-add", viewId, edge }]);
    else if (!sameEdgeForUser(previous, edge)) {
      const update: TimelineOp = { op: "edge-update", viewId, before: previous, after: edge };
      if (moves.length > 0 && onlyRerouted(previous, edge)) reroutes.push(update);
      else add("relationship-changed", edgeId, [update]);
    }
  }
  for (const [edgeId, edge] of Array.from(before.edges)) {
    if (!after.edges.has(edgeId)) add("relationship-removed", edgeId, [{ op: "edge-remove", viewId, edge }]);
  }

  for (const [nodeId, placement] of Array.from(before.placements)) {
    if (after.placements.has(nodeId)) continue;
    const node = before.nodes.get(nodeId);
    const remove: TimelineOp = { op: "placement-remove", viewId, nodeId, placement };
    if (node && !after.nodes.has(nodeId)) add("element-removed", nodeId, [remove, { op: "node-delete", node }]);
    else add("element-unplaced", nodeId, [remove]);
  }

  const order: TimelineStepKind[] = [
    "element-added",
    "element-placed",
    "element-changed",
    "relationship-added",
    "relationship-changed",
    "relationship-removed",
    "element-unplaced",
    "element-removed",
  ];
  const drafts: StepDraft[] = [];
  for (const kind of order) {
    const entries = groups.get(kind) ?? [];
    if (entries.length > STEP_BULK_THRESHOLD) {
      // Placements go before the deletions (and creations before the placements) of all of them.
      const ops = entries.flatMap((entry) => entry.ops);
      const rank = (op: TimelineOp) => (op.op === "node-create" ? 0 : op.op === "node-delete" ? 2 : 1);
      drafts.push({ kind, subjectId: null, count: entries.length, ops: [...ops].sort((a, b) => rank(a) - rank(b)) });
    } else {
      for (const entry of entries) drafts.push({ kind, subjectId: entry.subjectId, count: 1, ops: entry.ops });
    }
  }
  if (moves.length > 0) drafts.push({ kind: "layout", subjectId: null, count: moves.length, ops: [...moves, ...reroutes] });
  return drafts;
}

// ---------------------------------------------------------------------------
// Merging a step into the one before
// ---------------------------------------------------------------------------

/** Steps that take a following step of the same kind about the same thing into them. */
export const MERGEABLE_STEP_KINDS: TimelineStepKind[] = ["element-changed", "relationship-changed", "layout"];

/**
 * The operations of two steps about the same thing as one step: from the
 * state before the first to the state after the second. Empty when the
 * second took the first back.
 */
export function mergeOps(kind: TimelineStepKind, earlier: TimelineOp[], later: TimelineOp[]): TimelineOp[] | null {
  if (kind === "element-changed") {
    const [a] = earlier;
    const [b] = later;
    if (earlier.length !== 1 || later.length !== 1 || a.op !== "node-update" || b.op !== "node-update" || a.id !== b.id) return null;
    return sameNodeContent(a.before, b.after) ? [] : [{ op: "node-update", id: a.id, before: a.before, after: b.after }];
  }
  if (kind === "relationship-changed") {
    const [a] = earlier;
    const [b] = later;
    if (earlier.length !== 1 || later.length !== 1 || a.op !== "edge-update" || b.op !== "edge-update") return null;
    if (a.viewId !== b.viewId || a.after.id !== b.after.id) return null;
    return sameValue(a.before, b.after) ? [] : [{ op: "edge-update", viewId: a.viewId, before: a.before, after: b.after }];
  }
  if (kind === "layout") {
    const moves = new Map<string, Extract<TimelineOp, { op: "placement-move" }>>();
    const reroutes = new Map<string, Extract<TimelineOp, { op: "edge-update" }>>();
    for (const op of [...earlier, ...later]) {
      if (op.op === "placement-move") {
        const first = moves.get(op.nodeId);
        moves.set(op.nodeId, first ? { ...first, after: op.after } : op);
      } else if (op.op === "edge-update") {
        const first = reroutes.get(op.after.id);
        reroutes.set(op.after.id, first ? { ...first, after: op.after } : op);
      } else return null;
    }
    return [...Array.from(moves.values()), ...Array.from(reroutes.values())].filter((op) => !sameValue(op.before, op.after));
  }
  return null;
}

// ---------------------------------------------------------------------------
// Titles
// ---------------------------------------------------------------------------

const quoted = (label: string | undefined, fallback: string) => (label ? `"${label}"` : fallback);

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

/** What changed on an element, as far as one word says it. */
function changeOf(before: { type: string; data?: unknown }, after: { type: string; data?: unknown }) {
  const a = userContent(before).data;
  const b = userContent(after).data;
  const changed = new Set<string>();
  for (const key of Array.from(new Set([...Object.keys(a), ...Object.keys(b)]))) {
    if (!sameValue(a[key], b[key])) changed.add(key);
  }
  if (before.type !== after.type) changed.add("type");
  const only = (...keys: string[]) => changed.size > 0 && Array.from(changed).every((key) => keys.includes(key));
  if (only("label")) return "name";
  if (only("type", "typeId")) return "type";
  if (only("attributes")) return "attributes";
  if (only("description")) return "description";
  return "other";
}

/** The title of a step, from what it did. */
export function describeStep(kind: TimelineStepKind, ops: TimelineOp[], count: number, labelOf: LabelLookup): string {
  const nodeOp = ops.find((op) => op.op === "node-create" || op.op === "node-delete") as
    | Extract<TimelineOp, { op: "node-create" | "node-delete" }>
    | undefined;
  const placementOp = ops.find((op) => op.op === "placement-add" || op.op === "placement-remove" || op.op === "placement-move") as
    | Extract<TimelineOp, { op: "placement-add" | "placement-remove" | "placement-move" }>
    | undefined;
  const element = quoted(
    (nodeOp ? labelOfData(nodeOp.node.data) : undefined) || (placementOp ? labelOf(placementOp.nodeId) : undefined),
    "an unnamed element",
  );
  const relationship = (edge: TimelineEdge) =>
    `${quoted(labelOf(edge.source), "an unnamed element")} → ${quoted(labelOf(edge.target), "an unnamed element")}`;

  switch (kind) {
    case "element-added":
      return count > 1 ? `Added ${count} elements` : `Added ${element}`;
    case "element-placed":
      return count > 1 ? `Placed ${count} elements in the diagram` : `Placed ${element} in the diagram`;
    case "element-unplaced":
      return count > 1 ? `Took ${count} elements off the diagram` : `Took ${element} off the diagram`;
    case "element-removed":
      return count > 1 ? `Removed ${count} elements` : `Removed ${element}`;
    case "element-changed": {
      const update = ops.find((op) => op.op === "node-update") as Extract<TimelineOp, { op: "node-update" }> | undefined;
      if (count > 1 || !update) return `Changed ${count} elements`;
      const was = labelOfData(update.before.data);
      const name = quoted(labelOfData(update.after.data), "an unnamed element");
      switch (changeOf(update.before, update.after)) {
        case "name":
          return `Renamed ${quoted(was, "an unnamed element")} to ${name}`;
        case "type":
          return `Changed the type of ${name}`;
        case "attributes":
          return `Changed the attributes of ${name}`;
        case "description":
          return `Changed the description of ${name}`;
        default:
          return `Changed ${name}`;
      }
    }
    case "relationship-added": {
      const added = ops.find((op) => op.op === "edge-add") as Extract<TimelineOp, { op: "edge-add" }> | undefined;
      return count > 1 || !added ? `Added ${count} relationships` : `Connected ${relationship(added.edge)}`;
    }
    case "relationship-changed": {
      const update = ops.find((op) => op.op === "edge-update") as Extract<TimelineOp, { op: "edge-update" }> | undefined;
      return count > 1 || !update ? `Changed ${count} relationships` : `Changed the relationship ${relationship(update.after)}`;
    }
    case "relationship-removed": {
      const removed = ops.find((op) => op.op === "edge-remove") as Extract<TimelineOp, { op: "edge-remove" }> | undefined;
      return count > 1 || !removed ? `Removed ${count} relationships` : `Removed the relationship ${relationship(removed.edge)}`;
    }
    case "layout":
      // The elements are back where they were, only their relationships run differently.
      if (ops.length > 0 && !placementOp) return "Redrew relationships";
      return count > 1 ? `Arranged ${count} elements` : `Moved ${element}`;
    case "diagram-created": {
      const created = ops.find((op) => op.op === "view-create") as Extract<TimelineOp, { op: "view-create" }> | undefined;
      return `Created the diagram ${quoted(created?.view.name.trim(), "without a name")}`;
    }
    case "diagram-deleted": {
      const deleted = ops.find((op) => op.op === "view-delete") as Extract<TimelineOp, { op: "view-delete" }> | undefined;
      return `Deleted the diagram ${quoted(deleted?.view.name.trim(), "without a name")}`;
    }
    case "restore":
      return `Restored an earlier state (${count} ${plural(count, "step", "steps")} undone)`;
  }
}
