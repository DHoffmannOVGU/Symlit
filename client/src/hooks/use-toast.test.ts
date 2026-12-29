import assert from "node:assert/strict";
import test from "node:test";
import { reducer } from "./use-toast";

const add = (state: Parameters<typeof reducer>[0], id: string, more = {}) => reducer(state, { type: "ADD_TOAST", toast: { id, open: true, ...more } });
const ids = (state: Parameters<typeof reducer>[0]) => state.toasts.map(({ id }) => id);

test("an answer that is kept stays beside the next message, and one that is not gives way (#504)", () => {
  const validated = add({ toasts: [] }, "all clear", { keep: true });
  const saved = add(validated, "saved");
  assert.deepEqual(ids(saved), ["saved", "all clear"]);
  assert.deepEqual(ids(add(saved, "copied")), ["copied", "all clear"]);
  assert.deepEqual(ids(add(saved, "all clear again", { keep: true })), ["all clear again"], "a newer answer replaces it");
  assert.deepEqual(ids(add(add({ toasts: [] }, "saved"), "copied")), ["copied"]);
});
