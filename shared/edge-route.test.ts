import assert from "node:assert/strict";
import test from "node:test";
import { applyEdgeLayout, fitRoute, routeLabelPoint, routePath, simplifyRoute, ROUTE_TOLERANCE } from "./edge-route";

const isRightAngled = (points: Array<{ x: number; y: number }>) =>
  points.every((point, index) => index === 0 || point.x === points[index - 1].x || point.y === points[index - 1].y);

test("a route whose ends are where it expects them is followed as it is", () => {
  const points = [
    { x: 100, y: 50 },
    { x: 100, y: 120 },
    { x: 300, y: 120 },
    { x: 300, y: 200 },
  ];
  assert.deepEqual(fitRoute({ points }, points[0], "bottom", points[3], "top"), points);
});

test("ends that moved a little take the neighbouring corners along, so every segment stays right-angled", () => {
  const points = [
    { x: 100, y: 50 },
    { x: 100, y: 120 },
    { x: 300, y: 120 },
    { x: 300, y: 200 },
  ];
  const fitted = fitRoute({ points }, { x: 110, y: 62 }, "bottom", { x: 292, y: 200 }, "top")!;
  assert.deepEqual(fitted[0], { x: 110, y: 62 });
  assert.deepEqual(fitted[fitted.length - 1], { x: 292, y: 200 });
  assert.ok(isRightAngled(fitted), JSON.stringify(fitted));
});

test("a straight line whose ends no longer line up gets a step", () => {
  const fitted = fitRoute(
    { points: [{ x: 0, y: 0 }, { x: 0, y: 100 }] },
    { x: 0, y: 0 },
    "bottom",
    { x: 12, y: 100 },
    "top",
  )!;
  assert.equal(fitted.length, 4);
  assert.ok(isRightAngled(fitted));
});

test("a route is outdated once an end is far from where it expects it", () => {
  const points = [
    { x: 0, y: 0 },
    { x: 0, y: 100 },
  ];
  assert.equal(fitRoute({ points }, { x: ROUTE_TOLERANCE + 5, y: 0 }, "bottom", points[1], "top"), null);
  assert.equal(fitRoute(undefined, points[0], "bottom", points[1], "top"), null);
});

test("a one-corner route follows ends on a horizontal and a vertical side", () => {
  const fitted = fitRoute(
    { points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 80 }] },
    { x: 0, y: 6 },
    "right",
    { x: 104, y: 80 },
    "top",
  )!;
  assert.deepEqual(fitted, [{ x: 0, y: 6 }, { x: 104, y: 6 }, { x: 104, y: 80 }]);
});

test("simplifying drops repeated points and points on a straight run", () => {
  assert.deepEqual(
    simplifyRoute([
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 0, y: 50 },
      { x: 0, y: 100 },
      { x: 40, y: 100 },
    ]),
    [
      { x: 0, y: 0 },
      { x: 0, y: 100 },
      { x: 40, y: 100 },
    ],
  );
});

test("the path rounds corners and the label goes on the longest segment", () => {
  const points = [
    { x: 0, y: 0 },
    { x: 0, y: 40 },
    { x: 200, y: 40 },
  ];
  const path = routePath(points);
  assert.ok(path.startsWith("M 0,0"));
  assert.ok(path.includes("Q 0,40"));
  assert.ok(path.endsWith("L 200,40"));
  assert.deepEqual(routeLabelPoint(points), { x: 100, y: 40 });
});

test("Magic layout's answer sets a relationship's sides and route and keeps its other data", () => {
  const edge = { id: "e", source: "a", target: "b", sourceHandle: "right", targetHandle: "left", data: { label: "consists of", pathType: "bezier" } };
  const route = { points: [{ x: 0, y: 0 }, { x: 0, y: 90 }] };
  const layout = {
    sourceHandle: "bottom" as const,
    targetHandle: "top" as const,
    sourceAnchor: { side: "bottom" as const, offset: 0.5 },
    targetAnchor: { side: "top" as const, offset: 0.5 },
    route,
  };
  const applied = applyEdgeLayout(edge, layout);
  assert.deepEqual(applied, {
    ...edge,
    sourceHandle: "bottom",
    targetHandle: "top",
    data: { label: "consists of", pathType: "smoothstep", sourceAnchor: layout.sourceAnchor, targetAnchor: layout.targetAnchor, route },
  });
  // Not part of the next layout (it now ends inside another element): the earlier route goes, the rest stays.
  const { route: _route, ...rest } = applied.data as typeof applied.data & { route: unknown };
  assert.deepEqual(applyEdgeLayout(applied, undefined), { ...applied, data: rest });
  assert.equal(applyEdgeLayout(edge, undefined), edge);
});
