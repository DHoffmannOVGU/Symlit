import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { STEP_BULK_THRESHOLD, type TimelineEdge, type TimelineNode, type TimelineOp, type TimelinePlacement, type TimelineView } from "@shared/timeline";
import { ELEMENT_STYLE_KEYS as CLIENT_STYLE_KEYS, matchesTypeStyle } from "../../client/src/lib/element-style";
import {
  applyOps,
  canonical,
  describeStep,
  diffView,
  EDGE_DISPLAY_DEFAULT_KEYS,
  ELEMENT_STYLE_KEYS,
  emptyProjectState,
  introducedIds,
  invertOp,
  invertOps,
  mergeOps,
  type ProjectState,
  type ViewSnapshot,
} from "./timeline-engine";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const VIEW = 1;
const OTHER_VIEW = 2;

const node = (id: string, label = id, extra: Record<string, unknown> = {}): TimelineNode => ({
  id,
  type: "part",
  data: { label, ...extra },
});
const at = (x: number, y = 0, parentId: string | null = null): TimelinePlacement => ({ position: { x, y }, parentId });
const edge = (id: string, source: string, target: string, data: unknown = null): TimelineEdge => ({
  id,
  source,
  target,
  edgeType: "association",
  sourceHandle: "right",
  targetHandle: "left",
  data,
});
const view = (id: number, name = `Diagram ${id}`, viewType = "view"): TimelineView => ({
  id,
  name,
  description: null,
  viewType,
  modelRules: [],
  createdAt: "2026-01-01T00:00:00.000Z",
});

const snapshot = (
  nodes: TimelineNode[],
  placements: Array<[string, TimelinePlacement]>,
  edges: TimelineEdge[] = [],
): ViewSnapshot => ({
  nodes: new Map(nodes.map((entry) => [entry.id, entry])),
  placements: new Map(placements),
  edges: new Map(edges.map((entry) => [entry.id, entry])),
});

/** A project with the given diagrams; elements are placed where `placements` says. */
function project(
  nodes: TimelineNode[],
  views: Array<{ id: number; placements?: Array<[string, TimelinePlacement]>; edges?: TimelineEdge[]; viewType?: string }>,
): ProjectState {
  const state = emptyProjectState();
  for (const entry of nodes) state.nodes.set(entry.id, entry);
  for (const entry of views) {
    state.views.set(entry.id, {
      view: view(entry.id, `Diagram ${entry.id}`, entry.viewType),
      placements: new Map(entry.placements ?? []),
      edges: new Map((entry.edges ?? []).map((item) => [item.id, item])),
    });
  }
  return state;
}

/** The model as plain data, for comparing two states. */
const plain = (state: ProjectState) =>
  canonical({
    nodes: Array.from(state.nodes.values()).sort((a, b) => a.id.localeCompare(b.id)),
    views: Array.from(state.views.values())
      .sort((a, b) => a.view.id - b.view.id)
      .map((entry) => ({
        view: entry.view,
        placements: Array.from(entry.placements).sort(([a], [b]) => a.localeCompare(b)),
        edges: Array.from(entry.edges.values()).sort((a, b) => a.id.localeCompare(b.id)),
      })),
  });

/** The rules the editor relies on. */
function assertValid(state: ProjectState) {
  const edgeIds = new Set<string>();
  const placed = new Set<string>();
  for (const [viewId, entry] of Array.from(state.views)) {
    for (const nodeId of Array.from(entry.placements.keys())) {
      placed.add(nodeId);
      assert.ok(state.nodes.has(nodeId) || state.external.has(nodeId), `diagram ${viewId} places the missing element ${nodeId}`);
    }
    for (const item of Array.from(entry.edges.values())) {
      assert.ok(entry.placements.has(item.source), `${item.id} starts at an element that is not in diagram ${viewId}`);
      assert.ok(entry.placements.has(item.target), `${item.id} ends at an element that is not in diagram ${viewId}`);
      assert.ok(!edgeIds.has(item.id), `relationship id ${item.id} is used twice`);
      edgeIds.add(item.id);
    }
  }
  for (const nodeId of Array.from(state.nodes.keys())) assert.ok(placed.has(nodeId), `element ${nodeId} is placed nowhere`);
}

const labels = (...nodes: TimelineNode[]) => {
  const byId = new Map(nodes.map((entry) => [entry.id, (entry.data as { label: string }).label]));
  return (id: string) => byId.get(id);
};

// ---------------------------------------------------------------------------
// Inverting
// ---------------------------------------------------------------------------

const everyOp: TimelineOp[] = [
  { op: "node-create", node: node("a") },
  { op: "node-delete", node: node("a") },
  { op: "node-update", id: "a", before: { type: "part", data: { label: "A" } }, after: { type: "part", data: { label: "B" } } },
  { op: "placement-add", viewId: VIEW, nodeId: "a", placement: at(1) },
  { op: "placement-remove", viewId: VIEW, nodeId: "a", placement: at(1) },
  { op: "placement-move", viewId: VIEW, nodeId: "a", before: at(1), after: at(2) },
  { op: "edge-add", viewId: VIEW, edge: edge("e", "a", "b") },
  { op: "edge-remove", viewId: VIEW, edge: edge("e", "a", "b") },
  { op: "edge-update", viewId: VIEW, before: edge("e", "a", "b"), after: edge("e", "b", "a") },
  { op: "view-create", view: view(VIEW) },
  { op: "view-delete", view: view(VIEW) },
];

describe("inverting operations", () => {
  test("inverting twice gives the operation back, for every kind", () => {
    for (const op of everyOp) assert.deepEqual(invertOp(invertOp(op)), op, op.op);
  });

  test("an inverse is the opposite operation with before and after swapped", () => {
    assert.equal(invertOp(everyOp[0]).op, "node-delete");
    assert.equal(invertOp(everyOp[3]).op, "placement-remove");
    assert.equal(invertOp(everyOp[6]).op, "edge-remove");
    assert.equal(invertOp(everyOp[9]).op, "view-delete");
    const update = invertOp(everyOp[2]) as Extract<TimelineOp, { op: "node-update" }>;
    assert.deepEqual(update.before.data, { label: "B" });
    assert.deepEqual(update.after.data, { label: "A" });
    const move = invertOp(everyOp[5]) as Extract<TimelineOp, { op: "placement-move" }>;
    assert.deepEqual([move.before, move.after], [at(2), at(1)]);
  });

  test("a list is undone last operation first", () => {
    const ops = [everyOp[0], everyOp[3], everyOp[6]];
    assert.deepEqual(
      invertOps(ops).map((op) => op.op),
      ["edge-remove", "placement-remove", "node-delete"],
    );
    assert.deepEqual(invertOps([]), []);
    assert.deepEqual(ops.map((op) => op.op), ["node-create", "placement-add", "edge-add"], "the input is left as it was");
  });
});

