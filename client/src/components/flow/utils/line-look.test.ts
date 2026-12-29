import assert from "node:assert/strict";
import { test } from "node:test";
import { ownLineLook, retiredSettings, withDrawnLook } from "./line-look";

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
