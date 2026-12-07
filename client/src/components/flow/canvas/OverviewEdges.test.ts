import assert from "node:assert/strict";
import { test } from "node:test";
import type { DiagramEdge, DiagramNode } from "../types";
import { overviewLineGroups } from "./OverviewEdges";

const node = (id: string, x: number, y: number, extra: Partial<DiagramNode> = {}): DiagramNode =>
  ({ id, position: { x, y }, data: {}, measured: { width: 100, height: 50 }, ...extra }) as DiagramNode;
const edge = (id: string, source: string, target: string, data: Record<string, unknown> = {}, extra: Partial<DiagramEdge> = {}): DiagramEdge =>
  ({ id, source, target, sourceHandle: "right", targetHandle: "left", data: { pathType: "straight", ...data }, ...extra }) as DiagramEdge;

test("overview lines run between the sides the relationships attach to, grouped by how they are drawn", () => {
  const nodes = [node("a", 0, 0), node("b", 300, 0), node("c", 300, 200)];
  const groups = overviewLineGroups(nodes, [
    edge("e1", "a", "b"),
    edge("e2", "a", "c", { lineStyle: "dashed" }),
    edge("e3", "b", "c", {}, { sourceHandle: "bottom", targetHandle: "top" }),
  ]);
  assert.equal(groups.length, 2);
  const solid = groups.find((group) => !group.dash)!;
  // a's right side (100, 25) to b's left side (300, 25); b's bottom (350, 50) to c's top (350, 200).
  assert.match(solid.d, /M 100,25\s*L\s*300,25/);
  assert.match(solid.d, /M 350,50\s*L\s*350,200/);
  assert.equal(groups.find((group) => group.dash)!.dash, "5,5");
});

test("overview lines skip what cannot or should not be drawn, and follow nested elements", () => {
  const nodes = [
    node("parent", 1000, 1000),
    node("child", 10, 20, { parentId: "parent" }),
    node("b", 0, 0),
    { ...node("unmeasured", 0, 0), measured: undefined } as DiagramNode,
  ];
  const groups = overviewLineGroups(
    nodes,
    [
      edge("nested", "child", "b"),
      edge("skipped", "child", "b", { strokeColor: "#ff0000" }),
      edge("hidden", "child", "b", { strokeColor: "#00ff00" }, { hidden: true }),
      edge("dangling", "child", "gone", { strokeColor: "#0000ff" }),
      edge("unmeasured", "child", "unmeasured", { strokeColor: "#0000ff" }),
    ],
    new Set(["skipped"]),
  );
  assert.equal(groups.length, 1);
  // The child sits at (1010, 1020) in the diagram: its right side is (1110, 1045).
  assert.match(groups[0].d, /^M 1110,1045/);
});
