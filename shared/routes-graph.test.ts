import assert from "node:assert/strict";
import test from "node:test";
import { api } from "./routes";
import { wholeModelOf } from "./model-validation";
import type { RelatedGraph } from "./related-formula";

test("the project graph keeps its elements' type ids and kinds, which the editor's Validate counts with (#61)", () => {
  const sent = {
    elements: [
      { id: "line", name: "M3", description: "Ring line", type: "Line", typeId: "mm:2:line", kind: "part", attributes: [] },
      { id: "station", name: "København H", type: "Station", typeId: "mm:2:station", kind: "part", attributes: [] },
    ],
    relationships: [{ id: "e1", source: "line", target: "station", name: "serves", kind: "association", relationId: "r-serves", viewId: 4 }],
  };
  const received = api.projects.graph.responses[200].parse(sent);
  assert.deepEqual(received.elements, sent.elements);
  // Elements of other diagrams have their type: a "serves" to a station not shown counts.
  const whole = wholeModelOf(received as unknown as RelatedGraph);
  assert.deepEqual(
    whole.nodes.map((node) => [node.id, node.type, node.data?.typeId]),
    [
      ["line", "part", "mm:2:line"],
      ["station", "part", "mm:2:station"],
    ],
  );
});
