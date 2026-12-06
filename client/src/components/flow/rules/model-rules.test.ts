import assert from "node:assert/strict";
import test from "node:test";
import type { Edge, Node } from "@xyflow/react";
import { modelRuleSchema, type ModelRule } from "@shared/schema";
import { canonicalizeReferencedModelRule, evaluateModelRuleResults, evaluateModelRules, getModelRuleTargetOptions, supportsModelRules } from "./model-rules";

const nodes = [
  {
    id: "object-1",
    type: "part",
    position: { x: 0, y: 0 },
    data: {
      label: "Crate",
      typeId: "crate-type",
      attributes: [{ id: "weight", name: "Weight", type: "number", value: "125", unit: "kg" }],
    },
  },
  {
    id: "concern-1",
    type: "part",
    position: { x: 0, y: 0 },
    data: {
      label: "Handling safety",
      typeId: "concern-type",
      attributes: [{ id: "risk", name: "Risk", type: "string", value: "At risk", unit: "" }],
    },
  },
  {
    id: "object-2",
    type: "part",
    position: { x: 0, y: 0 },
    data: {
      label: "Envelope",
      typeId: "crate-type",
      attributes: [{ id: "weight", name: "Weight", type: "number", value: "0.2", unit: "kg" }],
    },
  },
] as Node[];

const edges = [{ id: "edge-1", source: "object-1", target: "concern-1" }] as Edge[];

test("makes the shared rules workspace available to metamodel and instance editors", () => {
  assert.equal(supportsModelRules("metamodel"), true);
  assert.equal(supportsModelRules("instance"), true);
});

test("classifies an object from a numeric attribute", () => {
  const rule: ModelRule = {
    id: "heavy", name: "Heavy objects", enabled: true, targetType: "node:crate-type",
    condition: { kind: "comparison", source: "self", field: "attribute", attribute: "Weight", operator: "greater-than", value: "100" },
    outcome: { kind: "tag", label: "Heavy" },
  };
  const matches = evaluateModelRuleResults([rule], nodes, edges);
  assert.deepEqual(matches.map((match) => match.nodeId), ["object-1"]);
  assert.equal(matches[0]?.outcome.kind, "tag");
});

test("classifies an object when at least one connected concern is at risk", () => {
  const rule: ModelRule = {
    id: "risk", name: "Risk exposure", enabled: true, targetType: "node:crate-type",
    condition: {
      kind: "comparison", source: "connected", quantifier: "any", direction: "any",
      targetType: "node:concern-type", field: "attribute", attribute: "Risk", operator: "equals", value: "at risk",
    },
    outcome: { kind: "tag", label: "Risk exposed", color: "#dc2626" },
  };
  assert.deepEqual(evaluateModelRuleResults([rule], nodes, edges).map((match) => match.nodeId), ["object-1"]);
});

test("supports nested all/any condition groups and diagnostic outcomes", () => {
  const rule: ModelRule = {
    id: "review", name: "Review heavy risks", enabled: true, targetType: "node:crate-type",
    condition: {
      kind: "group", combinator: "all", conditions: [
        { kind: "comparison", source: "self", field: "attribute", attribute: "weight", operator: "greater-than", value: "100" },
        { kind: "group", combinator: "any", conditions: [
          { kind: "comparison", source: "connected", quantifier: "any", targetType: "node:concern-type", field: "attribute", attribute: "risk", operator: "equals", value: "At Risk" },
          { kind: "comparison", source: "self", field: "name", operator: "contains", value: "urgent" },
        ] },
      ],
    },
    outcome: { kind: "issue", severity: "warning", message: "Needs handling review." },
  };
  const violations = evaluateModelRules([rule], nodes, edges);
  assert.equal(violations.length, 1);
  // The message names the element, so a list of issues says where each one is.
  assert.equal(violations[0]?.message, "Crate: Needs handling review.");
});

test("continues to evaluate rules saved by the original MVP", () => {
  const legacy: ModelRule = {
    id: "description", name: "Descriptions", enabled: true, targetType: "all",
    check: "missing-description", severity: "error",
  };
  const violations = evaluateModelRules([legacy], nodes, edges);
  assert.equal(violations.length, 3);
  assert.ok(violations.every((violation) => violation.severity === "error"));
});

