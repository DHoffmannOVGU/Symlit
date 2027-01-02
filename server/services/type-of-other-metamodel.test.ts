import assert from "node:assert/strict";
import test from "node:test";
import { storage } from "../storage";
import { withTestDatabase } from "../testing/test-db";
import { findConceptRelationships } from "./equivalents";
import { validateProject } from "./model-validation";
import { importProjectFile } from "./project-import";

withTestDatabase();

// A metamodel builds on another one (#100), and a type of it is given a type of
// that one in its panel: it is stored as `mm:<metamodel>:<type>`.
const file = () => {
  const node = (id: string, type: string, label: string, data = {}) => ({ id, type, position: { x: 0, y: 0 }, data: { label, attributes: [], ...data } });
  const edge = (id: string, source: string, target: string) => ({ id, source, target, edgeType: "association", data: { label: "stored in", edgeType: "association" } });
  return {
    export: { version: 1 },
    project: { id: 1, name: "Plant", projectType: "instance", referencedMetamodels: [3] },
    views: [
      {
        id: 11,
        name: "Main",
        nodes: [node("p1", "part", "P1", { type: "Pump", typeId: "mm:3:pump" }), node("t1", "part", "T1", { type: "Store", typeId: "mm:2:store" })],
        edges: [edge("e1", "p1", "t1")],
      },
    ],
    referencedMetamodels: [
      {
        project: { id: 2, name: "Things", projectType: "metamodel" },
        views: [{ id: 21, name: "Things types", nodes: [node("thing", "partdef", "Thing"), node("store", "partdef", "Store")], edges: [edge("stored", "thing", "store")] }],
      },
      {
        project: { id: 3, name: "Machines", projectType: "metamodel", referencedMetamodels: [2] },
        views: [{ id: 31, name: "Machine types", nodes: [node("pump", "partdef", "Pump", { type: "Thing", typeId: "mm:2:thing" })], edges: [] }],
      },
    ],
  };
};

test("a type of a type from the metamodel it builds on takes part in that type's relationships", async () => {
  const owner = await storage.getOrCreateUser(`other-metamodel-${Math.random()}`);
  const { project, projects } = await importProjectFile(file() as unknown as Parameters<typeof importProjectFile>[0], { userId: owner.id });
  assert.deepEqual((await validateProject(project.id))?.map((issue) => issue.message), [], "Validate allows them");

  const machines = Array.from(projects.values()).find(({ name }) => name.startsWith("Machines"))!;
  const [diagram] = await storage.getViews(machines.id);
  const [pump] = (await storage.getFlows([diagram.id])).get(diagram.id)!.nodes;
  const { relationships } = await findConceptRelationships(pump.id, owner.id);
  assert.deepEqual(
    relationships.map(({ name, direction, otherLabel, inheritedFrom }) => ({ name, direction, otherLabel, inheritedFrom })),
    [{ name: "stored in", direction: "outgoing", otherLabel: "Store", inheritedFrom: "Thing" }],
    "a Same as can pair them",
  );
});

test("an imported element gets what its type inherits from a type of another metamodel (#684)", async () => {
  const owner = await storage.getOrCreateUser(`inherits-${Math.random()}`);
  const node = (id: string, type: string, label: string, data = {}, more = {}) => ({ id, type, position: { x: 0, y: 0 }, data: { label, ...data }, ...more });
  const priority = { id: "priority", name: "priority", type: "number", value: "1", unit: "" };
  const model = {
    export: { version: 1 },
    project: { id: 1, name: "Brakes", projectType: "instance", referencedMetamodels: [3] },
    views: [{ id: 11, name: "Main", nodes: [node("stop", "part", "Safe stop", { type: "Safety requirement", typeId: "mm:3:safety" })], edges: [] }],
    referencedMetamodels: [
      { project: { id: 2, name: "Requirements", projectType: "metamodel" }, views: [{ id: 21, name: "Types", nodes: [node("system", "partdef", "System requirement", { attributes: [priority] })], edges: [] }] },
      {
        project: { id: 3, name: "Safety", projectType: "metamodel", referencedMetamodels: [2] },
        views: [
          {
            id: 31,
            name: "Types",
            nodes: [node("system", "partdef", "System requirement", {}, { projectId: 2 }), node("safety", "partdef", "Safety requirement", { attributes: [] })],
            edges: [{ id: "is", source: "safety", target: "system", edgeType: "generalization", data: { edgeType: "generalization" } }],
          },
        ],
      },
    ],
  };
  const attributesOf = async (options = {}) => {
    const { project } = await importProjectFile(structuredClone(model) as unknown as Parameters<typeof importProjectFile>[0], { userId: owner.id, ...options });
    const [view] = await storage.getViews(project.id);
    const [stop] = (await storage.getFlows([view.id])).get(view.id)!.nodes;
    assert.deepEqual((await validateProject(project.id))?.map((issue) => issue.message), []);
    return (stop.data as { attributes?: Array<{ name: string; value: string }> }).attributes?.map(({ name, value }) => [name, value]);
  };
  assert.deepEqual(await attributesOf(), [["priority", "1"]]);
  // Again, with the metamodels that are there now.
  assert.deepEqual(await attributesOf({ useOwnMetamodels: true }), [["priority", "1"]]);
});
