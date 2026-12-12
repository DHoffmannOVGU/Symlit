import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  copyOfRelationship,
  hiddenRelationships,
  relationshipKey,
  sameRelationshipData,
  uniqueRelationships,
  withSharedData,
} from "./relationship-copies";
import { graphFromFlows, RelatedCalculator } from "./related-formula";

const owns = {
  id: "e1",
  source: "orsted",
  target: "farm",
  edgeType: "association",
  data: { label: "owns", attributes: [{ id: "share", name: "share", type: "number", value: "50" }], strokeColor: "#f00" },
};

describe("linked copies of a relationship (#130)", () => {
  test("a copy is the same relationship, drawn its own way", () => {
    const copy = copyOfRelationship(owns, "e2");
    assert.equal(copy.id, "e2");
    assert.equal(relationshipKey(copy), "e1");
    assert.equal(relationshipKey(owns), "e1");
    assert.equal(copy.data.strokeColor, undefined);
    assert.ok(sameRelationshipData(owns.data, { ...copy.data, strokeColor: "#00f" }));
    // A copy of a copy names the first one.
    assert.equal(relationshipKey(copyOfRelationship(copy, "e3")), "e1");
  });

  test("values go to the other copies, how each is drawn stays", () => {
    const changed = { ...owns.data, attributes: [{ ...owns.data.attributes[0], value: "60" }], strokeColor: "#00f" };
    const copy = copyOfRelationship(owns, "e2");
    const updated = withSharedData({ ...copy.data, lineStyle: "dashed" }, changed);
    assert.equal((updated.attributes as Array<{ value: string }>)[0].value, "60");
    assert.equal(updated.lineStyle, "dashed");
    assert.equal(updated.strokeColor, undefined);
    assert.equal(updated.copyOf, "e1");
  });

  test("each relationship counts once, whatever the diagrams that show it", () => {
    const copy = { ...copyOfRelationship(owns, "e2"), data: { ...copyOfRelationship(owns, "e2").data, attributes: [{ id: "share", name: "share", type: "number", value: "50" }] } };
    assert.deepEqual(uniqueRelationships([owns, copy]).map((edge) => edge.id), ["e1"]);
    const nodes = [
      { id: "orsted", data: { label: "Ørsted", attributes: [{ id: "s", name: "owned", type: "related", formula: "" }] } },
      { id: "farm", data: { label: "Farm", attributes: [{ id: "o", name: "ownership", type: "related", formula: 'sum([share] of incoming "owns")' }] } },
    ];
    const graph = graphFromFlows([
      { id: 1, nodes, edges: [owns] },
      { id: 2, nodes, edges: [copy] },
    ]);
    assert.equal(graph.relationships.length, 1);
    assert.equal(graph.relationships[0].key, "e1");
    assert.equal(new RelatedCalculator(graph).value("farm", "o"), 50);
  });

  test("a diagram is offered the relationships between its elements that it does not show", () => {
    const other = { id: "e9", source: "farm", target: "grid", data: { label: "feeds" } };
    const hidden = hiddenRelationships({ nodeIds: ["orsted", "farm"], edges: [] }, [
      { viewId: 1, edges: [owns, other] },
      { viewId: 3, edges: [copyOfRelationship(owns, "e2")] },
    ]);
    assert.deepEqual(hidden.map((item) => [item.key, item.viewIds]), [["e1", [1, 3]]]);
    assert.equal(hiddenRelationships({ nodeIds: ["orsted", "farm"], edges: [copyOfRelationship(owns, "e5")] }, [{ viewId: 1, edges: [owns] }]).length, 0);
    assert.equal(hiddenRelationships({ nodeIds: ["orsted", "farm"], edges: [] }, [{ viewId: 1, edges: [owns] }], "grid").length, 0);
  });
});
