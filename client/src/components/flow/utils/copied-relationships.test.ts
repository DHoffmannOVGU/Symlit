import assert from "node:assert/strict";
import test from "node:test";
import type { DiagramEdge } from "../types";
import { pastedRelationships, relationshipsBetween } from "./copied-relationships";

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
