import assert from "node:assert/strict";
import { test } from "node:test";
import { noteCopyAsked, takeCopyAsked } from "./share-copy";

function tab() {
  const kept = new Map<string, string>();
  return () => ({
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  });
}

test("a copy is made on return only where the button was pressed, for that link, once", () => {
  const notes = tab();
  assert.equal(takeCopyAsked("a", notes), false, "an address alone copies nothing");
  noteCopyAsked("a", notes);
  assert.equal(takeCopyAsked("a", notes), true);
  assert.equal(takeCopyAsked("a", notes), false, "once");
  noteCopyAsked("a", notes);
  assert.equal(takeCopyAsked("b", notes), false, "another link");
});

test("a browser that blocks storage copies nothing by itself", () => {
  const blocked = () => {
    throw new Error("blocked");
  };
  noteCopyAsked("a", blocked);
  assert.equal(takeCopyAsked("a", blocked), false);
});
