import { expect, test, type Page } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";

// A diagram's own settings from the interface (rename, description, delete), and
// the screens shown when something fails: the error screen with Reload,
// "Workspace unavailable" with Try again, and "Try again" after a diagram
// could not be loaded. Each failure is made by the test, then taken away, so the
// way back is checked too.

async function twoDiagrams(request: Parameters<typeof createProjectWithViews>[0], name: string) {
  const created = await createProjectWithViews(request, {
    name,
    projectType: "instance",
    views: [
      {
        name: "Main",
        nodes: [{ id: "pump", type: "part", position: { x: 100, y: 100 }, data: { label: "Pump", type: "Object", attributes: [] } }],
        edges: [],
      },
      {
        name: "Spare parts",
        nodes: [{ id: "seal", type: "part", position: { x: 100, y: 100 }, data: { label: "Seal", type: "Object", attributes: [] } }],
        edges: [],
      },
    ],
  });
  const { project, firstViewId } = await created.json();
  const views: Array<{ id: number; name: string; description: string | null }> = await (
    await request.get(`/api/projects/${project.id}/views`)
  ).json();
  return { project, mainId: firstViewId as number, spareId: views.find((view) => view.name === "Spare parts")!.id };
}

async function openDiagramSettings(page: Page, viewId: number) {
  // The sidebar's Diagrams tab; the settings button shows when the pointer is on the diagram's row.
  await page.getByRole("tab", { name: "Diagrams" }).click();
  await page.getByTestId(`button-toggle-view-elements-${viewId}`).locator("..").hover();
  await page.getByTestId(`button-configure-view-${viewId}`).click();
  await expect(page.getByTestId("input-view-name")).toBeVisible();
}

test("a diagram is renamed and described from its settings; an empty name is refused", async ({ page, request }) => {
  const { project, mainId } = await twoDiagrams(request, "Diagram settings");
  await page.goto(`/project/${project.id}/view/${mainId}`);
  await expect(page.locator(".react-flow__node")).toHaveCount(1);

  await openDiagramSettings(page, mainId);
  await expect(page.getByTestId("input-view-name")).toHaveValue("Main");

  // An empty name is not saved.
  await page.getByTestId("input-view-name").fill("");
  await page.getByTestId("button-save-view-changes").click();
  await expect(page.getByText("Name is required")).toBeVisible();
  expect((await (await request.get(`/api/views/${mainId}`)).json()).name).toBe("Main");

  await page.getByTestId("input-view-name").fill("Pumping station");
  await page.getByTestId("textarea-view-description").fill("Where the water is lifted");
  await page.getByTestId("button-save-view-changes").click();
  await expect(page.getByTestId("input-view-name")).toBeHidden();

  const saved = await (await request.get(`/api/views/${mainId}`)).json();
  expect(saved.name).toBe("Pumping station");
  expect(saved.description).toBe("Where the water is lifted");
  // The sidebar shows the new name, and the diagram's content is untouched.
  await expect(page.getByTestId(`button-toggle-view-elements-${mainId}`)).toHaveAttribute("data-view-name", "Pumping station");
  const flow = await (await request.get(`/api/views/${mainId}/flow`)).json();
  expect(flow.nodes.map((node: { data: { label: string } }) => node.data.label)).toEqual(["Pump"]);

  // Opening the settings again shows what was saved.
  await openDiagramSettings(page, mainId);
  await expect(page.getByTestId("input-view-name")).toHaveValue("Pumping station");
  await expect(page.getByTestId("textarea-view-description")).toHaveValue("Where the water is lifted");
  // Cancel keeps it as it is.
  await page.getByTestId("input-view-name").fill("Something else");
  await page.getByTestId("button-cancel-edit-view").click();
  expect((await (await request.get(`/api/views/${mainId}`)).json()).name).toBe("Pumping station");
});

test("deleting a diagram asks first, removes only that diagram and leaves it", async ({ page, request }) => {
  const { project, mainId, spareId } = await twoDiagrams(request, "Diagram delete");
  await page.goto(`/project/${project.id}/view/${mainId}`);
  await expect(page.locator(".react-flow__node")).toHaveCount(1);

  await openDiagramSettings(page, mainId);
  await page.getByTestId("button-delete-view-trigger").click();
  // Cancel in the confirmation keeps the diagram.
  await page.getByTestId("button-cancel-delete-view").click();
  expect((await request.get(`/api/views/${mainId}`)).status()).toBe(200);

  await page.getByTestId("button-delete-view-trigger").click();
  await page.getByTestId("button-confirm-delete-view").click();
  // Leaves the deleted diagram for the project.
  await expect(page).toHaveURL(new RegExp(`/project/${project.id}$`));

  expect((await request.get(`/api/views/${mainId}`)).status()).toBe(404);
  const views: Array<{ id: number }> = await (await request.get(`/api/projects/${project.id}/views`)).json();
  expect(views.map((view) => view.id)).toEqual([spareId]);
  // The other diagram keeps its content.
  const spare = await (await request.get(`/api/views/${spareId}/flow`)).json();
  expect(spare.nodes.map((node: { data: { label: string } }) => node.data.label)).toEqual(["Seal"]);
  await expect(page.getByTestId(`button-toggle-view-elements-${mainId}`)).toHaveCount(0);
  await expect(page.getByTestId(`button-toggle-view-elements-${spareId}`)).toBeVisible();
});

