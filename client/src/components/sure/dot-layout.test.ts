import assert from "node:assert/strict";
import test from "node:test";
import { frameFor, placeDots, ticksFor, xOf } from "./dot-layout";

const cases = Array.from({ length: 100 }, (_, index) => 50 + index * 0.4);
const limit = { at: 85, holds: (value: number) => value > 85 };
const frame = frameFor(cases, 900, 200, [85], limit);

test("every dot stands on the side of the limit it counts for, inside the frame", () => {
  placeDots(frame, cases, limit).forEach((place, index) => {
    assert.equal(place.x > xOf(frame, 85), limit.holds(cases[index]));
    assert.ok(place.y >= frame.radius - 0.01 && place.y <= 200);
  });
});

test("dots that no longer fit on top of each other are pressed together", () => {
  const places = placeDots(frame, cases.map(() => 70), limit);
  assert.equal(new Set(places.map((place) => place.x)).size, 1);
  assert.ok(Math.min(...places.map((place) => place.y)) >= -frame.radius);
});

test("the axis has round values", () => assert.deepEqual(ticksFor(52, 103, 5), [60, 80, 100]));
