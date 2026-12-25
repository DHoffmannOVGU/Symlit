import assert from "node:assert/strict";
import test from "node:test";
import type { ModelRule } from "./contracts";
import { graphFromFlows } from "./related-formula";
import { fallWithout, piecesOf, sayMoved, tryEach, type WithoutModel } from "./without";

/* A cart that carries two crates, one with a label on it; a driver nobody calculates with. */
const element = (id: string, attributes: object[] = []) => ({ id, type: "part", data: { label: id, type: id, attributes } });
const mass = (id: string, value: number) => ({ id: `${id}-mass`, name: "mass", type: "number", value: String(value), unit: "kg" });
const link = (source: string, target: string, label: string) => ({ id: `${source}-${target}`, source, target, edgeType: "association", data: { label } });
const nodes = [
  element("cart", [
    { id: "load", name: "load", type: "related", formula: 'sum([mass] of "carries")', unit: "kg" },
    { id: "each", name: "load per crate", type: "related", formula: 'avg([mass] of "carries")', unit: "kg" },
  ]),
  element("heavy", [mass("heavy", 60)]),
  element("light", [mass("light", 20)]),
  element("label"),
  element("driver"),
];
const edges = [link("cart", "heavy", "carries"), link("cart", "light", "carries"), link("light", "label", "shows"), link("driver", "cart", "pulls")];
const rule = { id: "worth", name: "Not worth the trip", enabled: true, targetType: "all", expression: "[load] < 50", outcome: { kind: "issue", severity: "error" } } as unknown as ModelRule;
const model: WithoutModel = { graph: graphFromFlows([{ id: 1, nodes, edges }]), diagrams: [{ id: 1, nodes, edges, rules: [rule] }] };

test("taking an element away: the issue it causes, the numbers that move", () => {
  const fall = fallWithout(model, new Set(["heavy"]));
  assert.equal(fall.reaction, "objects");
  assert.deepEqual(fall.came.map((turn) => turn.text), ["Not worth the trip (cart)"]);
  assert.deepEqual(fall.moved.map((number) => [number.attribute, sayMoved(number)]), [["load", "80 → 20 kg"], ["load per crate", "40 → 20 kg"]]);
  assert.deepEqual(fall.cutOff, []);
});

test("what hung on it alone is cut off, and a number can be lost with the last part", () => {
  assert.deepEqual(fallWithout(model, new Set(["light"])).cutOff, ["label"]);
  const both = fallWithout(model, new Set(["heavy", "light"]));
  assert.deepEqual(both.lost.map((number) => number.attribute), ["load per crate"]);
});

test("an issue on the element that was taken is not counted as solved", () => {
  const empty: WithoutModel = { ...model, diagrams: [{ ...model.diagrams[0], rules: [{ ...rule, expression: "[load] > 50" } as ModelRule] }] };
  assert.deepEqual(fallWithout(empty, new Set(["cart"])).went, []);
  assert.deepEqual(fallWithout(empty, new Set(["heavy"])).went.map((turn) => turn.elementId), ["cart"]);
});

test("every element is tried, what the model reacts to most first", () => {
  const { tried, notReached } = tryEach(model, new Set());
  assert.equal(notReached, 0);
  assert.deepEqual(tried.map((entry) => [entry.elementId, entry.reaction]), [
    ["heavy", "objects"],
    ["light", "feels"],
    ["cart", "splits"],
    ["label", "silent"],
    ["driver", "silent"],
  ]);
  // From a model that lacks the light crate already, the heavy one is the last.
  assert.equal(tryEach(model, new Set(["light"])).tried.find((entry) => entry.elementId === "heavy")?.lost, 1);
});

test("pieces of a graph, the largest first", () => {
  assert.deepEqual(piecesOf({ elements: model.graph.elements, relationships: model.graph.relationships.filter((entry) => entry.name !== "carries") }).map((piece) => piece.length), [2, 2, 1]);
});
