import { expect, test } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";

/** The experiment "The elements talk": one is told something, and the others say what it does to them. */
test("an element is told something, and the one that hears it speaks up", async ({ page, request }) => {
  const node = (id: string, y: number, label: string, attributes: unknown[]) => ({ id, type: "part", position: { x: 80, y }, data: { label, type: "Part", attributes } });
  const { project, firstViewId } = await (
    await createProjectWithViews(request, {
      name: `Elements talk ${Date.now()}`,
      projectType: "instance",
      views: [
        {
          name: "Pumps",
          nodes: [
            node("line", 40, "Line", [{ id: "t", name: "total flow", type: "related", formula: 'sum([flow] of "has")', unit: "m³/h" }]),
            node("pump", 260, "Pump", [
              { id: "f", name: "flow", type: "number", value: "10", unit: "m³/h" },
              { id: "w", name: "weight", type: "number", value: "80", unit: "kg" },
            ]),
          ],
          edges: [{ id: "e", source: "line", target: "pump", edgeType: "association", data: { label: "has" } }],
        },
      ],
    })
  ).json();

  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await page.getByTestId("button-open-talk").click();
  await expect(page.getByTestId("talk-deaf")).toContainText("weight of Pump");
  await page.locator(".react-flow__node", { hasText: "Pump" }).click();
  await expect(page.getByTestId("text-partner")).toHaveText("Pump");
  await page.getByTestId("input-tell").fill("15");
  await page.getByTestId("button-tell").click();
  await expect(page.getByTestId("talk-speech")).toContainText("heard it from Pump");
  await expect(page.getByTestId("talk-speech")).toContainText("My total flow: 15 m³/h instead of 10");
  await expect(page.locator('[data-testid="talk-bubble"]', { hasText: "total flow 15 m³/h" })).toBeVisible();

  await page.getByTestId("button-ask-heard").click();
  await expect(page.getByTestId("talk-answer")).toContainText("Line asks me for my flow.");
  await page.getByTestId("select-tell").selectOption({ label: "weight" });
  await page.getByTestId("input-tell").fill("90");
  await page.getByTestId("button-tell").click();
  await expect(page.getByTestId("talk-silence").last()).toContainText("no formula and no rule reads this weight");
});
