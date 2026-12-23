import assert from "node:assert/strict";
import test from "node:test";
import type { DiagramEdge } from "../types";
import { pastedRelationships, pasteShift, relationshipsBetween } from "./copied-relationships";

const edge = (id: string, source: string, target: string, data: Record<string, unknown> = {}) =>
  ({ id, source, target, type: "association", data: { edgeType: "association", ...data } }) as unknown as DiagramEdge;

test("the relationships between copied elements are pasted as relationships of their own (#466)", () => {
  const route = { points: [{ x: 0, y: 0 }, { x: 10, y: 0 }], label: { x: 5, y: 0 } };
  const edges = [
    edge("e1", "lens", "glass", { label: "made of", relationId: "r1", copyOf: "e0", route, attributes: [{ id: "t", name: "thickness", value: "4" }] }),
    edge("self", "lens", "lens"),
    edge("out", "lens", "camera"),
    edge("other", "camera", "bag"),
  ];
  const { between, leadingOut } = relationshipsBetween(edges, new Set(["lens", "glass"]));
  assert.deepEqual(between.map((entry) => entry.id), ["e1", "self"]);
  assert.equal(leadingOut, 1);

  const idMap = new Map([["lens", "lens2"], ["glass", "glass2"]]);
  const [first, second] = pastedRelationships(between, [{ id: "lens" }, { id: "glass" }], idMap);
  assert.deepEqual([first.source, first.target, second.source, second.target], ["lens2", "glass2", "lens2", "lens2"]);
  assert.notEqual(first.id, "e1");
  const data = first.data as Record<string, any>;
  assert.equal(data.relationId, "r1");
  assert.equal("copyOf" in data, false);
  assert.deepEqual(data.route, { points: [{ x: 40, y: 40 }, { x: 50, y: 40 }], label: { x: 45, y: 40 } });
  // Its values are its own.
  data.attributes[0].value = "9";
  assert.equal((edges[0].data as Record<string, any>).attributes[0].value, "4");
  assert.equal((between[0].data as Record<string, any>).attributes[0].value, "4");
  // A second paste is other relationships again.
  assert.notEqual(pastedRelationships(between, [], idMap)[0].id, first.id);
});

test("a route is left out when its ends move apart (#466)", () => {
  const route = { points: [{ x: 0, y: 0 }, { x: 10, y: 0 }] };
  const idMap = new Map([["plant", "p2"], ["tank", "t2"], ["pump", "u2"]]);
  const nodes = [{ id: "plant" }, { id: "tank", parentId: "plant" }, { id: "pump", parentId: "plant" }];
  const [apart, together] = pastedRelationships([edge("a", "plant", "tank", { route }), edge("b", "tank", "pump", { route })], nodes, idMap);
  assert.equal(apart.data?.route, undefined);
  assert.deepEqual(together.data?.route?.points[0], { x: 80, y: 80 });
});

test("each paste of the same copy goes one offset further, and its routes with it (#506)", () => {
  const at = (id: string, x: number, y: number, parentId?: string) => ({ id, position: { x, y }, parentId });
  const copied = [at("a", 0, 0), at("b", 300, 0)];
  assert.equal(pasteShift(copied, copied), 40);
  // One of the two was moved away: the other's place is still taken.
  assert.equal(pasteShift(copied, [...copied, at("a2", 900, 900), at("b2", 340, 40)]), 80);
  assert.equal(pasteShift(copied, [...copied, at("a2", 40, 40), at("b2", 340, 40), at("a3", 80, 80)]), 120);
  // A place inside a container is another place than the same one on the canvas.
  assert.equal(pasteShift([at("t", 0, 0, "plant")], [at("x", 40, 40)]), 40);
  assert.equal(pasteShift([at("t", 0, 0, "plant")], [at("x", 40, 40, "plant")]), 80);

  const route = { points: [{ x: 0, y: 0 }, { x: 10, y: 0 }] };
  const [edgeCopy] = pastedRelationships([edge("e", "a", "b", { route })], copied, new Map([["a", "a4"], ["b", "b4"]]), 120);
  assert.deepEqual(edgeCopy.data?.route?.points, [{ x: 120, y: 120 }, { x: 130, y: 120 }]);
});