test("canonicalizes metamodel type targets before evaluating instance objects", () => {
  const authoredRule: ModelRule = {
    id: "risk", name: "Risk exposure", enabled: true, targetType: "node:crate-type",
    condition: {
      kind: "comparison", source: "connected", targetType: "node:concern-type",
      field: "attribute", attribute: "risk", operator: "equals", value: "At risk",
    },
    outcome: { kind: "tag", label: "Risk exposed" },
  };
  const loadedRule = canonicalizeReferencedModelRule(authoredRule, 42, 7);
  assert.equal(loadedRule.targetType, "node:mm:42:crate-type");
  assert.equal(loadedRule.condition?.kind === "comparison" && loadedRule.condition.targetType, "node:mm:42:concern-type");
  const instanceNodes = nodes.map((node) => ({
    ...node,
    data: {
      ...node.data,
      typeId: node.id === "concern-1" ? "mm:42:concern-type" : "mm:42:crate-type",
    },
  })) as Node[];
  assert.deepEqual(evaluateModelRuleResults([loadedRule], instanceNodes, edges).map((match) => match.nodeId), ["object-1"]);
});

test("accepts complete flexible rules in the persistence contract and rejects unfinished ones", () => {
  const complete = {
    id: "heavy", name: "Heavy objects", enabled: true, targetType: "all",
    condition: { kind: "comparison", source: "self", field: "attribute", attribute: "Weight", operator: "greater-than", value: "100" },
    outcome: { kind: "tag", label: "Heavy" },
  };
  assert.equal(modelRuleSchema.safeParse(complete).success, true);
  assert.equal(modelRuleSchema.safeParse({
    ...complete,
    condition: { ...complete.condition, attribute: "", value: "" },
  }).success, false);
});

test("combines inherited meta rules and instance-local rules against instance objects", () => {
  const metaRule = canonicalizeReferencedModelRule({
    id: "heavy", name: "Heavy objects", enabled: true, targetType: "node:crate-type",
    condition: { kind: "comparison", source: "self", field: "attribute", attribute: "Weight", operator: "greater-than", value: "100" },
    outcome: { kind: "tag", label: "Heavy" },
  }, 42, 7);
  const instanceRule: ModelRule = {
    id: "local-envelope", name: "Local handling", enabled: true, targetType: "all",
    condition: { kind: "comparison", source: "self", field: "name", operator: "equals", value: "Envelope" },
    outcome: { kind: "issue", severity: "warning", message: "Handle locally." },
  };
  const instanceNodes = nodes.map((node) => ({
    ...node,
    data: { ...node.data, typeId: node.id === "concern-1" ? "mm:42:concern-type" : "mm:42:crate-type" },
  })) as Node[];
  const results = evaluateModelRuleResults([metaRule, instanceRule], instanceNodes, edges);
  assert.deepEqual(results.map((result) => [result.ruleId, result.nodeId]), [
    ["mm:42:7:heavy", "object-1"],
    ["local-envelope", "object-2"],
  ]);
  assert.deepEqual(getModelRuleTargetOptions(instanceNodes).builtInTypes.find((option) => option.value === "mm:42:crate-type"), {
    value: "mm:42:crate-type",
    label: "mm:42:crate-type",
  });
});

test("a condition on a multiselect attribute looks at its chosen options", () => {
  const job = (id: string, materials: string) =>
    ({
      id,
      type: "part",
      position: { x: 0, y: 0 },
      data: {
        label: id,
        typeId: "job-type",
        attributes: [{ id: "materials", name: "Materials", type: "multiselect", value: materials, unit: "", options: ["PLA", "PETG", "Carbon PETG"] }],
      },
    }) as Node;
  const jobs = [job("both", '["PLA","PETG"]'), job("carbon", '["Carbon PETG"]'), job("none", "")];
  const tagged = (operator: string, value = "") =>
    evaluateModelRuleResults(
      [
        {
          id: "r", name: "r", enabled: true, targetType: "node:job-type",
          condition: { kind: "comparison", source: "self", field: "attribute", attribute: "Materials", operator, value },
          outcome: { kind: "tag", label: "t" },
        } as ModelRule,
      ],
      jobs,
      [],
    ).map((match) => match.nodeId);
  // equals: one of the chosen options is it (not a substring of another).
  assert.deepEqual(tagged("equals", "petg"), ["both"]);
  assert.deepEqual(tagged("not-equals", "PETG"), ["carbon", "none"]);
  // contains: one of the chosen options contains the text.
  assert.deepEqual(tagged("contains", "petg"), ["both", "carbon"]);
  assert.deepEqual(tagged("exists"), ["both", "carbon"]);
  assert.deepEqual(tagged("missing"), ["none"]);
  assert.deepEqual(tagged("greater-than", "1"), []);
});

