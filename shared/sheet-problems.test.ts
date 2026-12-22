import assert from "node:assert/strict";
import { test } from "node:test";
import type { RelatedGraph } from "./related-formula";
import { buildSheetTable, sheetSchema, type Sheet } from "./sheets";

// A sheet that shows nothing says why, when it is the sheet and not the model that is empty (#341).

const element = (id: string, type: string, attributes: Record<string, string> = {}) => ({
  id,
  name: id,
  type,
  attributes: Object.entries(attributes).map(([name, value]) => ({ id: `${id}-${name}`, name, type: "number", value })),
});
const graph: RelatedGraph = {
  elements: [element("Fire", "Hazard", { severity: "4" }), element("Short circuit", "Cause", { likelihood: "2" }), element("Leak", "Cause", { likelihood: "3" })],
  relationships: [
    { id: "a", source: "Short circuit", target: "Fire", name: "can lead to" },
    { id: "b", source: "Leak", target: "Fire", name: "can lead to" },
  ],
};
const log = (cause: Partial<Sheet["levels"][number]>, column = "[likelihood]") =>
  sheetSchema.parse({
    id: "test",
    name: "Hazard log",
    levels: [
      { type: "Hazard", columns: [{ header: "Hazard", value: "name" }] },
      { type: "Cause", relationship: "can lead to", columns: [{ header: "Likelihood", value: column }], ...cause },
    ],
  });
const problems = (sheet: Sheet, known?: Parameters<typeof buildSheetTable>[2], of = graph) => buildSheetTable(sheet, of, known).problems;

test("a level whose relationship runs the other way says so, and how many it would find", () => {
  assert.deepEqual(problems(log({})), [
    'Level 2 (Cause) finds nothing over "can lead to": it goes from Cause to Hazard. Set the level\'s direction to incoming to find 2 elements.',
  ]);
  assert.deepEqual(problems(log({ direction: "incoming" })), []);
});

test("a relationship nothing has is named, with the closest there is", () => {
  assert.match(problems(log({ relationship: "can led to" }))[0], /no relationship has that name \(did you mean "can lead to"\?\)/);
  // One the metamodel defines and the model has not used yet is no mistake.
  assert.deepEqual(problems(log({ relationship: "caused by" }), { relationNames: ["caused by"] }), []);
});

test("a column that names an attribute nothing has is named, once", () => {
  assert.deepEqual(problems(log({ direction: "incoming" }, "[likelyhood]")), [
    'Column "Likelihood": no Cause has an attribute [likelyhood] (did you mean [likelihood]?).',
  ]);
  // Defined by the metamodel (a subtype's, say), or on the relationship that leads there: fine.
  assert.deepEqual(problems(log({ direction: "incoming" }, "[detection]"), { attributeNames: ["Detection"] }), []);
  const weighted = { ...graph, relationships: graph.relationships.map((entry) => ({ ...entry, attributes: [{ id: "w", name: "weight", type: "number", value: "1" }] })) };
  assert.deepEqual(problems(log({ direction: "incoming" }, "[weight]"), {}, weighted), []);
});

test("a level without elements yet says nothing", () => {
  assert.deepEqual(problems(log({ direction: "incoming" }, "[anything]"), {}, { ...graph, elements: [graph.elements[0]], typeNames: new Map([["c", "Cause"]]) }), []);
});
