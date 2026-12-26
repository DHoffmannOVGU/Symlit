import { expect, test } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";

/** The experiment "How sure is this number?": a result that rests on one guess, which is then said to be exact. */
test("a guess that is said to be exact takes the doubt out of a result", async ({ page, request }) => {
  const { project, firstViewId } = await (
    await createProjectWithViews(request, {
      name: `How sure ${Date.now()}`,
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
                  { id: "f", name: "filled mass", type: "derived", formula: "[volume] * 1.03", unit: "t" },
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
  await page.getByTestId("button-open-how-sure").click();
  await expect(page.getByTestId("text-how-sure-headline")).toHaveText(/ to .* t$/);
  const ask = page.getByTestId("row-ask");
  await expect(ask).toHaveCount(1);
  await expect(ask).toContainText("volume of Tank: 90 m³");
  await ask.getByRole("button", { name: "exact" }).click();
  await expect(page.getByTestId("list-said")).toContainText("volume of Tank: exact");
  await expect(ask).toHaveCount(0);
});
