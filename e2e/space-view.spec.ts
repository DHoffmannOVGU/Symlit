import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";

// The 3D view draws with WebGL. A headless browser has no graphics card: these switches make it draw in software.
test.use({
  launchOptions: {
    ...(process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {}),
    args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
  },
});

test("the 3D view shows a model above its metamodel, an element's connections, heights and the tower", async ({ page, request }) => {
  const id = randomUUID().slice(0, 8);
  const power = (value: string) => ({ id: `power-${id}`, name: "power", type: "number", value, unit: "kW" });

  const metamodel = await (await request.post("/api/projects", { data: { name: `Plant types ${id}`, projectType: "metamodel" } })).json();
  const types = await (await request.post(`/api/projects/${metamodel.id}/views`, { data: { name: "Types" } })).json();
  const pumpType = { id: `pump-type-${id}`, type: "partdef", position: { x: 0, y: 0 }, data: { label: "Pump", attributes: [power("")] } };
  expect((await request.post(`/api/views/${types.id}/sync`, { data: { nodes: [pumpType], edges: [] } })).ok()).toBe(true);

  const model = await (await request.post("/api/projects", { data: { name: `Plant ${id}`, projectType: "instance" } })).json();
  await request.patch(`/api/projects/${model.id}`, { data: { referencedMetamodels: [metamodel.id] } });
  const process = await (await request.post(`/api/projects/${model.id}/views`, { data: { name: "Process" } })).json();
  const overview = await (await request.post(`/api/projects/${model.id}/views`, { data: { name: "Overview" } })).json();
  const pump = (name: string, x: number, kilowatts: string) => ({
    id: `${name.toLowerCase().replace(" ", "-")}-${id}`,
    type: "part",
    position: { x, y: 0 },
    data: { label: name, type: "Pump", typeId: `mm:${metamodel.id}:${pumpType.id}`, inheritStyle: true, attributes: [power(kilowatts)] },
  });
  const feed = pump("Feed pump", 0, "30");
  const dosing = pump("Dosing pump", 420, "10");
  const feeds = { id: `feeds-${id}`, source: feed.id, target: dosing.id, sourceHandle: "right", targetHandle: "left", data: { label: "feeds" } };
  expect((await request.post(`/api/views/${process.id}/sync`, { data: { nodes: [feed, dosing], edges: [feeds] } })).ok()).toBe(true);
  // The feed pump is shown in the second diagram too.
  expect((await request.post(`/api/views/${overview.id}/nodes/${feed.id}/insert`, { data: { position: { x: 0, y: 0 } } })).ok()).toBe(true);

  await page.goto(`/project/${model.id}/view/${process.id}`);
  await page.getByTestId("button-toolbar-3d").click();
  await expect(page).toHaveURL(new RegExp(`/project/${model.id}/3d\\?from=${process.id}$`));

  // Two layers: the model's two diagrams on top, the metamodel's diagram below.
  const summary = page.getByTestId("space-summary");
  await expect(summary).toContainText("2 layers · 3 diagrams", { timeout: 20_000 });
  await expect(summary).toContainText("2 elements · 1 type · 1 relationship");
  await expect(page.getByTestId("space-sheet-label")).toHaveText(["Process", "Overview", "Types"], { timeout: 20_000 });
  await expect(page.getByTestId("space-floor-label")).toHaveText([new RegExp(`Model\\s*Plant ${id}`, "i"), new RegExp(`Metamodel\\s*Plant types ${id}`, "i")]);

  // Clicking an element where the scene draws it shows what it is and where else it is shown.
  const point = await page.evaluate((key) => {
    const scene = (window as unknown as { __symlitSpace: { elementOnScreen(key: string): { x: number; y: number } } }).__symlitSpace;
    const at = scene.elementOnScreen(key);
    const canvas = document.querySelector('[data-testid="space-canvas"]')!.getBoundingClientRect();
    return { x: canvas.left + at.x, y: canvas.top + at.y };
  }, `${process.id}:${feed.id}`);
  await page.mouse.click(point.x, point.y);
  const selected = page.getByTestId("space-selected");
  await expect(selected).toContainText("Feed pump");
  await expect(selected).toContainText("Is a");
  await expect(selected.getByRole("button", { name: /Pump\s*in Plant types/ })).toBeVisible();
  await expect(selected.getByRole("button", { name: "Overview", exact: true })).toBeVisible();
  await expect(selected).toContainText("30 kW");

  // From the element to its type, one layer down.
  await selected.getByRole("button", { name: /Pump\s*in Plant types/ }).click();
  await expect(selected).toContainText("2 elements of this type in the layers above.");
  await page.keyboard.press("Escape");
  await expect(selected).toHaveCount(0);

  // Heights show a number attribute; the tower gives every diagram a floor.
  await page.getByTestId("button-space-height").click();
  await page.getByRole("menuitem", { name: /power/ }).click();
  await expect(summary).toContainText("Height: power, tallest 30 kW");
  await page.getByTestId("button-space-tower").click();
  await expect(summary).toContainText("Tower · 3 diagrams");

  // Back to the diagram the view was opened from.
  await page.getByTestId("button-space-diagram").click();
  await expect(page).toHaveURL(new RegExp(`/project/${model.id}/view/${process.id}$`));
  await expect(page.locator(".react-flow__node")).toHaveCount(2);

  // A diagram's name is written on its sheet where it is large enough to read; the name tag that stands in
  // for it from further away steps aside then. Double-clicking the name opens that diagram.
  await page.goto(`/project/${model.id}/3d`);
  // The view opens the way it was left: as the tower, where every name tag stays.
  await page.getByTestId("button-space-layers").click();
  await expect(summary).toContainText("2 layers · 3 diagrams");
  const written = async () =>
    page.evaluate((viewId) => {
      const scene = (window as unknown as { __symlitSpace?: { titleOnScreen(viewId: number): { x: number; y: number } | null } }).__symlitSpace;
      const at = scene?.titleOnScreen(viewId);
      const canvas = document.querySelector('[data-testid="space-canvas"]')?.getBoundingClientRect();
      return at && canvas ? { x: canvas.left + at.x, y: canvas.top + at.y } : null;
    }, overview.id);
  await expect.poll(written, { timeout: 20_000 }).not.toBeNull();
  await expect(page.getByTestId("space-sheet-label").nth(1)).toBeHidden();
  const name = (await written())!;
  await page.mouse.dblclick(name.x, name.y);
  await expect(page).toHaveURL(new RegExp(`/project/${model.id}/view/${overview.id}$`));
  await expect(page.locator(".react-flow__node")).toHaveCount(1);
});
