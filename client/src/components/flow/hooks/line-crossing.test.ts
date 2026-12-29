import assert from "node:assert/strict";
import test from "node:test";
import { crosses } from "./useEdgeCreation";

const card = { left: 100, right: 300, top: 100, bottom: 200 };

test("a line is seen to run behind a card, and not when it ends at its edge (#587)", () => {
  assert.equal(crosses({ x: 0, y: 150 }, { x: 400, y: 150 }, card), true);
  assert.equal(crosses({ x: 0, y: 150 }, { x: 100, y: 150 }, card), false, "it ends at the near side");
  assert.equal(crosses({ x: 0, y: 150 }, { x: 300, y: 150 }, card), true, "the far side is behind the card");
  assert.equal(crosses({ x: 0, y: 50 }, { x: 400, y: 50 }, card), false, "it passes above");
  assert.equal(crosses({ x: 200, y: 0 }, { x: 200, y: 300 }, card), true);
});