// ---------------------------------------------------------------------------
// From a save to steps
// ---------------------------------------------------------------------------

describe("the steps of a save", () => {
  test("a save that changes nothing has no steps", () => {
    const state = snapshot([node("a"), node("b")], [["a", at(0)], ["b", at(100)]], [edge("e", "a", "b")]);
    assert.deepEqual(diffView(VIEW, state, state), []);
    assert.deepEqual(diffView(VIEW, snapshot([], []), snapshot([], [])), []);
  });

  test("a new element is created and placed in one step", () => {
    const drafts = diffView(VIEW, snapshot([], []), snapshot([node("a", "Motor")], [["a", at(10, 20)]]));
    assert.equal(drafts.length, 1);
    assert.deepEqual(drafts[0], {
      kind: "element-added",
      subjectId: "a",
      count: 1,
      ops: [
        { op: "node-create", node: node("a", "Motor") },
        { op: "placement-add", viewId: VIEW, nodeId: "a", placement: at(10, 20) },
      ],
    });
  });

  test("an element that already exists in the project is only placed", () => {
    const existing = node("a", "Motor");
    const drafts = diffView(VIEW, snapshot([existing], []), snapshot([existing], [["a", at(0)]]));
    assert.deepEqual(drafts.map((draft) => [draft.kind, draft.ops.map((op) => op.op)]), [["element-placed", ["placement-add"]]]);
  });

  test("an element of a referenced metamodel is only placed and never changed", () => {
    // It is not one of the project's own elements, so neither snapshot holds it.
    const drafts = diffView(VIEW, snapshot([], []), snapshot([], [["type-1", at(0)]]));
    assert.deepEqual(drafts.map((draft) => draft.kind), ["element-placed"]);
    const removed = diffView(VIEW, snapshot([], [["type-1", at(0)]]), snapshot([], []));
    assert.deepEqual(removed.map((draft) => [draft.kind, draft.ops.map((op) => op.op)]), [["element-unplaced", ["placement-remove"]]]);
  });

  test("placing an existing element and editing it in the same save are two steps", () => {
    const drafts = diffView(VIEW, snapshot([node("a", "Motor")], []), snapshot([node("a", "Engine")], [["a", at(0)]]));
    assert.deepEqual(drafts.map((draft) => draft.kind), ["element-placed", "element-changed"]);
  });

  test("a changed element keeps what it was and what it is", () => {
    const drafts = diffView(VIEW, snapshot([node("a", "Motor")], [["a", at(0)]]), snapshot([node("a", "Engine")], [["a", at(0)]]));
    assert.equal(drafts.length, 1);
    assert.deepEqual(drafts[0].ops, [
      { op: "node-update", id: "a", before: { type: "part", data: { label: "Motor" } }, after: { type: "part", data: { label: "Engine" } } },
    ]);
  });

  test("a changed element kind is a change", () => {
    const before = snapshot([node("a")], [["a", at(0)]]);
    const after = snapshot([{ ...node("a"), type: "partdef" }], [["a", at(0)]]);
    assert.deepEqual(diffView(VIEW, before, after).map((draft) => draft.kind), ["element-changed"]);
  });

  test("the order of keys in stored data is not a change", () => {
    const before = snapshot([{ id: "a", type: "part", data: { label: "A", description: "d", style: { a: 1, b: 2 } } }], [["a", at(0)]]);
    const after = snapshot([{ id: "a", type: "part", data: { style: { b: 2, a: 1 }, description: "d", label: "A" } }], [["a", at(0)]]);
    assert.deepEqual(diffView(VIEW, before, after), []);
  });

  test("a recalculated value is not a change, another attribute value is", () => {
    const withValue = (calculated: string, plainValue: string) =>
      node("a", "Frame", {
        attributes: [
          { id: "mass", name: "mass", type: "number", value: plainValue },
          { id: "total", name: "total", type: "derived", formula: "[mass] * 2", value: calculated },
        ],
      });
    const before = snapshot([withValue("4", "2")], [["a", at(0)]]);
    assert.deepEqual(diffView(VIEW, before, snapshot([withValue("999", "2")], [["a", at(0)]])), []);
    assert.deepEqual(
      diffView(VIEW, before, snapshot([withValue("6", "3")], [["a", at(0)]])).map((draft) => draft.kind),
      ["element-changed"],
    );
  });

  test("the style an element shows because its type has it is not a change; its own style is", () => {
    const styled = (extra: Record<string, unknown>) => snapshot([node("a", "Motor", { typeId: "t1", ...extra })], [["a", at(0)]]);
    // The type's colour changed: the editor refreshed the copy on the element.
    assert.deepEqual(diffView(VIEW, styled({ inheritStyle: true, color: "#111111", icon: "cog" }), styled({ inheritStyle: true, color: "#222222", shape: "pill" })), []);
    // Saved before the marker existed, without a style of its own: it matched its type then, too.
    assert.deepEqual(diffView(VIEW, styled({}), styled({ inheritStyle: true, color: "#222222", icon: "cog" })), []);

    const own = diffView(VIEW, styled({ inheritStyle: false, color: "#111111" }), styled({ inheritStyle: false, color: "#222222" }));
    assert.deepEqual(own.map((draft) => draft.kind), ["element-changed"]);
    const detached = diffView(VIEW, styled({ inheritStyle: true, color: "#111111" }), styled({ inheritStyle: false, color: "#111111" }));
    assert.deepEqual(detached.map((draft) => draft.kind), ["element-changed"], "giving an element its own style is a change");
    // A type in a metamodel has no type to take a style from: its colour is its own.
    const type = (color: string) => snapshot([{ id: "t", type: "partdef", data: { label: "Motor", typeId: "base", color } }], [["t", at(0)]]);
    assert.deepEqual(diffView(VIEW, type("#111111"), type("#222222")).map((draft) => draft.kind), ["element-changed"]);
    // A rename next to a refreshed style is a rename, nothing more.
    const renamed = diffView(VIEW, styled({ inheritStyle: true, color: "#111111" }), snapshot([node("a", "Drive", { typeId: "t1", inheritStyle: true, color: "#222222" })], [["a", at(0)]]));
    assert.equal(describeStep("element-changed", renamed[0].ops, 1, () => undefined), 'Renamed "Motor" to "Drive"');
  });

  test("the editor's and the timeline's idea of an element's style are the same", () => {
    assert.deepEqual([...ELEMENT_STYLE_KEYS], [...CLIENT_STYLE_KEYS]);
    // The same elements count as showing their type's style on both sides.
    const cases: Array<Record<string, unknown>> = [
      {},
      { typeId: "t" },
      { typeId: "t", inheritStyle: true, color: "#111111" },
      { typeId: "t", inheritStyle: false },
      { typeId: "t", icon: "cog" },
      { typeId: "t", color: "#111111" },
      { inheritStyle: true },
    ];
    for (const data of cases) {
      const before = snapshot([{ id: "a", type: "part", data: { label: "A", ...data, shape: "pill" } }], [["a", at(0)]]);
      const after = snapshot([{ id: "a", type: "part", data: { label: "A", ...data, shape: "square" } }], [["a", at(0)]]);
      assert.equal(diffView(VIEW, before, after).length === 0, matchesTypeStyle(data), JSON.stringify(data));
    }
  });

  test("display settings the editor fills in on a relationship that had none are not a change", () => {
    const places: Array<[string, TimelinePlacement]> = [["a", at(0)], ["b", at(100)]];
    const nodes = [node("a"), node("b")];
    const bare = edge("e", "a", "b", { edgeType: "association", label: "holds" });
    const filled = edge("e", "a", "b", { edgeType: "association", label: "holds", pathType: "straight", lineStyle: "solid", sourceArrow: "none", targetArrow: "arrowclosed" });
    assert.deepEqual(diffView(VIEW, snapshot(nodes, places, [bare]), snapshot(nodes, places, [filled])), []);
    assert.deepEqual(diffView(VIEW, snapshot(nodes, places, [edge("e", "a", "b", null)]), snapshot(nodes, places, [filled])).map((draft) => draft.kind), ["relationship-changed"], "the name is new");
    assert.deepEqual([...EDGE_DISPLAY_DEFAULT_KEYS], ["pathType", "lineStyle", "sourceArrow", "targetArrow"]);

    // A setting that was there and is changed or taken away is a change.
    const dashed = edge("e", "a", "b", { ...(filled.data as object), lineStyle: "dashed" });
    assert.deepEqual(diffView(VIEW, snapshot(nodes, places, [filled]), snapshot(nodes, places, [dashed])).map((draft) => draft.kind), ["relationship-changed"]);
    assert.deepEqual(diffView(VIEW, snapshot(nodes, places, [filled]), snapshot(nodes, places, [bare])).map((draft) => draft.kind), ["relationship-changed"]);
    // Filled in next to a real change: one step, with the relationship as it really was.
    const renamed = edge("e", "a", "b", { ...(filled.data as object), label: "carries" });
    const drafts = diffView(VIEW, snapshot(nodes, places, [bare]), snapshot(nodes, places, [renamed]));
    assert.deepEqual(drafts.map((draft) => draft.kind), ["relationship-changed"]);
    assert.deepEqual((drafts[0].ops[0] as Extract<TimelineOp, { op: "edge-update" }>).before, bare);
  });

  test("relationships are added, changed and removed", () => {
    const nodes = [node("a"), node("b"), node("c")];
    const places: Array<[string, TimelinePlacement]> = [["a", at(0)], ["b", at(100)], ["c", at(200)]];
    const before = snapshot(nodes, places, [edge("keep", "a", "b"), edge("change", "a", "c"), edge("gone", "b", "c")]);
    const after = snapshot(nodes, places, [edge("keep", "a", "b"), edge("change", "c", "a"), edge("new", "b", "a")]);
    const drafts = diffView(VIEW, before, after);
    assert.deepEqual(
      drafts.map((draft) => [draft.kind, draft.subjectId]),
      [
        ["relationship-added", "new"],
        ["relationship-changed", "change"],
        ["relationship-removed", "gone"],
      ],
    );
    const change = drafts[1].ops[0] as Extract<TimelineOp, { op: "edge-update" }>;
    assert.deepEqual([change.before.source, change.after.source], ["a", "c"]);
  });

  test("an element taken off the diagram stays when it is placed elsewhere, and is removed when not", () => {
    const before = snapshot([node("shared"), node("only")], [["shared", at(0)], ["only", at(100)]]);
    // After the save `shared` still exists (another diagram shows it), `only` does not.
    const after = snapshot([node("shared")], []);
    const drafts = diffView(VIEW, before, after);
    assert.deepEqual(
      drafts.map((draft) => [draft.kind, draft.subjectId, draft.ops.map((op) => op.op)]),
      [
        ["element-unplaced", "shared", ["placement-remove"]],
        ["element-removed", "only", ["placement-remove", "node-delete"]],
      ],
    );
  });

  test("moved elements are one step, also when a parent changed", () => {
    const nodes = [node("a"), node("b"), node("c")];
    const before = snapshot(nodes, [["a", at(0)], ["b", at(100)], ["c", at(200)]]);
    const after = snapshot(nodes, [["a", at(5)], ["b", at(100, 0, "a")], ["c", at(200)]]);
    const drafts = diffView(VIEW, before, after);
    assert.equal(drafts.length, 1);
    assert.equal(drafts[0].kind, "layout");
    assert.equal(drafts[0].count, 2);
    assert.equal(drafts[0].subjectId, null);
  });

  test("lines redrawn around moved elements belong to that step; a relationship changed otherwise does not", () => {
    const nodes = [node("a"), node("b"), node("c")];
    const places = (x: number): Array<[string, TimelinePlacement]> => [["a", at(x)], ["b", at(100)], ["c", at(200)]];
    const route = { points: [{ x: 0, y: 0 }, { x: 0, y: 50 }] };
    const drawn = (id: string, target: string, label: string): TimelineEdge => ({
      ...edge(id, "a", target, { label, route, sourceAnchor: { side: "bottom", offset: 0.5 }, targetAnchor: { side: "top", offset: 0.5 } }),
      sourceHandle: "bottom",
      targetHandle: "top",
    });
    const before = snapshot(nodes, places(0), [edge("ab", "a", "b", { label: "feeds" }), edge("ac", "a", "c", { label: "feeds" })]);
    const after = snapshot(nodes, places(5), [drawn("ab", "b", "feeds"), drawn("ac", "c", "supplies")]);
    const drafts = diffView(VIEW, before, after);
    assert.deepEqual(
      drafts.map((draft) => [draft.kind, draft.count, draft.ops.map((op) => op.op)]),
      [
        ["relationship-changed", 1, ["edge-update"]],
        ["layout", 1, ["placement-move", "edge-update"]],
      ],
    );
    // Without a move, attaching a line elsewhere is a change to the relationship.
    const attached = diffView(VIEW, before, snapshot(nodes, places(0), [drawn("ab", "b", "feeds"), edge("ac", "a", "c", { label: "feeds" })]));
    assert.deepEqual(attached.map((draft) => draft.kind), ["relationship-changed"]);
  });

  test(`up to ${STEP_BULK_THRESHOLD} changes of a kind are a step each, more are one step`, () => {
    const many = (count: number) => Array.from({ length: count }, (_, index) => node(`n${index}`));
    const places = (nodes: TimelineNode[]): Array<[string, TimelinePlacement]> => nodes.map((entry, index) => [entry.id, at(index * 10)]);

    const atLimit = many(STEP_BULK_THRESHOLD);
    const single = diffView(VIEW, snapshot([], []), snapshot(atLimit, places(atLimit)));
    assert.equal(single.length, STEP_BULK_THRESHOLD);
    assert.ok(single.every((draft) => draft.count === 1 && draft.subjectId !== null));

    const overLimit = many(STEP_BULK_THRESHOLD + 1);
    const bulk = diffView(VIEW, snapshot([], []), snapshot(overLimit, places(overLimit)));
    assert.equal(bulk.length, 1);
    assert.equal(bulk[0].count, STEP_BULK_THRESHOLD + 1);
    assert.equal(bulk[0].subjectId, null);
    // All elements are created before any is placed.
    const kinds = bulk[0].ops.map((op) => op.op);
    assert.equal(kinds.lastIndexOf("node-create") < kinds.indexOf("placement-add"), true);

    const removed = diffView(VIEW, snapshot(overLimit, places(overLimit)), snapshot([], []));
    assert.equal(removed.length, 1);
    const removedKinds = removed[0].ops.map((op) => op.op);
    assert.equal(removedKinds.lastIndexOf("placement-remove") < removedKinds.indexOf("node-delete"), true);
  });

  test("the model is valid after every step of a save, and the steps lead from before to after", () => {
    const before = project(
      [node("keep"), node("rename", "Old"), node("drop"), node("elsewhere")],
      [
        {
          id: VIEW,
          placements: [["keep", at(0)], ["rename", at(100)], ["drop", at(200)], ["elsewhere", at(300)]],
          edges: [edge("e-drop", "keep", "drop"), edge("e-keep", "keep", "rename"), edge("e-turn", "rename", "elsewhere")],
        },
        { id: OTHER_VIEW, placements: [["elsewhere", at(0)]] },
      ],
    );
    const beforeSnapshot = snapshot(Array.from(before.nodes.values()), Array.from(before.views.get(VIEW)!.placements), [
      ...Array.from(before.views.get(VIEW)!.edges.values()),
    ]);
    // The save: `drop` deleted, `elsewhere` taken off, `rename` renamed, `new` added and connected,
    // `e-turn` re-attached, `keep` moved.
    const afterSnapshot = snapshot(
      [node("keep"), node("rename", "New name"), node("elsewhere"), node("new")],
      [["keep", at(7)], ["rename", at(100)], ["new", at(400)]],
      [edge("e-keep", "keep", "rename"), edge("e-turn", "rename", "new"), edge("e-new", "new", "keep")],
    );
    const drafts = diffView(VIEW, beforeSnapshot, afterSnapshot);
    assert.deepEqual(
      drafts.map((draft) => draft.kind),
      [
        "element-added",
        "element-changed",
        "relationship-added",
        "relationship-changed",
        "relationship-removed",
        "element-unplaced",
        "element-removed",
        "layout",
      ],
    );

    const start = plain(before);
    const applied: TimelineOp[][] = [];
    for (const draft of drafts) {
      const effective = applyOps(before, draft.ops);
      assert.deepEqual(effective, draft.ops, `${draft.kind} applies as recorded`);
      assertValid(before);
      applied.push(effective);
    }
    const reached = before.views.get(VIEW)!;
    assert.deepEqual(canonical(Array.from(reached.placements).sort()), canonical(Array.from(afterSnapshot.placements).sort()));
    assert.deepEqual(canonical(Array.from(reached.edges.keys()).sort()), ["e-keep", "e-new", "e-turn"]);
    assert.equal(before.nodes.has("drop"), false);
    assert.equal(before.nodes.has("elsewhere"), true, "still placed in the other diagram");

    // Undone step by step, the model is valid at every point and ends where it began.
    for (const ops of applied.reverse()) {
      applyOps(before, invertOps(ops));
      assertValid(before);
    }
    assert.deepEqual(plain(before), start);
  });
});

