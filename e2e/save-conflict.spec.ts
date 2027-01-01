import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { saveDiagram } from "./support/tutorial";
import { autoLayout } from "./support/auto-layout";

// A diagram that changed elsewhere after it was opened (another tab, or an
// element edited in another diagram) is not overwritten unnoticed: the save
// is refused and the user picks a version.

async function openDiagram(page: Page, request: APIRequestContext, name: string) {
  const project = await (await request.post("/api/projects", { data: { name, projectType: "metamodel" } })).json();
  const view = await (await request.post(`/api/projects/${project.id}/views`, { data: { name: "Types" } })).json();
  const nodes = [
    { id: `a-${project.id}`, type: "partdef", position: { x: 100, y: 100 }, data: { label: "Alpha", attributes: [] } },
    { id: `b-${project.id}`, type: "partdef", position: { x: 500, y: 300 }, data: { label: "Beta", attributes: [] } },
  ];
  await request.post(`/api/views/${view.id}/sync`, { data: { nodes, edges: [] } });
  await page.goto(`/project/${project.id}/view/${view.id}`);
  await expect(page.locator(".react-flow__node")).toHaveCount(2);

  // "Another tab" renames Alpha and saves.
  const renamed = [{ ...nodes[0], data: { ...nodes[0].data, label: "Renamed elsewhere" } }, nodes[1]];
  expect((await request.post(`/api/views/${view.id}/sync`, { data: { nodes: renamed, edges: [] } })).ok()).toBe(true);

  // A local edit, then save.
  await autoLayout(page);
  // The save by itself is refused like any other.
  await expect(page.getByTestId("dialog-save-conflict")).toBeVisible();
  await expect(page.getByTestId("diagram-save-status")).toHaveText("Not saved");
  return { view };
}

const storedLabels = async (request: APIRequestContext, viewId: number) =>
  ((await (await request.get(`/api/views/${viewId}/flow`)).json()).nodes as Array<{ data: { label: string } }>)
    .map((node) => node.data.label)
    .sort();

test("loading the other version shows what was saved elsewhere", async ({ page, request }) => {
  const { view } = await openDiagram(page, request, "Conflict: reload");
  expect(await storedLabels(request, view.id)).toEqual(["Beta", "Renamed elsewhere"]);

  await page.getByTestId("button-conflict-reload").click();
  await expect(page.getByTestId("dialog-save-conflict")).toBeHidden();
  await expect(page.locator(".react-flow__node", { hasText: "Renamed elsewhere" })).toBeVisible();
  await expect(page.getByTestId("diagram-save-status").getByText("All changes saved")).toBeVisible();
});

test("saving my version overwrites, and later saves go through", async ({ page, request }) => {
  const { view } = await openDiagram(page, request, "Conflict: overwrite");

  await page.getByTestId("button-conflict-overwrite").click();
  await expect(page.getByTestId("dialog-save-conflict")).toBeHidden();
  await expect(page.getByTestId("diagram-save-status").getByText("All changes saved")).toBeVisible();
  expect(await storedLabels(request, view.id)).toEqual(["Alpha", "Beta"]);

  // Undo still works after a save (the canvas is not reloaded), and the next save is no conflict.
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await saveDiagram(page);
  await expect(page.getByTestId("dialog-save-conflict")).toBeHidden();
});

test("coming back to a tab shows what another one saved, so taking turns asks nothing", async ({ page, request, context }) => {
  const project = await (await request.post("/api/projects", { data: { name: "Conflict: two tabs", projectType: "metamodel" } })).json();
  const view = await (await request.post(`/api/projects/${project.id}/views`, { data: { name: "Types" } })).json();
  const nodes = ["Alpha", "Beta"].map((label, index) => ({
    id: `${label}-${project.id}`, type: "partdef", position: { x: index * 400, y: 100 }, data: { label, attributes: [] },
  }));
  await request.post(`/api/views/${view.id}/sync`, { data: { nodes, edges: [] } });
  const other = await context.newPage();
  for (const tab of [page, other]) {
    await tab.goto(`/project/${project.id}/view/${view.id}`);
    await expect(tab.locator(".react-flow__node")).toHaveCount(2);
  }
  const turn = async (tab: Page, from: string, to: string) => {
    // A test browser keeps every tab visible and focused; this is what a person's tells the page.
    await tab.bringToFront();
    await tab.evaluate(() => window.dispatchEvent(new Event("focus")));
    const card = tab.locator(".react-flow__node", { hasText: from });
    await expect(card).toBeVisible();
    await card.click();
    await tab.keyboard.press("F2");
    await tab.getByTestId("input-rename-element").fill(to);
    await tab.keyboard.press("Enter");
    await expect(tab.getByTestId("diagram-save-status")).toHaveText("Saving…");
    await expect(tab.getByTestId("diagram-save-status")).toHaveText("All changes saved");
  };
  await turn(page, "Alpha", "Alpha 1");
  await turn(other, "Alpha 1", "Alpha 2");
  await turn(page, "Alpha 2", "Alpha 3");
  await turn(other, "Alpha 3", "Alpha 4");
  for (const tab of [page, other]) await expect(tab.getByTestId("dialog-save-conflict")).toHaveCount(0);
  expect(await storedLabels(request, view.id)).toEqual(["Alpha 4", "Beta"]);
});
