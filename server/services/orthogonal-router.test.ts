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
