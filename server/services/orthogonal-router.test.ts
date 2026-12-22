import assert from "node:assert/strict";
import test from "node:test";
import type { RoutePoint } from "@shared/edge-route";
import { OrthogonalRouter, type RouterRect } from "./orthogonal-router";

const rect = (x: number, y: number): RouterRect => ({ x, y, width: 180, height: 120 });

const onBorder = (point: RoutePoint, box: RouterRect) =>
  ((point.x === box.x || point.x === box.x + box.width) && point.y >= box.y && point.y <= box.y + box.height) ||
  ((point.y === box.y || point.y === box.y + box.height) && point.x >= box.x && point.x <= box.x + box.width);

/** A segment runs through a box's inside (touching its border does not count). */
const through = (a: RoutePoint, b: RoutePoint, box: RouterRect) =>
  Math.max(a.x, b.x) > box.x && Math.min(a.x, b.x) < box.x + box.width && Math.max(a.y, b.y) > box.y && Math.min(a.y, b.y) < box.y + box.height;

test("one router routes line after line: each goes round the elements, from border to border", () => {
  // A and C left and right of B, which stands in the way; D below.
  const rects = new Map([
    ["A", rect(0, 0)],
    ["B", rect(300, 0)],
    ["C", rect(600, 0)],
    ["D", rect(300, 300)],
  ]);
  const router = new OrthogonalRouter(rects, [], []);
  // The first search walks round B; the later ones must not be misled by what it left behind.
  const lines: Array<[string, string, string]> = [
    ["fan", "A", "C"],
    ["other", "A", "C"],
    ["fan", "A", "D"],
    ["third", "C", "A"],
  ];
  const routed: RoutePoint[][] = [];
  for (const [group, from, to] of lines) {
    const points = router.route(group, from, to);
    assert.ok(points, `no way from ${from} to ${to} (${group})`);
    assert.ok(onBorder(points[0], rects.get(from)!), `${group} ${from}>${to} does not start on ${from}: ${JSON.stringify(points)}`);
    assert.ok(onBorder(points[points.length - 1], rects.get(to)!), `${group} ${from}>${to} does not end on ${to}: ${JSON.stringify(points)}`);
    for (let i = 1; i < points.length; i += 1) {
      const [a, b] = [points[i - 1], points[i]];
      assert.ok(a.x === b.x || a.y === b.y, `slanted segment: ${JSON.stringify(points)}`);
      for (const [id, box] of rects) assert.ok(!through(a, b, box), `${group} ${from}>${to} runs through ${id}: ${JSON.stringify(points)}`);
    }
    routed.push(points);
  }
  // Two lines of different groups between the same elements do not lie on top of each other.
  assert.notDeepEqual(routed[0], routed[1]);
});

test("lines drawn before the router started are not covered, and crossed only where that is shorter", () => {
  const rects = new Map([
    ["A", rect(0, 0)],
    ["B", rect(600, 0)],
  ]);
  /** Per line: how often it crosses the drawn line, and whether it runs on top of it. */
  const against = (points: RoutePoint[], drawn: { a: RoutePoint; b: RoutePoint }) => {
    const vertical = drawn.a.x === drawn.b.x;
    let crossed = 0;
    let covered = false;
    for (let i = 1; i < points.length; i += 1) {
      const [a, b] = [points[i - 1], points[i]];
      const box = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), right: Math.max(a.x, b.x), bottom: Math.max(a.y, b.y) };
      const [x1, x2] = [Math.min(drawn.a.x, drawn.b.x), Math.max(drawn.a.x, drawn.b.x)];
      const [y1, y2] = [Math.min(drawn.a.y, drawn.b.y), Math.max(drawn.a.y, drawn.b.y)];
      if (box.x > x2 || box.right < x1 || box.y > y2 || box.bottom < y1) continue;
      if ((a.x === b.x) === vertical) covered = true;
      else crossed += 1;
    }
    return { crossed, covered };
  };
  // Along the straight way from A to B: every line of every group finds a way beside it.
  const along = { a: { x: 180, y: 60 }, b: { x: 600, y: 60 } };
  const beside = new OrthogonalRouter(rects, [along], [
    { id: "A", point: along.a },
    { id: "B", point: along.b },
  ]);
  for (const group of ["one", "two", "three"]) {
    assert.equal(against(beside.route(group, "A", "B")!, along).covered, false, `${group} runs on the drawn line`);
  }
  // A long line across the way is crossed once: going round it costs more.
  const across = { a: { x: 390, y: -2000 }, b: { x: 390, y: 2000 } };
  const crossing = new OrthogonalRouter(rects, [across], []);
  for (const group of ["one", "two"]) {
    assert.deepEqual(against(crossing.route(group, "A", "B")!, across), { crossed: 1, covered: false }, group);
  }
});
