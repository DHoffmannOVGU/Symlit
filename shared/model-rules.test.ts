import assert from "node:assert/strict";
import test from "node:test";
import { modelRuleIssues } from "./model-rules";
import type { RelatedGraph } from "./related-formula";
import type { ModelRule } from "./schema";

test("a rule that cannot be checked because a value it reads cannot be calculated says so (#151)", () => {
  // A line's shortest station box; one station has none, so the line's is not calculated yet.
  const station = (id: string, box: string) => ({
    id,
    name: id,
    type: "Station",
    attributes: [{ id: "box", name: "box length", type: "number", value: box }],
  });
  const line = (id: string) => ({
    id,
    name: id,
    type: "Line",
    attributes: [{ id: "shortest", name: "shortest station box", type: "related", value: "", formula: 'min([box length] of "serves")' }],
  });
  const graph: RelatedGraph = {
    elements: [
      line("M3"),
      line("M4"),
      station("Nørreport", "120"),
      station("Orientkaj", ""),
      { id: "Train", name: "Train", type: "Stock", attributes: [{ id: "length", name: "length", type: "number", value: "130" }] },
    ],
    relationships: [
      { source: "M3", target: "Nørreport", name: "serves" },
      { source: "M4", target: "Nørreport", name: "serves" },
      { source: "M4", target: "Orientkaj", name: "serves" },
      { source: "M3", target: "Train", name: "operated with" },
      { source: "M4", target: "Train", name: "operated with" },
    ],
  };
  const rule: ModelRule = {
    id: "r1",
    name: "Train longer than a station box",
    enabled: true,
    targetType: "all",
    expression: 'any of "operated with" has [length] > own [shortest station box]',
    outcome: { kind: "issue", severity: "warning" },
  } as ModelRule;
  const nodes = graph.elements.filter((element) => element.type === "Line").map((element) => ({ id: element.id, type: "part", data: { label: element.name } }));
  const issues = modelRuleIssues([rule], nodes, [], graph, { projectType: "instance" });
  assert.deepEqual(
    issues.map((issue) => [issue.id, issue.message]),
    [
      ["M3", "Instance rule · Train longer than a station box: M3 matches this condition."],
      [
        "M4",
        'Instance rule · Train longer than a station box: could not be checked for M4: it reads "shortest station box" of M4 ("box length" of Orientkaj has no value yet), which cannot be calculated. Give the missing value, or let the formula leave out related elements without one (`where [attribute] is set`).',
      ],
    ],
  );

  // With the value, M4 is checked and nothing more is said.
  const filled: RelatedGraph = { ...graph, elements: graph.elements.map((element) => (element.id === "Orientkaj" ? station("Orientkaj", "140") : element)) };
  assert.deepEqual(
    modelRuleIssues([rule], nodes, [], filled, { projectType: "instance" }).map((issue) => issue.id),
    ["M3", "M4"],
  );
});
