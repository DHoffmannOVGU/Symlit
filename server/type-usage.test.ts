import assert from "node:assert/strict";
import { test } from "node:test";
import type { SyncFlowNodeInput } from "@shared/flow-inputs";
import { typeUsage } from "./services/type-usage";
import { storage } from "./storage";
import { withTestDatabase } from "./testing/test-db";

withTestDatabase();

const position = { x: 0, y: 0 };
const node = (id: string, data: object): SyncFlowNodeInput => ({ id, type: "part", position, data }) as SyncFlowNodeInput;

test("counts the elements of each type of a metamodel in the user's own models (#491)", async () => {
  const [me, other] = [await storage.getOrCreateUser("me"), await storage.getOrCreateUser("somebody-else")];
  const project = async (userId: number, name: string, projectType: "metamodel" | "instance", nodes: SyncFlowNodeInput[]) => {
    const created = await storage.createProject({ userId, name, projectType });
    const view = await storage.createView({ projectId: created.id, name: "Main" });
    await storage.syncFlow(view.id, nodes, []);
    return { id: created.id, viewId: view.id };
  };
  const types = await project(me.id, "Types", "metamodel", [node("tank", { label: "Tank" }), node("pump", { label: "Pump" })]);
  // The pump is on a second diagram too.
  const second = await storage.createView({ projectId: types.id, name: "More" });
  await storage.syncFlow(second.id, [node("pump", { label: "Pump" })], []);

  const of = (type: string, metamodel = types.id) => ({ label: "x", typeId: `mm:${metamodel}:${type}` });
  const house = await project(me.id, "House", "instance", [node("h1", of("tank")), node("h2", of("tank")), node("h3", of("pump"))]);
  // An element in two diagrams is one element.
  const cellar = await storage.createView({ projectId: house.id, name: "Cellar" });
  await storage.syncFlow(cellar.id, [node("h1", of("tank"))], []);
  await project(me.id, "Unrelated", "instance", [node("u1", of("tank", types.id * 10 + 1)), node("u2", { label: "x" })]);
  await project(other.id, "Not mine", "instance", [node("n1", of("tank"))]);

  assert.deepEqual(await typeUsage(types.id, me.id), [
    { nodeId: "tank", diagrams: 1, projectId: house.id, projectName: "House", elements: 2 },
    { nodeId: "pump", diagrams: 2, projectId: house.id, projectName: "House", elements: 1 },
  ]);
  assert.deepEqual(await typeUsage(house.id, me.id), []);
});
