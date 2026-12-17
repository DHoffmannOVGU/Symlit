import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { highlightLine, wordList } from "./highlight";

describe("colouring a written line", () => {
  const words = wordList([
    { phrase: "has tank", kind: "relationship" },
    { phrase: "has", kind: "relationship" },
    { phrase: "Tank", kind: "type" },
    { phrase: "North works", kind: "element" },
  ]);

  test("the longest word wins and whole words only", () => {
    assert.deepEqual(highlightLine("North works has tank Tankard", words), [
      { text: "North works", kind: "element" },
      { text: " " },
      { text: "has tank", kind: "relationship" },
      { text: " Tankard" },
    ]);
  });

  test("the stretches give the line back", () => {
    const line = "  Tank 3 has a tank, has tank";
    assert.equal(highlightLine(line, words).map((stretch) => stretch.text).join(""), line);
  });
});
