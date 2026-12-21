import assert from "node:assert/strict";
import { test } from "node:test";
import type { TimelineEdge, TimelineNode, TimelinePlacement, TimelineView } from "@shared/timeline";
import { applyOps, copyProjectState, emptyProjectState, invertOps, netOps, type ProjectState } from "./timeline-engine";

/*
 * netOps is what a restore records. Whatever two models are
 * compared, its operations must turn the first into the second, and their
 * inverse the second back into the first, with nothing passed over: that is
 * what undoing a restore relies on.
 */

const node = (id: string, label = id): TimelineNode => ({ id, type: "part", data: { label } });
const at = (x: number, parentId: string | null = null): TimelinePlacement => ({ position: { x, y: 0 }, parentId });
const edge = (id: string, source: string, target: string, label?: string): TimelineEdge => ({
  id,
  source,
  target,
  edgeType: "association",
  sourceHandle: "right",
  targetHandle: "left",
  data: label ? { label } : null,
});
const view = (id: number, name = `Diagram ${id}`): TimelineView => ({
  id,
  name,
  description: null,
  viewType: "view",
  modelRules: [],
  createdAt: "2026-01-01T00:00:00.000Z",
});

type Model = {
  nodes: TimelineNode[];
  views: Array<{ view: TimelineView; placements: Array<[string, TimelinePlacement]>; edges?: TimelineEdge[] }>;
};

function stateOf(model: Model): ProjectState {
  const state = emptyProjectState();
  for (const entry of model.nodes) state.nodes.set(entry.id, entry);
  for (const entry of model.views) {
    state.views.set(entry.view.id, {
      view: entry.view,
      placements: new Map(entry.placements),
      edges: new Map((entry.edges ?? []).map((item) => [item.id, item])),
    });
  }
  return state;
}

/** A model in memory as plain values, for deepEqual. */
const plain = (state: ProjectState) => ({
  nodes: Array.from(state.nodes.values()).sort((a, b) => a.id.localeCompare(b.id)),
  views: Array.from(state.views.values())
    .sort((a, b) => a.view.id - b.view.id)
    .map((entry) => ({
      view: entry.view,
      placements: Array.from(entry.placements).sort(([a], [b]) => a.localeCompare(b)),
      edges: Array.from(entry.edges.values()).sort((a, b) => a.id.localeCompare(b.id)),
    })),
});

function assertTurnsInto(from: Model, to: Model) {
  const ops = netOps(stateOf(from), stateOf(to));

  const forward = stateOf(from);
  const applied = applyOps(forward, ops);
  assert.deepEqual(plain(forward), plain(stateOf(to)), "the operations give the second model");
  assert.equal(applied.length, ops.length, "no operation is passed over");

  const back = stateOf(to);
  const undone = applyOps(back, invertOps(ops));
  assert.deepEqual(plain(back), plain(stateOf(from)), "their inverse gives the first model again");
  assert.equal(undone.length, ops.length, "no inverse operation is passed over");
  return ops;
}

const pumpAndValve: Model = {
  nodes: [node("pump", "Pump"), node("valve", "Valve"), node("tank", "Tank")],
  views: [
    {
      view: view(1),
      placements: [
        ["pump", at(0)],
        ["valve", at(100)],
        ["tank", at(200)],
      ],
      edges: [edge("pv", "pump", "valve", "feeds")],
    },
    { view: view(2), placements: [["pump", at(0)]] },
  ],
};

test("the same model needs no operations", () => {
  assert.deepEqual(netOps(stateOf(pumpAndValve), stateOf(pumpAndValve)), []);
});

test("one operation per difference: a rename, a move and a relationship's new label", () => {
  const to: Model = {
    nodes: [node("pump", "Main pump"), node("valve", "Valve"), node("tank", "Tank")],
    views: [
      {
        view: view(1),
        placements: [
          ["pump", at(0)],
          ["valve", at(150)],
          ["tank", at(200)],
        ],
        edges: [edge("pv", "pump", "valve", "supplies")],
      },
      { view: view(2), placements: [["pump", at(0)]] },
    ],
  };
  const ops = assertTurnsInto(pumpAndValve, to);
  assert.deepEqual(ops.map((op) => op.op).sort(), ["edge-update", "node-update", "placement-move"]);
});

test("elements, placements and relationships that came and went", () => {
  const to: Model = {
    nodes: [node("pump", "Pump"), node("tank", "Tank"), node("filter", "Filter")],
    views: [
      {
        view: view(1),
        placements: [
          ["pump", at(0)],
          ["tank", at(200)],
          ["filter", at(300, "tank")],
        ],
        edges: [edge("pf", "pump", "filter")],
      },
      { view: view(2), placements: [["tank", at(0)]] },
    ],
  };
  assertTurnsInto(pumpAndValve, to);
  assertTurnsInto(to, pumpAndValve);
});

test("a relationship that connects other elements now, or moved to another diagram", () => {
  const to: Model = {
    nodes: pumpAndValve.nodes,
    views: [
      {
        view: view(1),
        placements: pumpAndValve.views[0].placements,
        edges: [edge("pv", "pump", "tank", "feeds")],
      },
      { view: view(2), placements: [["pump", at(0)], ["valve", at(100)]], edges: [edge("pt", "pump", "valve")] },
    ],
  };
  assertTurnsInto(pumpAndValve, to);
  const moved: Model = {
    nodes: pumpAndValve.nodes,
    views: [
      { view: view(1), placements: pumpAndValve.views[0].placements },
      { view: view(2), placements: [["pump", at(0)], ["valve", at(100)]], edges: [edge("pv", "pump", "valve", "feeds")] },
    ],
  };
  assertTurnsInto(pumpAndValve, moved);
});

test("diagrams that came, went, or were made again with other settings", () => {
  const withoutSecond: Model = { nodes: pumpAndValve.nodes, views: [pumpAndValve.views[0]] };
  assertTurnsInto(pumpAndValve, withoutSecond);
  assertTurnsInto(withoutSecond, pumpAndValve);

  const renamed: Model = {
    nodes: pumpAndValve.nodes,
    views: [pumpAndValve.views[0], { ...pumpAndValve.views[1], view: view(2, "Details") }],
  };
  assertTurnsInto(pumpAndValve, renamed);

  assertTurnsInto({ nodes: [], views: [] }, pumpAndValve);
  assertTurnsInto(pumpAndValve, { nodes: [], views: [] });
});

test("an operation list that goes back and forth is recorded as what it changed", () => {
  const before = stateOf(pumpAndValve);
  const after = copyProjectState(before);
  const remove = [
    { op: "edge-remove" as const, viewId: 1, edge: edge("pv", "pump", "valve", "feeds") },
    { op: "placement-remove" as const, viewId: 1, nodeId: "valve", placement: at(100) },
    { op: "node-delete" as const, node: node("valve", "Valve") },
  ];
  const churn = [...remove, ...invertOps(remove), ...remove, ...invertOps(remove)];
  assert.equal(applyOps(after, churn).length, churn.length, "every operation took effect");
  assert.deepEqual(netOps(before, after), [], "but nothing differs");
  assert.deepEqual(plain(before), plain(stateOf(pumpAndValve)), "copying left the original as it was");
});
