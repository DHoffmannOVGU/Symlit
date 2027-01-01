import assert from "node:assert/strict";
import test from "node:test";
import { foldingOf } from "@shared/interfaces";
import type { DiagramEdge, DiagramNode } from "../types";
import { connectionWays } from "./interface-ends";
import { unfoldedPositions, withFacingEnds } from "./interface-layout";

const interfaceTypes = new Set(["cable", "socket", "port"]);
const node = (id: string, typeId: string, x = 0, y = 0) =>
  ({ id, type: "part", position: { x, y }, measured: { width: 180, height: 120 }, data: { label: id, typeId } }) as unknown as DiagramNode;
const edge = (id: string, source: string, target: string, edgeType: string, data = {}) =>
  ({ id, source, target, type: edgeType, sourceHandle: "right", targetHandle: "left", data: { edgeType, label: "", ...data } }) as unknown as DiagramEdge;

const nodes = [node("C", "charger"), node("Cc", "cable"), node("Cd", "cable"), node("Cp", "port"), node("B", "bus", 800, 0), node("Bs", "socket", 800, 0), node("Bt", "socket", 800, 0)];
const has = [edge("1", "C", "Cc", "composition"), edge("2", "C", "Cd", "composition"), edge("3", "C", "Cp", "composition"), edge("4", "B", "Bs", "composition"), edge("5", "B", "Bt", "composition")];

test("unfolded interfaces stand beside their part and cover nothing", () => {
  const edges = [...has, edge("x", "Cc", "Bs", "association")];
  const folding = foldingOf(nodes, edges, interfaceTypes, () => false);
  const positions = unfoldedPositions(nodes[0], ["Cc", "Cd", "Cp"], nodes, edges, folding);
  // The cable goes towards the bus it is connected to.
  assert.ok(positions.get("Cc")!.x >= 180);
  const rects = [nodes[0].position, nodes[4].position, ...Array.from(positions.values())];
  rects.forEach((a, index) =>
    rects.slice(index + 1).forEach((b) => assert.ok(Math.abs(a.x - b.x) >= 180 || Math.abs(a.y - b.y) >= 120, `${JSON.stringify(a)} covers ${JSON.stringify(b)}`)),
  );
});

test("two parts connected in two places have two lines beside each other, without their old routes", () => {
  const edges = [...has, edge("x", "Cc", "Bs", "association", { route: { points: [] } }), edge("y", "Cd", "Bt", "association")];
  const drawn = withFacingEnds(edges, nodes, foldingOf(nodes, edges, interfaceTypes, () => false), (each) => each.id === "x");
  const [x, y] = [drawn[5], drawn[6]];
  assert.equal(x.data?.route, undefined);
  assert.deepEqual([x.data?.sourceAnchor?.side, y.data?.sourceAnchor?.side], ["right", "right"]);
  assert.notEqual(x.data?.sourceAnchor?.offset, y.data?.sourceAnchor?.offset);
  assert.equal(drawn[0], edges[0]);
});

test("a line between two folded parts can go to each pair of interfaces that fits", () => {
  const folding = foldingOf(nodes, has, interfaceTypes, () => false);
  const relation = { id: "c", sourceTypeId: "cable", targetTypeId: "socket", label: "charges", edgeType: "association" };
  const options = {
    nodes,
    folding,
    types: { relations: [relation] as never, parentMap: new Map(), fitMap: new Map(), interfaceTypes },
    typeOf: (each: DiagramNode | undefined) => each?.data.typeId,
    model: null,
  };
  const between = (a: number, b: number) => connectionWays(nodes[a], nodes[b], options).ways.map((way) => [way.source, way.target, way.turned]);
  assert.deepEqual(between(0, 4), [["Cc", "Bs", false], ["Cc", "Bt", false], ["Cd", "Bs", false], ["Cd", "Bt", false]]);
  // Drawn the other way round, it is turned to the metamodel's direction.
  assert.deepEqual(between(4, 0)[0], ["Cc", "Bs", true]);
});
