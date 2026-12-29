import { expect, test } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";

/** The experiment "Guess first": a guess, the model's number, and what would have to be true for the guess. */
test("a guess is held against the model and says what would make it right", async ({ page, request }) => {
  const { project, firstViewId } = await (
    await createProjectWithViews(request, {
      name: `Guess first ${Date.now()}`,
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
                  { id: "v", name: "volume", type: "number", value: "90", unit: "m³" },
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

  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await page.getByTestId("button-open-guess-first").click();
  await expect(page.getByTestId("text-question")).toHaveText("filled mass of Tank");
  await expect(page.getByTestId("page-guess-first")).not.toContainText("180");
  await page.getByTestId("input-guess").fill("120");
  await page.getByTestId("button-guess").click();
  await expect(page.getByTestId("text-model-says")).toHaveText("The model: 180 t");
  const way = page.getByTestId("button-way");
  await expect(way).toHaveCount(1);
  await expect(way).toContainText("90 → 60 m³");
  await way.click();
  await page.getByTestId("button-next").click();
  await expect(page.getByTestId("list-to-check")).toContainText("volume of Tank: 90 → 60 m³?");
});
