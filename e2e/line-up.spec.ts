import { expect, test } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";

/** The experiment "Line them up": elements on an axis, and one dragged along it. */
test("elements line up by a date, and dragging one shows what follows", async ({ page, request }) => {
  const step = (id: string, start: string, x: number) => ({
    id,
    type: "part",
    position: { x, y: 40 },
    data: {
      label: `Step ${id}`,
      type: "Part",
      attributes: [
        { id: "s", name: "start", type: "date", value: start },
        { id: "e", name: "end", type: "derived", formula: "[start] + 10" },
      ],
    },
  });
  const { project, firstViewId } = await (
    await createProjectWithViews(request, {
      name: `Line up ${Date.now()}`,
      projectType: "instance",
      views: [{ name: "Plan", nodes: [step("A", "2026-01-01", 0), step("B", "2026-03-01", 300), step("C", "2026-09-01", 600)], edges: [] }],
    })
  ).json();

  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await page.getByTestId("button-open-line-up").click();
  const stage = page.getByTestId("line-up-stage");
  await expect(stage).toContainText("Plan");
  await page.getByTestId("select-axis").selectOption("start|");
  await expect(stage).toHaveAttribute("data-flying", "false");
  await expect(stage).toContainText("Step A");
  const disc = page.locator('[data-testid="line-up-element"][data-name="Step A"]');
  await expect(async () => {
    const [a, c] = await Promise.all([disc.boundingBox(), page.locator('[data-testid="line-up-element"][data-name="Step C"]').boundingBox()]);
    expect(c!.x - a!.x).toBeGreaterThan(200);
  }).toPass();

  const box = (await disc.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByTestId("section-changes")).toContainText("start of Step A: 2026-01-01 →");
  await expect(page.getByTestId("list-effects")).toContainText("end of Step A: 2026-01-11 →");
  await page.getByTestId("button-put-back").click();
  await expect(page.getByTestId("section-changes")).toHaveCount(0);
});
