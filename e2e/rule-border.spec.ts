import { expect, test, type Page } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";

// The border of an element says what its rules say now, whether or not the pointer has been over it (#669).

const number = (id: string, name: string, value: number) => ({ id, name, type: "number", value: String(value), unit: "" });
const bus = (id: string, name: string, seats: number, x: number) => ({
  id,
  type: "part",
  position: { x, y: 200 },
  data: { label: name, type: "Object", attributes: [number(`${id}-s`, "seats", seats), number(`${id}-b`, "on board", 46)] },
});
/** As the browser gives the 82% red of a broken rule (withAlpha). */
const RED = "color(srgb 0.937255 0.266667 0.266667 / 0.82)";
const borderOf = (page: Page, name: string) =>
  page.locator(".react-flow__node", { hasText: name }).getByTestId("element-card").evaluate((card) => getComputedStyle(card).borderTopColor);

test("a broken rule colours the border without the pointer, and a rule that is kept again takes it away (#669)", async ({ page, request }) => {
  const rule = { id: "r", name: "Too full", enabled: true, targetType: "all", expression: "[on board] > [seats]", outcome: { kind: "issue", severity: "error" } };
  const created = await createProjectWithViews(request, {
    name: "Buses",
    projectType: "instance",
    views: [{ name: "Day out", nodes: [bus("a", "Bus A", 52, 0), bus("b", "Bus B", 52, 400)], edges: [] }],
  });
  const { project, firstViewId } = await created.json();
  expect((await request.patch(`/api/views/${firstViewId}`, { data: { modelRules: [rule] } })).ok()).toBe(true);
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
  const usual = await borderOf(page, "Bus B");
  expect(await borderOf(page, "Bus A")).toBe(usual);

  const seats = async (value: string) => {
    await page.getByTestId("button-toolbar-table").click();
    await page.locator('[data-element-name="Bus A"]').getByLabel("seats").fill(value);
    await page.getByTestId("button-toolbar-graph").click();
    await page.mouse.move(5, 5);
  };
  await seats("40");
  await expect.poll(() => borderOf(page, "Bus A")).toBe(RED);
  expect(await borderOf(page, "Bus B")).toBe(usual);

  // The pointer passes over both, and the value is undone in the diagram: nothing of the red is left.
  for (const name of ["Bus A", "Bus B"]) await page.locator(".react-flow__node", { hasText: name }).getByTestId("element-label").hover();
  await page.mouse.move(5, 5);
  await expect.poll(() => borderOf(page, "Bus A")).toBe(RED);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => borderOf(page, "Bus A")).toBe(usual);
  expect(await borderOf(page, "Bus B")).toBe(usual);
});
