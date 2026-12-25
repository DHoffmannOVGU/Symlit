import { expect, test } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";

/** The experiment "Take it away": an element is clicked out of the diagram and the page says what that did. */
test("taking an element away shows what the model loses, and it can be put back", async ({ page, request }) => {
  const part = (id: string, label: string, x: number, attributes: object[]) => ({ id, type: "part", position: { x, y: 40 }, data: { label, type: "Part", attributes } });
  const { project, firstViewId } = await (
    await createProjectWithViews(request, {
      name: `Take it away ${Date.now()}`,
      projectType: "instance",
      views: [
        {
          name: "Cart",
          nodes: [
            part("cart", "Cart", 40, [{ id: "load", name: "load", type: "related", formula: 'sum([mass] of "carries")', unit: "kg" }]),
            part("crate", "Crate", 480, [{ id: "mass", name: "mass", type: "number", value: "60", unit: "kg" }]),
            part("lamp", "Lamp", 900, []),
          ],
          edges: [{ id: "carries", source: "cart", target: "crate", edgeType: "association", data: { label: "carries" } }],
        },
      ],
    })
  ).json();

  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await page.getByTestId("button-open-without").click();
  await expect(page.getByTestId("group-silent")).toContainText("Lamp");
  await page.locator(".react-flow__node", { hasText: "Crate" }).click();
  await expect(page.getByTestId("text-verdict")).toHaveText("Numbers move, and no rule minds.");
  await expect(page.getByTestId("without-mark")).toHaveText(/60 → 0 kg/);
  await page.getByTestId("chip-out").click();
  await expect(page.getByTestId("without-mark")).toHaveCount(0);
  // Nothing was written.
  const flow = await (await request.get(`/api/views/${firstViewId}/flow`)).json();
  expect(flow.nodes).toHaveLength(3);
});
