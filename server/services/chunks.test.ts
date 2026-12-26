import assert from "node:assert/strict";
import test from "node:test";
import { chunks } from "./chunks";

test("rows are split by number and by size, in order and without losing any", () => {
  assert.deepEqual(chunks([]), []);
  const many = Array.from({ length: 2001 }, (_, index) => index);
  assert.deepEqual(chunks(many).map((chunk) => chunk.length), [1000, 1000, 1]);
  assert.deepEqual(chunks(many).flat(), many);
  const megabyte = "x".repeat(1024 * 1024);
  const large = [1, 2, 3, 4, 5].map((id) => ({ id, megabyte }));
  assert.deepEqual(chunks(large).map((chunk) => chunk.map(({ id }) => id)), [[1, 2, 3], [4, 5]]);
  assert.equal(chunks(["x".repeat(5 * 1024 * 1024), "y"]).length, 2, "a row larger than a chunk goes alone");
});
