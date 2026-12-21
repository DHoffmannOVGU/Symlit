import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { importProjectFile } from "./services/project-import";
import { validateProject, validateView } from "./services/model-validation";
import { syncFlow } from "./services/flow-mutations";
import { storage } from "./storage";
import { withTestDatabase } from "./testing/test-db";

/*
 * Ranges where they were kept but not checked: on a calculated value (#309),
 * on a relationship (#353), and on elements after their type's range changed
 * (#308). Cases from the Panama locks and TU Delft modelling runs.
 */

const beam = (value: string, own: Record<string, unknown> = {}) => ({ id: "own-beam", name: "beam", type: "number", unit: "m", value, ...own });

const file = () => ({
  export: { version: 1 },
  project: { id: 1, name: "Transits", projectType: "instance", referencedMetamodels: [2] },
  views: [
    {
      id: 11,
      name: "Transits",
      nodes: [
        // Written by hand: no range, and no word on which attribute of the type it is.
        { id: "tanker", type: "part", position: { x: 0, y: 0 }, data: { label: "Tanker", typeId: "mm:2:vessel", attributes: [beam("50"), { id: "l", name: "lift", type: "number", unit: "m", value: "24" }] } },
        { id: "tug", type: "part", position: { x: 0, y: 200 }, data: { label: "Tug", typeId: "mm:2:vessel", attributes: [beam("12", { range: { max: "15" } }), { id: "l", name: "lift", type: "number", unit: "m", value: "18" }] } },
        { id: "agua", type: "part", position: { x: 300, y: 0 }, data: { label: "Agua Clara", typeId: "mm:2:lock", attributes: [] } },
      ],
      edges: [
        {
          id: "passes",
          source: "tanker",
          target: "agua",
          edgeType: "association",
          data: { label: "passes", attributes: [{ id: "mark", name: "mark", type: "number", unit: "", value: "11", range: { min: "1", max: "10" } }] },
        },
      ],
    },
  ],
  referencedMetamodels: [
    {
      project: { id: 2, name: "Lock types", projectType: "metamodel" },
      views: [
        {
          id: 21,
          name: "Types",
          nodes: [
            {
              id: "vessel",
              type: "partdef",
              position: { x: 0, y: 0 },
              data: {
                label: "Vessel",
                attributes: [
                  { id: "beam", name: "beam", type: "number", unit: "m", value: "", range: { max: "51.25" } },
                  { id: "lift", name: "lift", type: "number", unit: "m", value: "" },
                  { id: "head", name: "head per chamber", type: "derived", unit: "m", value: "", formula: "[lift] / 3", range: { max: "7" } },
                ],
              },
            },
            { id: "lock", type: "partdef", position: { x: 300, y: 0 }, data: { label: "Lock", attributes: [] } },
          ],
          edges: [{ id: "mpasses", source: "vessel", target: "lock", edgeType: "association", data: { label: "passes" } }],
        },
      ],
    },
  ],
});

describe("ranges", () => {
  withTestDatabase();
  let userId: number;
  before(async () => {
    userId = (await storage.getOrCreateUser("ranges")).id;
  });

  test("a range on a calculated value and on a relationship is checked, for the diagram and the whole model", async () => {
    const { project, firstViewId } = await importProjectFile(file(), { userId });
    for (const issues of [await validateView(firstViewId!), await validateProject(project.id)]) {
      const ranges = issues!.filter((issue) => /its (range|highest|lowest)/.test(issue.message));
      assert.deepEqual(
        ranges.map((issue) => [issue.type, issue.message]),
        [
          ["node", '"head per chamber": 8 m is above its highest value, 7 m.'],
          ["edge", '"passes" from Tanker to Agua Clara: "mark": 11 is above its range 1 – 10.'],
        ],
      );
    }
  });

  test("a type's changed range reaches the elements that have it, not the ones with their own", async () => {
    const { project, firstViewId, projects, firstViewIds } = await importProjectFile(file(), { userId });
    const rangesOf = async () =>
      Object.fromEntries(
        (await storage.getFlow(firstViewId!)).nodes.flatMap((node) => {
          const data = node.data as { label: string; attributes: Array<{ name: string; range?: unknown }> };
          return data.attributes.filter((attribute) => attribute.name === "beam").map((attribute) => [data.label, attribute.range]);
        }),
      );
    assert.deepEqual(await rangesOf(), { Tanker: { max: "51.25" }, Tug: { max: "15" } }, "a file that leaves the range out gets the type's");

    const typesView = firstViewIds.get(2)!;
    const setRange = async (range: unknown) => {
      const types = await storage.getFlow(typesView);
      const nodes = types.nodes.map((node) => {
        const data = node.data as { attributes: Array<{ name: string }> };
        return { ...node, data: { ...data, attributes: data.attributes.map((attribute) => (attribute.name === "beam" ? { ...attribute, range } : attribute)) } };
      });
      return syncFlow(typesView, nodes as Parameters<typeof syncFlow>[1], types.edges as Parameters<typeof syncFlow>[2]);
    };
    const { followed } = await setRange({ max: "49" });
    assert.equal(followed.get(project.id)?.length, 1);
    assert.deepEqual(await rangesOf(), { Tanker: { max: "49" }, Tug: { max: "15" } });
    assert.ok((await validateProject(project.id))!.some((issue) => /"beam": 50 m is above its highest value, 49 m/.test(issue.message)));

    await setRange(undefined);
    assert.deepEqual(await rangesOf(), { Tanker: undefined, Tug: { max: "15" } }, "a range taken away on the type goes too");
    assert.equal(projects.size, 2);
  });
});
