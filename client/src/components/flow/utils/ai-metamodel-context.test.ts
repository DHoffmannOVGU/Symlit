import assert from "node:assert/strict";
import test from "node:test";
import { aiCurrentMetamodelLimits, aiMetamodelRequestSchema } from "@shared/ai-metamodel";
import type { DiagramEdge, DiagramNode } from "../types";
import { aiKindForNode, describeMetamodelForAi } from "./ai-metamodel-context";

const node = (id: string, type: string, data: Record<string, unknown> = {}) =>
  ({ id, type, position: { x: 0, y: 0 }, data: { label: id, ...data } }) as DiagramNode;
const edge = (source: string, target: string) =>
  ({ id: `${source}-${target}`, source, target, type: "association", data: { edgeType: "composition", label: "has" } }) as DiagramEdge;
const request = (currentModel: unknown) => ({ prompt: "Add a sensor", currentModel });

test("describes elements, attributes and relationships as the request carries them", () => {
  const described = describeMetamodelForAi(
    [
      node("pump", "partdef", { description: "Moves water", attributes: [{ id: "a", name: "Flow", type: "number", unit: "m³/h", value: "" }] }),
      node("start", "eventdef"),
    ],
    [edge("pump", "start")],
  );
  assert.deepEqual(described, {
    nodes: [
      { id: "pump", name: "pump", kind: "object", description: "Moves water", attributes: [{ name: "Flow", type: "number", unit: "m³/h" }] },
      { id: "start", name: "start", kind: "event", description: "", attributes: [] },
    ],
    edges: [{ source: "pump", target: "start", relation: "composition", label: "has" }],
  });
});

test("a type with more attributes than one request carries is still accepted", () => {
  // The wastewater sample's metamodel has a type with 21 attributes; the request used to fail.
  const attributes = Array.from({ length: 21 }, (_, index) => ({ id: `a${index}`, name: `Attribute ${index}`, type: "number", value: "" }));
  const nodes = [node("plant", "partdef", { attributes })];
  const rawAttributes = nodes.map((item) => ({ id: item.id, name: "plant", kind: "object", attributes: attributes.map(({ name, type }) => ({ name, type })) }));
  assert.equal(aiMetamodelRequestSchema.safeParse(request({ nodes: rawAttributes, edges: [] })).success, false);

  const described = describeMetamodelForAi(nodes, []);
  assert.equal(described.nodes[0]?.attributes.length, aiCurrentMetamodelLimits.attributesPerNode);
  assert.equal(aiMetamodelRequestSchema.safeParse(request(described)).success, true);
});

test("long texts are shortened and elements beyond the limit leave out their relationships", () => {
  const many = Array.from({ length: aiCurrentMetamodelLimits.nodes + 5 }, (_, index) =>
    node(`n${index}`, "partdef", { label: "L".repeat(150), description: "D".repeat(900) }),
  );
  const described = describeMetamodelForAi(many, [edge("n0", "n1"), edge("n0", `n${aiCurrentMetamodelLimits.nodes + 2}`)]);
  assert.equal(described.nodes.length, aiCurrentMetamodelLimits.nodes);
  assert.equal(described.nodes[0]?.name.length, aiCurrentMetamodelLimits.name);
  assert.equal(described.nodes[0]?.description.length, aiCurrentMetamodelLimits.description);
  assert.deepEqual(described.edges.map((item) => [item.source, item.target]), [["n0", "n1"]]);
  assert.equal(aiMetamodelRequestSchema.safeParse(request(described)).success, true);
});

test("an element's kind comes from its node type, else from a kind-named type, else object", () => {
  assert.equal(aiKindForNode(node("a", "requirementdef", { type: "Need" })), "requirement");
  assert.equal(aiKindForNode(node("b", "custom", { type: "Measure" })), "measure");
  assert.equal(aiKindForNode(node("c", "custom", { type: "Something" })), "object");
});
