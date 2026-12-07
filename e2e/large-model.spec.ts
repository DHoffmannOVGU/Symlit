import { expect, test } from "@playwright/test";
import { largeModelFile } from "../shared/perf/large-model";

// A model with 1000 elements, 1700 relationships, formulas and rules opens
// as an overview (plain boxes, relationships as lines), renders only what is
// in view once zoomed in, and an element can be moved and saved. Timings are attached to the test result; the generous limits
// only catch the editor becoming unusable again (before the large-model
// work, a diagram like this took about 8 s to open and 0.2 s per drag step
// for half the size). Measure: `npx tsx script/perf-large-model.ts` (server)
// and this spec's annotations (browser).

test("a diagram with 1000 elements opens as an overview, zooms in and saves a moved element", async ({ page, request }) => {
  test.setTimeout(180_000);
  const imported = await request.post("/api/projects/import", { data: largeModelFile({ elements: 1000 }) });
  expect(imported.ok()).toBe(true);
  const { project, firstViewId } = await imported.json();
  const stored = await (await request.get(`/api/views/${firstViewId}/flow`)).json();
  const originalX = (nodeId: string) =>
    stored.nodes.find((node: { id: string }) => node.id === nodeId).position.x as number;
  const timing = (type: string, ms: number) => test.info().annotations.push({ type, description: `${Math.round(ms)} ms` });

  let started = Date.now();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  const nodes = page.locator(".react-flow__node");
  await expect(nodes.first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("diagram-save-status")).toHaveText("All changes saved", { timeout: 60_000 });
  timing("open", Date.now() - started);
  expect(Date.now() - started).toBeLessThan(45_000);

  // Fitted into the window the diagram is an overview: every element a plain box, the
  // relationships lines on one canvas, no relationship components.
  const overviewCards = page.getByTestId("element-card-overview");
  await expect(overviewCards).toHaveCount(1000);
  await expect(page.getByTestId("element-card")).toHaveCount(0);
  await expect(page.locator(".react-flow__edge")).toHaveCount(0);
  await expect(page.getByTestId("overview-edges")).toBeVisible();
  const sizeOf = (nodeId: string) =>
    page.evaluate((wanted) => {
      const element = document.querySelector<HTMLElement>(`.react-flow__node[data-id="${wanted}"]`)!;
      return `${element.offsetWidth}x${element.offsetHeight}`;
    }, nodeId);

  const overviewSizes: Record<string, string> = await page.evaluate(() =>
    Object.fromEntries(
      Array.from(document.querySelectorAll<HTMLElement>(".react-flow__node"), (element) => [
        element.dataset.id!,
        `${element.offsetWidth}x${element.offsetHeight}`,
      ]),
    ),
  );

  // An element can be moved in the overview (and moved back with undo).
  const overviewBox = (await nodes.nth(500).boundingBox())!;
  started = Date.now();
  await page.mouse.move(overviewBox.x + overviewBox.width / 2, overviewBox.y + overviewBox.height / 2);
  await page.mouse.down();
  for (let step = 1; step <= 10; step += 1) {
    await page.mouse.move(overviewBox.x + overviewBox.width / 2 + step * 6, overviewBox.y + overviewBox.height / 2 + step * 3);
  }
  await page.mouse.up();
  timing("overview drag 10 steps", Date.now() - started);
  expect(Date.now() - started).toBeLessThan(20_000);
  await expect(page.getByTestId("diagram-save-status")).toHaveText("Unsaved changes");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByTestId("diagram-save-status")).toHaveText("All changes saved");
  await page.locator(".react-flow__pane").click({ position: { x: 5, y: 5 } });

  // Zoomed in to working size, only the elements in view are on the page, as full cards
  // of the same size as their plain boxes, with their relationships.
  const zoom = () =>
    page.evaluate(() => new DOMMatrix(getComputedStyle(document.querySelector(".react-flow__viewport")!).transform).a);
  for (let step = 0; step < 30 && (await zoom()) < 0.9; step += 1) {
    await page.locator(".react-flow__controls-zoomin").click();
  }
  await expect.poll(async () => nodes.count()).toBeLessThan(200);
  await expect(overviewCards).toHaveCount(0);
  await expect(page.getByTestId("overview-edges")).toHaveCount(0);
  expect(await page.getByTestId("element-card").count()).toBeGreaterThan(0);
  expect(await page.locator(".react-flow__edge").count()).toBeGreaterThan(0);

  // Moving one element is quick and counts as a change; saving keeps it.
  // An element well inside the canvas (some rendered ones lie just outside the view).
  const pane = (await page.locator(".react-flow__pane").boundingBox())!;
  let id: string | null = null;
  let box: { x: number; y: number; width: number; height: number } | null = null;
  for (const candidate of await nodes.all()) {
    const candidateBox = await candidate.boundingBox();
    if (!candidateBox) continue;
    const x = candidateBox.x + candidateBox.width / 2;
    const y = candidateBox.y + candidateBox.height / 2;
    if (x > pane.x + pane.width * 0.25 && x < pane.x + pane.width * 0.75 && y > pane.y + pane.height * 0.25 && y < pane.y + pane.height * 0.75) {
      id = await candidate.getAttribute("data-id");
      box = candidateBox;
      break;
    }
  }
  expect(id).toBeTruthy();
  box = box!;
  expect(await sizeOf(id!)).toBe(overviewSizes[id!]);
  started = Date.now();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  for (let step = 1; step <= 10; step += 1) await page.mouse.move(box.x + box.width / 2 + step * 12, box.y + box.height / 2);
  await page.mouse.up();
  timing("drag 10 steps", Date.now() - started);
  expect(Date.now() - started).toBeLessThan(20_000);
  await expect(page.getByTestId("diagram-save-status")).toHaveText("Unsaved changes");

  started = Date.now();
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByTestId("diagram-save-status")).toHaveText("All changes saved", { timeout: 60_000 });
  timing("save", Date.now() - started);
  const saved = await (await request.get(`/api/views/${firstViewId}/flow`)).json();
  expect(saved.nodes).toHaveLength(1000);
  const moved = saved.nodes.find((node: { id: string }) => node.id === id);
  expect(moved.position.x).toBeGreaterThan(originalX(id!) + 50);
});