// ---------------------------------------------------------------------------
// Applying operations
// ---------------------------------------------------------------------------

describe("applying operations", () => {
  test("an operation that fits is applied and reported as it is", () => {
    const state = project([], [{ id: VIEW }]);
    const ops: TimelineOp[] = [
      { op: "node-create", node: node("a") },
      { op: "node-create", node: node("b") },
      { op: "placement-add", viewId: VIEW, nodeId: "a", placement: at(0) },
      { op: "placement-add", viewId: VIEW, nodeId: "b", placement: at(100) },
      { op: "edge-add", viewId: VIEW, edge: edge("e", "a", "b") },
    ];
    assert.deepEqual(applyOps(state, ops), ops);
    assertValid(state);
  });

  test("creating an element whose id exists, is a referenced one or belongs to another project is left out", () => {
    const state = project([node("own")], [{ id: VIEW, placements: [["own", at(0)]] }]);
    state.external.set("type", node("type"));
    state.blockedNodeIds.add("foreign");
    for (const id of ["own", "type", "foreign"]) {
      assert.deepEqual(applyOps(state, [{ op: "node-create", node: node(id, "Changed") }]), [], id);
    }
    assert.deepEqual(state.nodes.get("own"), node("own"), "the existing element is untouched");
  });

  test("deleting an element that is missing or still placed is left out", () => {
    const state = project([node("a")], [{ id: VIEW, placements: [["a", at(0)]] }]);
    assert.deepEqual(applyOps(state, [{ op: "node-delete", node: node("missing") }]), []);
    assert.deepEqual(applyOps(state, [{ op: "node-delete", node: node("a") }]), []);
    assert.equal(state.nodes.has("a"), true);
  });

  test("a deletion reports the element as it was, not as the step remembered it", () => {
    const state = project([node("a", "Edited since")], [{ id: VIEW, placements: [["a", at(0)]] }]);
    const applied = applyOps(state, [
      { op: "placement-remove", viewId: VIEW, nodeId: "a", placement: at(999) },
      { op: "node-delete", node: node("a", "As recorded") },
    ]);
    assert.deepEqual(applied, [
      { op: "placement-remove", viewId: VIEW, nodeId: "a", placement: at(0) },
      { op: "node-delete", node: node("a", "Edited since") },
    ]);
  });

  test("updating a missing element, or one that already is that way, is left out", () => {
    const state = project([node("a", "Now")], [{ id: VIEW, placements: [["a", at(0)]] }]);
    const to = (label: string): TimelineOp => ({
      op: "node-update",
      id: "a",
      before: { type: "part", data: { label: "Recorded" } },
      after: { type: "part", data: { label } },
    });
    assert.deepEqual(applyOps(state, [{ ...to("X"), id: "missing" } as TimelineOp]), []);
    assert.deepEqual(applyOps(state, [to("Now")]), []);
    const applied = applyOps(state, [to("Then")]) as Array<Extract<TimelineOp, { op: "node-update" }>>;
    assert.deepEqual(applied[0].before.data, { label: "Now" }, "before is what was there");
    assert.deepEqual(state.nodes.get("a")?.data, { label: "Then" });
  });

  test("an element of a referenced metamodel is never updated or deleted", () => {
    const state = project([], [{ id: VIEW, placements: [["type", at(0)]] }]);
    state.external.set("type", node("type"));
    const applied = applyOps(state, [
      { op: "node-update", id: "type", before: { type: "part", data: {} }, after: { type: "part", data: { label: "Hacked" } } },
      { op: "placement-remove", viewId: VIEW, nodeId: "type", placement: at(0) },
      { op: "node-delete", node: node("type") },
    ]);
    assert.deepEqual(applied.map((op) => op.op), ["placement-remove"]);
    assert.deepEqual(state.external.get("type"), node("type"));
  });

  test("placing is left out for a missing diagram, a missing element and an element already there", () => {
    const state = project([node("a")], [{ id: VIEW, placements: [["a", at(0)]] }]);
    const place = (viewId: number, nodeId: string): TimelineOp => ({ op: "placement-add", viewId, nodeId, placement: at(50) });
    assert.deepEqual(applyOps(state, [place(99, "a")]), []);
    assert.deepEqual(applyOps(state, [place(VIEW, "missing")]), []);
    assert.deepEqual(applyOps(state, [place(VIEW, "a")]), []);
    assert.deepEqual(state.views.get(VIEW)!.placements.get("a"), at(0), "the existing placement keeps its position");
  });

  test("taking an element off a diagram removes its relationships first", () => {
    const state = project(
      [node("a"), node("b"), node("c")],
      [
        { id: VIEW, placements: [["a", at(0)], ["b", at(100)], ["c", at(200)]], edges: [edge("ab", "a", "b"), edge("ca", "c", "a"), edge("bc", "b", "c")] },
        { id: OTHER_VIEW, placements: [["a", at(0)]] },
      ],
    );
    const applied = applyOps(state, [{ op: "placement-remove", viewId: VIEW, nodeId: "a", placement: at(0) }]);
    assert.deepEqual(applied.map((op) => op.op), ["edge-remove", "edge-remove", "placement-remove"]);
    assert.deepEqual(Array.from(state.views.get(VIEW)!.edges.keys()), ["bc"]);
    assert.equal(state.nodes.has("a"), true, "still placed in the other diagram");
    assertValid(state);
  });

  test("an element that loses its last placement is deleted", () => {
    const state = project([node("a"), node("b")], [{ id: VIEW, placements: [["a", at(0)], ["b", at(1)]] }]);
    const applied = applyOps(state, [{ op: "placement-remove", viewId: VIEW, nodeId: "a", placement: at(0) }]);
    assert.deepEqual(applied.map((op) => op.op), ["placement-remove", "node-delete"]);
    assert.equal(state.nodes.has("a"), false);
    assertValid(state);
  });

  test("an element that cannot be placed is not created", () => {
    // Its diagram is gone: bringing the element back would leave it placed nowhere.
    const state = project([], [{ id: VIEW }]);
    const applied = applyOps(state, [
      { op: "node-create", node: node("a") },
      { op: "placement-add", viewId: 99, nodeId: "a", placement: at(0) },
    ]);
    assert.deepEqual(applied, []);
    assert.equal(state.nodes.size, 0);
  });

  test("an element taken off and put back in the same run is not deleted", () => {
    const state = project([node("a")], [{ id: VIEW, placements: [["a", at(0)]] }]);
    const applied = applyOps(state, [
      { op: "placement-remove", viewId: VIEW, nodeId: "a", placement: at(0) },
      { op: "placement-add", viewId: VIEW, nodeId: "a", placement: at(50) },
    ]);
    assert.deepEqual(applied.map((op) => op.op), ["placement-remove", "placement-add"]);
    assert.equal(state.nodes.has("a"), true);
  });

  test("removing or moving a placement that is not there is left out", () => {
    const state = project([node("a")], [{ id: VIEW, placements: [["a", at(0)]] }]);
    assert.deepEqual(applyOps(state, [{ op: "placement-remove", viewId: VIEW, nodeId: "missing", placement: at(0) }]), []);
    assert.deepEqual(applyOps(state, [{ op: "placement-remove", viewId: 99, nodeId: "a", placement: at(0) }]), []);
    assert.deepEqual(applyOps(state, [{ op: "placement-move", viewId: VIEW, nodeId: "missing", before: at(0), after: at(1) }]), []);
    assert.deepEqual(applyOps(state, [{ op: "placement-move", viewId: VIEW, nodeId: "a", before: at(5), after: at(0) }]), [], "already there");
    const moved = applyOps(state, [{ op: "placement-move", viewId: VIEW, nodeId: "a", before: at(5), after: at(9) }]);
    assert.deepEqual(moved, [{ op: "placement-move", viewId: VIEW, nodeId: "a", before: at(0), after: at(9) }]);
  });

  test("a relationship is only added between elements of its diagram, under an id that is free", () => {
    const state = project(
      [node("a"), node("b"), node("c")],
      [
        { id: VIEW, placements: [["a", at(0)], ["b", at(100)]], edges: [edge("taken", "a", "b")] },
        { id: OTHER_VIEW, placements: [["a", at(0)], ["c", at(100)]], edges: [edge("other", "a", "c")] },
      ],
    );
    state.blockedEdgeIds.add("foreign");
    const add = (viewId: number, item: TimelineEdge): TimelineOp => ({ op: "edge-add", viewId, edge: item });
    assert.deepEqual(applyOps(state, [add(99, edge("x", "a", "b"))]), [], "no such diagram");
    assert.deepEqual(applyOps(state, [add(VIEW, edge("x", "a", "c"))]), [], "c is not in this diagram");
    assert.deepEqual(applyOps(state, [add(VIEW, edge("x", "missing", "b"))]), [], "no such element");
    assert.deepEqual(applyOps(state, [add(VIEW, edge("taken", "b", "a"))]), [], "id used in this diagram");
    assert.deepEqual(applyOps(state, [add(VIEW, edge("other", "a", "b"))]), [], "id used in another diagram");
    assert.deepEqual(applyOps(state, [add(VIEW, edge("foreign", "a", "b"))]), [], "id used in another project");
    assert.equal(applyOps(state, [add(VIEW, edge("x", "b", "a"))]).length, 1);
    assertValid(state);
  });

  test("removing or changing a relationship that is not there is left out", () => {
    const state = project([node("a"), node("b"), node("c")], [
      { id: VIEW, placements: [["a", at(0)], ["b", at(100)]], edges: [edge("e", "a", "b", { label: "now" })] },
      { id: OTHER_VIEW, placements: [["c", at(0)]] },
    ]);
    assert.deepEqual(applyOps(state, [{ op: "edge-remove", viewId: VIEW, edge: edge("missing", "a", "b") }]), []);
    assert.deepEqual(applyOps(state, [{ op: "edge-remove", viewId: OTHER_VIEW, edge: edge("e", "a", "b") }]), [], "wrong diagram");
    assert.deepEqual(applyOps(state, [{ op: "edge-update", viewId: VIEW, before: edge("missing", "a", "b"), after: edge("missing", "b", "a") }]), []);
    assert.deepEqual(
      applyOps(state, [{ op: "edge-update", viewId: VIEW, before: edge("e", "a", "b"), after: edge("e", "a", "c") }]),
      [],
      "the new end is not in this diagram",
    );
    assert.deepEqual(
      applyOps(state, [{ op: "edge-update", viewId: VIEW, before: edge("e", "a", "b"), after: edge("e", "a", "b", { label: "now" }) }]),
      [],
      "already that way",
    );
    const removed = applyOps(state, [{ op: "edge-remove", viewId: VIEW, edge: edge("e", "a", "b", { label: "recorded" }) }]);
    assert.deepEqual(removed, [{ op: "edge-remove", viewId: VIEW, edge: edge("e", "a", "b", { label: "now" }) }]);
  });

  test("a diagram is not created twice", () => {
    const state = project([], [{ id: VIEW }]);
    assert.deepEqual(applyOps(state, [{ op: "view-create", view: view(VIEW, "Again") }]), []);
    assert.equal(state.views.get(VIEW)!.view.name, `Diagram ${VIEW}`);
    assert.equal(applyOps(state, [{ op: "view-create", view: view(7) }]).length, 1);
    assert.equal(state.views.get(7)!.placements.size, 0);
  });

  test("deleting a diagram takes its contents along and keeps what other diagrams show", () => {
    const state = project(
      [node("only"), node("shared")],
      [
        { id: VIEW, placements: [["only", at(0)], ["shared", at(100)]], edges: [edge("e", "only", "shared")] },
        { id: OTHER_VIEW, placements: [["shared", at(0)]] },
      ],
    );
    const applied = applyOps(state, [{ op: "view-delete", view: view(VIEW, "Recorded name") }]);
    assert.deepEqual(applied.map((op) => op.op), ["edge-remove", "placement-remove", "placement-remove", "view-delete", "node-delete"]);
    assert.equal(state.views.has(VIEW), false);
    assert.deepEqual(Array.from(state.nodes.keys()), ["shared"]);
    assertValid(state);
    assert.deepEqual(applyOps(state, [{ op: "view-delete", view: view(VIEW) }]), [], "already gone");

    // What was reported brings everything back.
    applyOps(state, invertOps(applied));
    assert.equal(state.views.get(VIEW)!.edges.has("e"), true);
    assert.equal(state.nodes.has("only"), true);
    assertValid(state);
  });

  test("elements of a pattern count as placed", () => {
    const state = project([node("p")], [{ id: VIEW }, { id: OTHER_VIEW, viewType: "pattern", placements: [["p", at(0)]] }]);
    assert.deepEqual(applyOps(state, [{ op: "node-delete", node: node("p") }]), []);
  });

  test("nothing to apply is nothing applied", () => {
    const state = project([node("a")], [{ id: VIEW, placements: [["a", at(0)]] }]);
    const before = plain(state);
    assert.deepEqual(applyOps(state, []), []);
    assert.deepEqual(plain(state), before);
  });

  test("whatever is applied can be undone exactly, also when half of it did not fit", () => {
    // A fixed pseudo-random sequence: the same operations on every run.
    let seed = 20261206;
    const random = (limit: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % limit;
    };
    const ids = ["a", "b", "c", "d", "e"];
    const pick = () => ids[random(ids.length)];
    const viewIds = [VIEW, OTHER_VIEW, 3];
    const pickView = () => viewIds[random(viewIds.length)];

    const state = project([node("a"), node("b")], [{ id: VIEW, placements: [["a", at(0)], ["b", at(100)]], edges: [edge("ab", "a", "b")] }, { id: OTHER_VIEW }]);
    const history: Array<{ before: unknown; applied: TimelineOp[] }> = [];

    for (let round = 0; round < 400; round += 1) {
      const id = pick();
      const viewId = pickView();
      const candidates: TimelineOp[] = [
        { op: "node-create", node: node(id, `${id}${round}`) },
        { op: "node-delete", node: node(id) },
        { op: "node-update", id, before: { type: "part", data: {} }, after: { type: "part", data: { label: `${id}-${round}` } } },
        { op: "placement-add", viewId, nodeId: id, placement: at(round) },
        { op: "placement-remove", viewId, nodeId: id, placement: at(0) },
        { op: "placement-move", viewId, nodeId: id, before: at(0), after: at(round, round) },
        { op: "edge-add", viewId, edge: edge(`e${random(6)}`, id, pick()) },
        { op: "edge-remove", viewId, edge: edge(`e${random(6)}`, id, pick()) },
        { op: "edge-update", viewId, before: edge(`e${random(6)}`, id, id), after: edge(`e${random(6)}`, pick(), pick(), { round }) },
        { op: "view-create", view: view(viewId) },
        { op: "view-delete", view: view(viewId) },
      ];
      // A new element is placed at once, as the editor does it (in a diagram that may not exist).
      const chosen = candidates[random(candidates.length)];
      const ops = chosen.op === "node-create" ? [chosen, { op: "placement-add", viewId, nodeId: id, placement: at(round) } as TimelineOp] : [chosen];
      const before = plain(state);
      const applied = applyOps(state, ops);
      assertValid(state);
      if (applied.length > 0) history.push({ before, applied });
      else assert.deepEqual(plain(state), before, "an operation that reports nothing changes nothing");
    }
    assert.ok(history.length > 50, `enough operations took effect (${history.length})`);

    for (const entry of history.reverse()) {
      const undone = applyOps(state, invertOps(entry.applied));
      assert.equal(undone.length, entry.applied.length, "every applied operation is undone by one");
      assertValid(state);
      assert.deepEqual(plain(state), entry.before);
    }
  });
});

