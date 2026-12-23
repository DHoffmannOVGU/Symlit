import { expect, test } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";

/** The experiment "What is new": one entered value is changed in a later session, and the front page says what that did. */
test("the front page tells what a change did to a calculated number, and why", async ({ page, request }) => {
  const { project, firstViewId } = await (
    await createProjectWithViews(request, {
      name: `Front page ${Date.now()}`,
      projectType: "instance",
      views: [
        {
          name: "Tank",
          nodes: [
            {
              id: "tank",
              type: "part",
              position: { x: 80, y: 40 },
              data: {
                label: "Tank",
                type: "Part",
                attributes: [
                  { id: "v", name: "volume", type: "number", value: "100", unit: "m³" },
                  { id: "f", name: "filled mass", type: "derived", formula: "[volume] * 2", unit: "t" },
                ],
              },
            },
          ],
          edges: [],
        },
      ],
    })
  ).json();
  expect((await request.post(`/api/projects/${project.id}/timeline/sessions`, { data: { name: "Workshop" } })).ok()).toBe(true);
  const flow = await (await request.get(`/api/views/${firstViewId}/flow`)).json();
  flow.nodes[0].data.attributes[0].value = "150";
  expect((await request.post(`/api/views/${firstViewId}/sync`, { data: { nodes: flow.nodes, edges: flow.edges } })).ok()).toBe(true);

  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await page.getByTestId("button-open-news").click();
  const lead = page.getByTestId("story-lead");
  await expect(lead.getByRole("heading", { level: 2 })).toHaveText("Filled mass up 50 %, to 300 t");
  await expect(lead.getByTestId("list-causes")).toContainText("volume of Tank: 100 → 150 m³");
  await expect(lead.getByTestId("list-causes")).toContainText("+100");
  await expect(page.getByTestId("news-mark").first()).toHaveText("filled mass 200 → 300 t");
  // Looking back to the beginning, the whole model is new.
  await page.getByTestId("select-edition").selectOption({ index: 1 });
  await expect(page.getByTestId("notices-model")).toContainText("Tank (Part) is new");
});
