import assert from "node:assert/strict";
import { test } from "node:test";
import { drawnLineStyle, getEdgeMarkers } from "./edge-utils";
import { ownLineLook, relationLook, retiredSettings, withDrawnLook } from "./line-look";

test("the grey that every Apply stored is no choice, nor is the thickness stored with it (#519)", () => {
  assert.deepEqual(ownLineLook({ strokeColor: "#94a3b8", strokeWidth: 2 }), {});
  assert.deepEqual(ownLineLook({ strokeColor: "#94A3B8", strokeWidth: 5 }), { strokeWidth: 5 });
  assert.deepEqual(ownLineLook({ strokeColor: "#ef4444", strokeWidth: 2 }), { strokeColor: "#ef4444", strokeWidth: 2 });
  assert.deepEqual(ownLineLook({ strokeWidth: 2 }), { strokeWidth: 2 }, "chosen on purpose, without a colour");
  assert.deepEqual(ownLineLook(undefined), {});
});

test("a line is drawn with its own look, else its metamodel relationship's", () => {
  const plain = { edgeType: "association" };
  assert.equal(withDrawnLook(plain), plain, "nothing to add: the same object");
  const look = { strokeColor: "#22c55e", strokeWidth: 4 };
  assert.deepEqual(withDrawnLook(plain, look), { ...plain, ...look });
  assert.deepEqual(withDrawnLook({ ...plain, strokeColor: "#94a3b8", strokeWidth: 2 }, look), { ...plain, ...look });
  assert.deepEqual(withDrawnLook({ ...plain, strokeColor: "#ef4444" }, look), { ...plain, strokeColor: "#ef4444", strokeWidth: 4 });
  assert.equal(withDrawnLook({ ...plain, strokeColor: "#94a3b8", strokeWidth: 2 }).strokeColor, undefined);
});

test("settings no longer offered are named, with the change that takes them away", () => {
  assert.deepEqual(retiredSettings({ edgeType: "dependency", lineStyle: "dashed", sourceArrow: "none", targetArrow: "arrow", pathType: "smoothstep", animated: false }, true).names, []);
  const odd = { edgeType: "association", lineStyle: "dotted" as const, targetArrow: "none" as const, animated: true, pathType: "default" as const, multiplicity: "1..*", variability: "optional" as const };
  const inModel = retiredSettings(odd, true);
  assert.deepEqual(inModel.names, ["multiplicity 1..*", "optional", "dotted line", "other arrow heads", "animated", "curved"]);
  assert.ok(Object.values(inModel.without).every((value) => value === undefined));
  assert.deepEqual(retiredSettings(odd, false).names, ["dotted line", "other arrow heads", "animated", "curved"], "a metamodel keeps its multiplicity");
});

test("a line follows its metamodel relationship's notation, whatever it holds itself (#680)", () => {
  assert.equal(relationLook({ label: "flows" }), undefined);
  const look = relationLook({ label: "message", notation: { line: "dashed", source: "circle", target: "triangle", hideName: true } });
  // As a model stores its lines: with the kind's own settings filled in.
  const line = { edgeType: "association", label: "message", lineStyle: "solid" as const, sourceArrow: "none" as const, targetArrow: "arrowclosed" as const };
  const drawn = withDrawnLook(line, look);
  assert.equal(drawn.nameHidden, true);
  assert.equal(drawnLineStyle(drawn), "5,5");
  const { markerStart, markerEnd } = getEdgeMarkers(drawn);
  assert.equal(markerStart, "url(#circle-marker)");
  assert.equal(markerEnd, "url(#generalization-triangle-marker)");
  assert.equal(withDrawnLook({ ...line, label: "order" }, look).nameHidden, undefined, "a name of its own stays");

  // An end set to nothing takes the kind's shape away; an end not set keeps it.
  const plain = getEdgeMarkers({ edgeType: "composition", notation: { target: "none" } });
  assert.equal(plain.markerStart, "url(#composition-diamond-marker)");
  assert.equal(plain.markerEnd, undefined);
  assert.equal(getEdgeMarkers({ edgeType: "composition", notation: { source: "none" } }).markerStart, undefined);
});