describe("ids an operation list brings in", () => {
  test("elements created or placed and relationships added, each once", () => {
    const ids = introducedIds([
      { op: "node-create", node: node("a") },
      { op: "placement-add", viewId: VIEW, nodeId: "a", placement: at(0) },
      { op: "placement-add", viewId: VIEW, nodeId: "type", placement: at(0) },
      { op: "edge-add", viewId: VIEW, edge: edge("e", "a", "type") },
      { op: "edge-add", viewId: OTHER_VIEW, edge: edge("e", "a", "type") },
      { op: "node-delete", node: node("gone") },
      { op: "edge-remove", viewId: VIEW, edge: edge("old", "a", "type") },
    ]);
    assert.deepEqual(ids, { nodeIds: ["a", "type"], edgeIds: ["e"] });
    assert.deepEqual(introducedIds([]), { nodeIds: [], edgeIds: [] });
  });
});

// ---------------------------------------------------------------------------
// Merging
// ---------------------------------------------------------------------------

describe("merging a step into the one before", () => {
  const rename = (id: string, from: string, to: string): TimelineOp => ({
    op: "node-update",
    id,
    before: { type: "part", data: { label: from } },
    after: { type: "part", data: { label: to } },
  });

  test("two changes of one element span from the first state to the last", () => {
    assert.deepEqual(mergeOps("element-changed", [rename("a", "M", "Mo")], [rename("a", "Mo", "Motor")]), [rename("a", "M", "Motor")]);
  });

  test("a change that takes the earlier one back leaves nothing", () => {
    assert.deepEqual(mergeOps("element-changed", [rename("a", "Motor", "Engine")], [rename("a", "Engine", "Motor")]), []);
  });

  test("changes of different elements, or steps of another shape, do not merge", () => {
    assert.equal(mergeOps("element-changed", [rename("a", "A", "B")], [rename("b", "A", "B")]), null);
    assert.equal(mergeOps("element-changed", [rename("a", "A", "B"), rename("a", "B", "C")], [rename("a", "C", "D")]), null);
    assert.equal(mergeOps("element-changed", [], [rename("a", "C", "D")]), null);
    assert.equal(mergeOps("element-added", [{ op: "node-create", node: node("a") }], [{ op: "node-create", node: node("b") }]), null);
    assert.equal(mergeOps("restore", [], []), null);
  });

  test("two changes of one relationship merge, of different ones or diagrams not", () => {
    const change = (viewId: number, id: string, from: string, to: string): TimelineOp => ({
      op: "edge-update",
      viewId,
      before: edge(id, "a", "b", { label: from }),
      after: edge(id, "a", "b", { label: to }),
    });
    assert.deepEqual(mergeOps("relationship-changed", [change(VIEW, "e", "x", "xy")], [change(VIEW, "e", "xy", "xyz")]), [change(VIEW, "e", "x", "xyz")]);
    assert.deepEqual(mergeOps("relationship-changed", [change(VIEW, "e", "x", "y")], [change(VIEW, "e", "y", "x")]), []);
    assert.equal(mergeOps("relationship-changed", [change(VIEW, "e", "x", "y")], [change(VIEW, "f", "y", "z")]), null);
    assert.equal(mergeOps("relationship-changed", [change(VIEW, "e", "x", "y")], [change(OTHER_VIEW, "e", "y", "z")]), null);
  });

  test("moves merge per element; one moved back drops out", () => {
    const move = (nodeId: string, from: number, to: number): TimelineOp => ({ op: "placement-move", viewId: VIEW, nodeId, before: at(from), after: at(to) });
    assert.deepEqual(
      mergeOps("layout", [move("a", 0, 10), move("b", 0, 5)], [move("a", 10, 20), move("c", 0, 1), move("b", 5, 0)]),
      [move("a", 0, 20), move("c", 0, 1)],
    );
    assert.deepEqual(mergeOps("layout", [move("a", 0, 10)], [move("a", 10, 0)]), []);
    assert.equal(mergeOps("layout", [move("a", 0, 10)], [rename("a", "A", "B")]), null);
    // Redrawn lines merge the same way.
    const [one, two, three] = ["right", "bottom", "top"].map((side): TimelineEdge => ({ ...edge("e", "a", "b"), sourceHandle: side }));
    const redraw = (before: TimelineEdge, after: TimelineEdge): TimelineOp => ({ op: "edge-update", viewId: VIEW, before, after });
    assert.deepEqual(
      mergeOps("layout", [move("a", 0, 10), redraw(one, two)], [move("a", 10, 20), redraw(two, three)]),
      [move("a", 0, 20), redraw(one, three)],
    );
    assert.deepEqual(mergeOps("layout", [move("a", 0, 10), redraw(one, two)], [move("a", 10, 0)]), [redraw(one, two)]);
  });
});

