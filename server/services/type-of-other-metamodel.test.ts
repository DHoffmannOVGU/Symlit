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
