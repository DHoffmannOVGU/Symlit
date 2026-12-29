import assert from "node:assert/strict";
import test from "node:test";
import { covers, findFreeSpot, freeSpot, movedToFreeSpot, occupiedBy, type Rect } from "./free-spot";

const size = { width: 200, height: 100 };

test("an empty spot is used as is", () => {
  assert.deepEqual(findFreeSpot({ x: 500, y: 300 }, size, []), { x: 400, y: 250 });
});

test("a new element does not cover one already in the middle", () => {
  const existing = { x: 400, y: 250, width: 200, height: 100 };
  const spot = findFreeSpot({ x: 500, y: 300 }, size, [existing]);
  const overlapsExisting =
    spot.x < existing.x + existing.width && spot.x + size.width > existing.x &&
    spot.y < existing.y + existing.height && spot.y + size.height > existing.y;
  assert.equal(overlapsExisting, false);
  // ...and stays close: the next cell, not far away.
  assert.ok(Math.hypot(spot.x - 400, spot.y - 250) <= 250);
});

/** The clear space between two elements: negative when they overlap. */
const spaceBetween = (a: Rect, b: Rect) =>
  Math.max(a.x - (b.x + b.width), b.x - (a.x + a.width), a.y - (b.y + b.height), b.y - (a.y + a.height));

test("repeated placements each find their own spot, a gap away from every other", () => {
  const occupied: Rect[] = [];
  for (let i = 0; i < 30; i += 1) {
    const spot = { ...findFreeSpot({ x: 500, y: 300 }, size, occupied), ...size };
    for (const other of occupied) {
      assert.ok(spaceBetween(spot, other) >= 24, `element ${i + 1} is ${spaceBetween(spot, other)} px from another`);
    }
    occupied.push(spot);
  }
  // They fill the rings around the wanted spot instead of drifting off.
  const farthest = Math.max(...occupied.map((spot) => Math.hypot(spot.x - 400, spot.y - 250)));
  assert.ok(farthest <= Math.hypot(3 * 224, 3 * 124), `the farthest of 30 is ${farthest} px away`);
});

test("a spot that would leave less than the gap to another element is not taken", () => {
  const inTheMiddle = { x: 400, y: 250, ...size };
  // The nearest free cell is the one above the middle, at 400/126.
  assert.deepEqual(findFreeSpot({ x: 500, y: 300 }, size, [inTheMiddle]), { x: 400, y: 126 });
  // An element that ends 10 px above that cell, or 10 px to its left, rules it out.
  const closeAbove = { x: 400, y: 66, width: 200, height: 50 };
  const closeLeft = { x: 310, y: 126, width: 80, height: 100 };
  for (const close of [closeAbove, closeLeft]) {
    const spot = { ...findFreeSpot({ x: 500, y: 300 }, size, [inTheMiddle, close]), ...size };
    assert.ok(spaceBetween(spot, close) >= 24, `${spaceBetween(spot, close)} px from the close element`);
    assert.ok(spaceBetween(spot, inTheMiddle) >= 24);
  }
  // Exactly the gap away is far enough.
  const gapAbove = { x: 400, y: 52, width: 200, height: 50 };
  assert.deepEqual(findFreeSpot({ x: 500, y: 300 }, size, [inTheMiddle, gapAbove]), { x: 400, y: 126 });
});

test("elements inserted together move together, off what is there (#516)", () => {
  const node = (id: string, x: number, y: number, parentId?: string) => ({ id, position: { x, y }, width: 200, height: 100, data: {}, ...(parentId ? { parentId } : {}) });
  const copy = [node("tank", 0, 0), node("pump", 300, 0), node("sensor", 10, 10, "tank")];
  assert.equal(movedToFreeSpot(copy, []), copy);

  const placed = [...copy];
  for (let insert = 0; insert < 4; insert += 1) {
    const next = movedToFreeSpot(copy, occupiedBy(placed));
    // As they stand to each other, with the sensor where it was inside its tank.
    assert.deepEqual([next[1].position.x - next[0].position.x, next[1].position.y - next[0].position.y], [300, 0]);
    assert.deepEqual(next[2].position, { x: 10, y: 10 });
    for (const a of occupiedBy(next)) for (const b of occupiedBy(placed)) assert.equal(covers(a, b), false);
    placed.push(...next);
  }
});

test("a spot is looked for in sight, and null says there is none", () => {
  const view = { x: 0, y: 0, width: 700, height: 260 };
  const occupied = [{ x: 250, y: 80, ...size }];
  const spot = freeSpot({ x: 350, y: 130 }, size, occupied, 24, view)!;
  assert.ok(spot.y >= 0 && spot.y + size.height <= view.height && spot.x >= 0 && spot.x + size.width <= view.width, JSON.stringify(spot));
  assert.equal(freeSpot({ x: 350, y: 130 }, size, occupied, 80, view), null, "no place with that much room around it");
});
