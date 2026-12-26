import assert from "node:assert/strict";
import { test } from "node:test";
import type { SyncFlowNodeInput } from "@shared/flow-inputs";
import { storage } from "./storage";
import { withTestDatabase } from "./testing/test-db";

withTestDatabase();

const position = { x: 0, y: 0 };

/** A metamodel of one user, and a model of `modelOwner` whose element and relationship name its type and relationship. */
async function setUp(name: string, modelOwner: string) {
  const owner = await storage.getOrCreateUser("metamodel-owner");
  const user = await storage.getOrCreateUser(modelOwner);
  const metamodel = await storage.createProject({ userId: owner.id, name, projectType: "metamodel" });
  const types = await storage.createView({ projectId: metamodel.id, name: "Types" });
  const model = await storage.createProject({ userId: user.id, name, projectType: "instance" });
  const diagram = await storage.createView({ projectId: model.id, name: "Model" });
  const id = (local: string) => `${name}-${local}`;

  const saveTypes = (max: number, label: string) => {
    const range = { min: 0, max };
    const nodes = [
      { id: id("type"), type: "part", position, data: { label: "Type", attributes: [{ id: id("load"), name: "load", type: "number", value: "", range }] } },
      { id: id("other"), type: "part", position, data: { label: "Other" } },
    ] as SyncFlowNodeInput[];
    return storage.syncFlow(types.id, nodes, [{ id: id("relation"), source: id("type"), target: id("other"), edgeType: "association", data: { label } }]);
  };
  await saveTypes(10, "carries");
  const inheritedFrom = { nodeId: `mm:${metamodel.id}:${id("type")}`, attrId: id("load") };
  await storage.syncFlow(
    diagram.id,
    [
      { id: id("element"), type: "part", position, data: { label: "Element", attributes: [{ id: "a", name: "load", type: "number", value: "1", range: { min: 0, max: 10 }, inheritedFrom }] } },
      { id: id("second"), type: "part", position, data: { label: "Second" } },
    ] as SyncFlowNodeInput[],
    [{ id: id("link"), source: id("element"), target: id("second"), edgeType: "association", data: { label: "carries", relationId: id("relation") } }],
  );
  const read = async () => {
    const flow = await storage.getFlow(diagram.id);
    const element = flow.nodes.find((node) => node.id === id("element"))!.data as { attributes: Array<{ range: { max: number } }> };
    return { max: Number(element.attributes[0].range.max), label: (flow.edges[0].data as { label: string }).label };
  };
  return { saveTypes, read };
}

test("a metamodel's changes reach the models of its owner", async () => {
  const { saveTypes, read } = await setUp("own", "metamodel-owner");
  await saveTypes(20, "holds");
  assert.deepEqual(await read(), { max: 20, label: "holds" });
});

test("a metamodel's changes stay out of other users' models", async () => {
  const { saveTypes, read } = await setUp("others", "someone-else");
  await saveTypes(20, "holds");
  assert.deepEqual(await read(), { max: 10, label: "carries" });
});