test("deleting another diagram leaves the open one as it is, with its unsaved changes", async ({ page, request }) => {
  const { project, mainId, spareId } = await twoDiagrams(request, "Delete another diagram");
  await page.goto(`/project/${project.id}/view/${mainId}`);
  const cards = page.locator(".react-flow__node");
  await cards.filter({ hasText: "Pump" }).click();
  await page.keyboard.press("ControlOrMeta+c");
  await page.keyboard.press("ControlOrMeta+v");
  await expect(cards).toHaveCount(2);
  await expect(page.getByTestId("diagram-save-status")).toHaveText("Unsaved changes");

  await openDiagramSettings(page, spareId);
  await page.getByTestId("button-delete-view-trigger").click();
  await page.getByTestId("button-confirm-delete-view").click();
  await expect(page.getByTestId(`button-toggle-view-elements-${spareId}`)).toHaveCount(0);
  expect((await request.get(`/api/views/${spareId}`)).status()).toBe(404);

  await expect(page).toHaveURL(new RegExp(`/project/${project.id}/view/${mainId}$`));
  await expect(cards).toHaveCount(2);
  await expect(page.getByTestId("diagram-save-status")).toHaveText("Unsaved changes");

  // They can still be saved.
  await page.getByTestId("button-save-diagram-header").click();
  await expect(page.getByTestId("diagram-save-status")).toHaveText("All changes saved");
  const flow = await (await request.get(`/api/views/${mainId}/flow`)).json();
  expect(flow.nodes).toHaveLength(2);
});

test("an error while showing a page gives the error screen; Reload shows the page again", async ({ page, request }) => {
  const { project, mainId } = await twoDiagrams(request, "Error screen");
  // A label the editor cannot handle (an object instead of text) makes the page fail to render.
  let broken = true;
  await page.route(`**/api/views/${mainId}/flow`, async (route) => {
    if (!broken || route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    const flow = await response.json();
    flow.nodes[0].data.label = { text: "Pump" };
    await route.fulfill({ response, json: flow });
  });
  page.on("pageerror", () => {}); // The failure is expected.

  await page.goto(`/project/${project.id}/view/${mainId}`);
  const screen = page.getByRole("alert").filter({ hasText: "This page could not be shown" });
  await expect(screen).toBeVisible();
  await expect(page.getByTestId("text-error-details")).toContainText("label");
  await expect(page.locator(".react-flow__node")).toHaveCount(0);

  broken = false;
  await page.getByTestId("button-error-reload").click();
  await expect(screen).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`/project/${project.id}/view/${mainId}$`));
  await expect(page.locator(".react-flow__node", { hasText: "Pump" })).toBeVisible();
});

test("an unreachable server gives 'Workspace unavailable'; Try again opens the workspace", async ({ page, request }) => {
  const { project } = await twoDiagrams(request, "Workspace unavailable");
  let reachable = false;
  let attempts = 0;
  await page.route("**/api/auth/me", async (route) => {
    attempts += 1;
    if (reachable) return route.fallback();
    await route.fulfill({ status: 503, body: "down" });
  });

  await page.goto("/projects");
  await expect(page.getByRole("heading", { name: "Workspace unavailable" })).toBeVisible();
  await expect(page.getByText("Diagram settings")).toHaveCount(0);
  const failedAttempts = attempts;

  // Still down: Try again asks once more and stays on the screen. While it asks (with one retry,
  // a second later) the page is blank; only once the screen is back has the asking ended. Going on
  // earlier let that retry reach the server once it was up, and the second click waited forever.
  await page.getByTestId("button-retry-workspace").click();
  await expect.poll(() => attempts).toBeGreaterThan(failedAttempts);
  await expect(page.getByRole("heading", { name: "Workspace unavailable" })).toBeHidden();
  await expect(page.getByRole("heading", { name: "Workspace unavailable" })).toBeVisible();

  reachable = true;
  await page.getByTestId("button-retry-workspace").click();
  await expect(page.getByRole("heading", { name: "Workspace unavailable" })).toBeHidden();
  await expect(page.getByText(project.name, { exact: true }).first()).toBeVisible();
});

test("a diagram that could not be loaded loads with Try again once the problem is gone", async ({ page, request }) => {
  const { project, mainId } = await twoDiagrams(request, "Diagram load");
  // The first answers carry a position that is not a number.
  let broken = true;
  await page.route(`**/api/views/${mainId}/flow`, async (route) => {
    if (!broken || route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    const flow = await response.json();
    flow.nodes[0].position = { x: "corrupt", y: null };
    await route.fulfill({ response, json: flow });
  });

  await page.goto(`/project/${project.id}/view/${mainId}`);
  await expect(page.getByText("This diagram could not be loaded safely.")).toBeVisible();
  await expect(page.locator(".react-flow__node")).toHaveCount(0);

  // Still broken: Try again shows the same message, nothing was saved.
  await page.getByTestId("button-reload-diagram").click();
  await expect(page.getByText("This diagram could not be loaded safely.")).toBeVisible();

  broken = false;
  await page.getByTestId("button-reload-diagram").click();
  await expect(page.getByText("This diagram could not be loaded safely.")).toBeHidden();
  await expect(page.locator(".react-flow__node", { hasText: "Pump" })).toBeVisible();
  // The stored diagram was never changed.
  const flow = await (await request.get(`/api/views/${mainId}/flow`)).json();
  expect(flow.nodes[0].position).toEqual({ x: 100, y: 100 });
});