const plantNode = (id: string, typeId: string, attributes: Array<Record<string, string>> = []) =>
  ({ id, type: "part", position: { x: 0, y: 0 }, data: { label: id, typeId, attributes } }) as Node;
const plantEdge = (source: string, target: string, label: string) =>
  ({ id: `${source}-${label}-${target}`, source, target, data: { label } }) as Edge;

/** Two work cells with a screwdriver each; only the first one's takes in the product SwR. */
const plantNodes = [
  plantNode("Work Cell 3", "cell-type"),
  plantNode("Work Cell 4", "cell-type"),
  plantNode("SDriver1", "driver-type"),
  plantNode("SDriver2", "driver-type"),
  plantNode("Screw", "process-type", [{ id: "duration", name: "duration", type: "number", value: "4" }]),
  plantNode("Glue", "process-type", [{ id: "duration", name: "duration", type: "number", value: "9" }]),
  plantNode("SwR", "product-type"),
];
const plantEdges = [
  plantEdge("Work Cell 3", "SDriver1", "children"),
  plantEdge("Work Cell 4", "SDriver2", "children"),
  plantEdge("SDriver1", "Screw", "executes"),
  plantEdge("SDriver2", "Glue", "executes"),
  plantEdge("SwR", "Screw", "input"),
];
const plantRule = (targetType: string, expression: string): ModelRule => ({
  id: "path", name: "Path", enabled: true, targetType, expression, outcome: { kind: "issue", severity: "error" },
});

test("a rule follows several steps from each element of its type", () => {
  const takesIn = 'any of "children" has any of "executes" has any of incoming "input" where name = "SwR"';
  assert.deepEqual(
    evaluateModelRuleResults([plantRule("node:cell-type", takesIn)], plantNodes, plantEdges).map((result) => result.nodeId),
    ["Work Cell 3"],
  );
  assert.deepEqual(
    evaluateModelRuleResults([plantRule("node:cell-type", `not ${takesIn}`)], plantNodes, plantEdges).map((result) => result.nodeId),
    ["Work Cell 4"],
  );
  assert.deepEqual(
    evaluateModelRuleResults([plantRule("all", 'none of "children" has none of "executes" has [duration] > 5')], plantNodes, plantEdges)
      .map((result) => result.nodeId)
      .filter((id) => id.startsWith("Work Cell")),
    ["Work Cell 4"],
  );
  // The relationships are the project's when its graph is given: here the work cell's child is in another diagram.
  const graph = {
    elements: plantNodes.map((node) => ({ id: node.id, name: node.id, type: "", typeId: (node.data as { typeId: string }).typeId, attributes: [] })),
    relationships: plantEdges.map((edge) => ({ source: edge.source, target: edge.target, name: (edge.data as { label: string }).label })),
  };
  assert.deepEqual(
    evaluateModelRuleResults([plantRule("node:cell-type", takesIn)], plantNodes.filter((node) => node.id.startsWith("Work Cell")), [], graph).map((result) => result.nodeId),
    ["Work Cell 3"],
  );
});

test("in a model, a rule can look at one named element", () => {
  // The rule's list offers each element of the diagram as `node:<id>`.
  assert.ok(getModelRuleTargetOptions(plantNodes).viewTypes.some((option) => option.value === "node:Work Cell 3" && option.label === "Work Cell 3"));
  const executes = 'any of "children" has any of "executes"';
  assert.deepEqual(
    evaluateModelRuleResults([plantRule("node:Work Cell 3", executes)], plantNodes, plantEdges).map((result) => result.nodeId),
    ["Work Cell 3"],
  );
  assert.deepEqual(
    evaluateModelRuleResults([plantRule("node:Work Cell 4", 'any of "children" where name = "SDriver1"')], plantNodes, plantEdges),
    [],
  );
});
