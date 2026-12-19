import assert from "node:assert/strict";
import test from "node:test";
import type { AiCurrentMetamodel, AiMetamodelProposal } from "@shared/ai-metamodel";
import { reviewAiMetamodelProposal } from "./ai-metamodel-review";

const currentModel: AiCurrentMetamodel = {
  nodes: [{ id: "existing", name: "Duplicate Order", kind: "object", description: "", attributes: [] }],
  edges: [],
};
const proposal = (nodes: AiMetamodelProposal["nodes"], edges: AiMetamodelProposal["edges"] = []): AiMetamodelProposal =>
  ({ summary: "Proposal", nodes, edges, warnings: [] });
const element = (id: string, name: string, kind: AiMetamodelProposal["nodes"][number]["kind"] = "object") =>
  ({ id, kind, name, description: "", attributes: [] });

test("an element that matches one on the canvas is an overlap, whatever its name says", () => {
  // The status used to be read back from the warning texts, so an overlapping element
  // named "Duplicate Order" was marked invalid because its warning contained "Duplicate".
  const review = reviewAiMetamodelProposal(proposal([element("order", "Duplicate order")]), currentModel, ["object"], ["association"]);
  assert.equal(review.nodes[0]?.status, "overlap");
  assert.deepEqual(review.nodes[0]?.warnings, ['Overlaps the existing "Duplicate Order" element.']);
  assert.deepEqual(review.defaultSelectedNodeIds, []);
});

test("problems make an item invalid and come before an overlap warning", () => {
  const review = reviewAiMetamodelProposal(
    proposal(
      [element("existing", "Duplicate Order"), element("alarm", "Alarm", "event")],
      [
        { source: "alarm", target: "alarm", relation: "association", label: "", description: "" },
        { source: "alarm", target: "ghost", relation: "composition", label: "", description: "" },
      ],
    ),
    currentModel,
    ["object"],
    ["association"],
  );
  assert.deepEqual(review.nodes.map((item) => item.status), ["invalid", "invalid"]);
  assert.deepEqual(review.nodes[0]?.warnings, [
    'Identifier "existing" already exists in the current model.',
    'Overlaps the existing "Duplicate Order" element.',
  ]);
  assert.deepEqual(review.edges.map((item) => item.status), ["invalid", "invalid"]);
  assert.deepEqual(review.edges[1]?.warnings, [
    'Relationship "composition" is not enabled in this metamodel.',
    'Target "ghost" is not in the current proposal or model.',
  ]);
});

test("a new element and a relationship already on the canvas", () => {
  const review = reviewAiMetamodelProposal(
    proposal([element("sensor", "Sensor")], [{ source: "sensor", target: "existing", relation: "association", label: "", description: "" }]),
    { ...currentModel, edges: [{ source: "sensor", target: "existing", relation: "association", label: "" }] },
    ["object"],
    ["association"],
  );
  assert.equal(review.nodes[0]?.status, "new");
  assert.equal(review.edges[0]?.status, "overlap");
  assert.deepEqual(review.defaultSelectedNodeIds, ["sensor"]);
  assert.deepEqual(review.defaultSelectedEdgeIndexes, []);
});