// ---------------------------------------------------------------------------
// Titles
// ---------------------------------------------------------------------------

describe("step titles", () => {
  const motor = node("m", "Motor");
  const frame = node("f", "Frame");
  const blank = node("x", "  ");
  const lookup = labels(motor, frame);

  test("one element or relationship is named", () => {
    const place: TimelineOp = { op: "placement-add", viewId: VIEW, nodeId: "m", placement: at(0) };
    const unplace: TimelineOp = { op: "placement-remove", viewId: VIEW, nodeId: "m", placement: at(0) };
    assert.equal(describeStep("element-added", [{ op: "node-create", node: motor }, place], 1, lookup), 'Added "Motor"');
    assert.equal(describeStep("element-placed", [place], 1, lookup), 'Placed "Motor" in the diagram');
    assert.equal(describeStep("element-unplaced", [unplace], 1, lookup), 'Took "Motor" off the diagram');
    assert.equal(describeStep("element-removed", [unplace, { op: "node-delete", node: motor }], 1, lookup), 'Removed "Motor"');
    assert.equal(describeStep("layout", [{ op: "placement-move", viewId: VIEW, nodeId: "m", before: at(0), after: at(1) }], 1, lookup), 'Moved "Motor"');
    const link = edge("e", "f", "m");
    assert.equal(describeStep("relationship-added", [{ op: "edge-add", viewId: VIEW, edge: link }], 1, lookup), 'Connected "Frame" → "Motor"');
    assert.equal(
      describeStep("relationship-changed", [{ op: "edge-update", viewId: VIEW, before: link, after: link }], 1, lookup),
      'Changed the relationship "Frame" → "Motor"',
    );
    assert.equal(
      describeStep("relationship-removed", [{ op: "edge-remove", viewId: VIEW, edge: link }], 1, lookup),
      'Removed the relationship "Frame" → "Motor"',
    );
  });

  test("an element without a name, or one that cannot be looked up, is called unnamed", () => {
    const place: TimelineOp = { op: "placement-add", viewId: VIEW, nodeId: "x", placement: at(0) };
    assert.equal(describeStep("element-added", [{ op: "node-create", node: blank }, place], 1, lookup), "Added an unnamed element");
    assert.equal(describeStep("element-placed", [place], 1, () => undefined), "Placed an unnamed element in the diagram");
    assert.equal(
      describeStep("relationship-added", [{ op: "edge-add", viewId: VIEW, edge: edge("e", "x", "m") }], 1, lookup),
      'Connected an unnamed element → "Motor"',
    );
  });

  test("several are counted", () => {
    assert.equal(describeStep("element-added", [], 7, lookup), "Added 7 elements");
    assert.equal(describeStep("element-placed", [], 7, lookup), "Placed 7 elements in the diagram");
    assert.equal(describeStep("element-changed", [], 7, lookup), "Changed 7 elements");
    assert.equal(describeStep("element-unplaced", [], 7, lookup), "Took 7 elements off the diagram");
    assert.equal(describeStep("element-removed", [], 7, lookup), "Removed 7 elements");
    assert.equal(describeStep("relationship-added", [], 7, lookup), "Added 7 relationships");
    assert.equal(describeStep("relationship-changed", [], 7, lookup), "Changed 7 relationships");
    assert.equal(describeStep("relationship-removed", [], 7, lookup), "Removed 7 relationships");
    assert.equal(describeStep("layout", [], 7, lookup), "Arranged 7 elements");
    const link = edge("e", "f", "m");
    assert.equal(describeStep("layout", [{ op: "edge-update", viewId: VIEW, before: link, after: link }], 1, lookup), "Redrew relationships");
  });

  test("a changed element says what changed when it is one thing", () => {
    const change = (before: Record<string, unknown>, after: Record<string, unknown>, type = "part") =>
      describeStep(
        "element-changed",
        [{ op: "node-update", id: "m", before: { type: "part", data: before }, after: { type, data: after } }],
        1,
        lookup,
      );
    assert.equal(change({ label: "Engine" }, { label: "Motor" }), 'Renamed "Engine" to "Motor"');
    assert.equal(change({ label: "" }, { label: "Motor" }), 'Renamed an unnamed element to "Motor"');
    assert.equal(change({ label: "Motor", typeId: "t1" }, { label: "Motor", typeId: "t2" }), 'Changed the type of "Motor"');
    assert.equal(change({ label: "Motor" }, { label: "Motor" }, "partdef"), 'Changed the type of "Motor"');
    assert.equal(change({ label: "Motor", attributes: [] }, { label: "Motor", attributes: [{ id: "a" }] }), 'Changed the attributes of "Motor"');
    assert.equal(change({ label: "Motor" }, { label: "Motor", description: "Drives" }), 'Changed the description of "Motor"');
    assert.equal(change({ label: "Engine", description: "x" }, { label: "Motor", description: "y" }), 'Changed "Motor"');
    assert.equal(change({ label: "Motor", color: "red" }, { label: "Motor", color: "blue" }), 'Changed "Motor"');
  });

  test("diagrams and restores", () => {
    assert.equal(describeStep("diagram-created", [{ op: "view-create", view: view(1, "Context") }], 1, lookup), 'Created the diagram "Context"');
    assert.equal(describeStep("diagram-deleted", [{ op: "view-delete", view: view(1, "Context") }], 1, lookup), 'Deleted the diagram "Context"');
    assert.equal(describeStep("diagram-created", [{ op: "view-create", view: view(1, " ") }], 1, lookup), "Created the diagram without a name");
    assert.equal(describeStep("restore", [], 1, lookup), "Restored an earlier state (1 step undone)");
    assert.equal(describeStep("restore", [], 4, lookup), "Restored an earlier state (4 steps undone)");
  });
});
