import { expect, test } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";

/** The experiment "Let the model ask": an empty model is built from answers, and written only when told to. */
test("answers build the model, and are written only when they are kept", async ({ page, request }) => {
  const type = (id: string, label: string, attributes: unknown[] = []) => ({ id, type: "partdef", position: { x: id === "plant" ? 0 : 300, y: 0 }, data: { label, type: "Part Definition", attributes } });
  const metamodel = await (
    await createProjectWithViews(request, {
      name: `Plants ${Date.now()}`,
      projectType: "metamodel",
      views: [
        {
          name: "Types",
          nodes: [type("plant", "Plant"), type("tank", "Tank", [{ id: "v", name: "volume", type: "number", value: "", unit: "m³" }, { id: "d", name: "double", type: "derived", formula: "[volume] * 2", value: "", unit: "m³" }])],
          edges: [{ source: "plant", target: "tank", edgeType: "composition", data: { edgeType: "composition", label: "has tank", multiplicity: "1..*" } }],
        },
      ],
    })
  ).json();
  const { project } = await (
    await createProjectWithViews(request, { name: `Asked ${Date.now()}`, projectType: "instance", referencedMetamodels: [metamodel.project.id], views: [{ name: "Empty", nodes: [], edges: [] }] })
  ).json();

  await page.goto(`/project/${project.id}`);
  await page.getByTestId("button-open-interview").click();
  const question = page.getByTestId("text-question");
  const gap = page.getByTestId("input-gap");
  await expect(question).toContainText("is a Plant");
  await gap.fill("Riverside");
  await page.getByTestId("button-next-question").click();
  await expect(question).toContainText("Riverside has tank");
  await gap.fill("Basin");
  await page.getByTestId("button-next-question").click();
  await expect(question).toContainText("Basin has volume");
  await gap.fill("1 200");
  await gap.press("Enter");
  await expect(page.getByTestId("list-effect")).toContainText("double of Basin: 2,400 m³");
  await expect(page.getByTestId("text-interview-counts")).toHaveText("2 new elements, 1 relationship, 1 value");

  const views = async () => (await request.get(`/api/projects/${project.id}/views`)).json();
  expect(await views()).toHaveLength(1);
  await page.getByTestId("button-keep-interview").click();
  await expect(page.getByTestId("text-kept")).toBeVisible();
  const [, kept] = await views();
  const flow = await (await request.get(`/api/views/${kept.id}/flow`)).json();
  expect(flow.nodes.map((node: { data: { label: string } }) => node.data.label).sort()).toEqual(["Basin", "Riverside"]);
  expect(flow.edges).toHaveLength(1);
});
