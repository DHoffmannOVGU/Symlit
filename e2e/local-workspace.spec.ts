import { expect, test } from "@playwright/test";
import { autoLayout } from "./support/auto-layout";

// Full-stack checks against the real local server and its throwaway
// in-memory database: no API mocking.

test("opens straight into the local workspace without a login", async ({ page }) => {
  // The local edition must work offline: no fonts, scripts or APIs from other hosts.
  const external: string[] = [];
  page.on("request", (request) => {
    const { hostname } = new URL(request.url());
    if (!["localhost", "127.0.0.1"].includes(hostname)) external.push(request.url());
  });
  await page.goto("/");
  await expect(page).toHaveURL(/\/projects$/);
  await expect(page.getByTestId("button-new-project")).toBeVisible();
  await expect(page.getByText("Local workspace")).toBeVisible();
  await expect(page).toHaveTitle("Symlit");
  // Greets without the internal login name ("local") or the default display name.
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Good to see you.");
  expect(external).toEqual([]);
});

test("creates a project in the UI and persists it on the server", async ({ page, request }) => {
  const name = `UI project ${Date.now()}`;
  await page.goto("/projects");
  await page.getByTestId("button-new-project").click();
  await page.getByTestId("select-template-blank-instance").click();
  await page.getByTestId("input-project-name").fill(name);
  await page.getByTestId("button-create-project").click();

  await expect
    .poll(async () => {
      const projects = await (await request.get("/api/projects")).json();
      return projects.some((project: { name: string }) => project.name === name);
    })
    .toBe(true);
});

test("renders a diagram saved through the API and keeps it after reload", async ({
  page,
  request,
}) => {
  const me = await (await request.get("/api/auth/me")).json();
  const projectResponse = await request.post("/api/projects", {
    data: { userId: me.user.id, name: "Persisted diagram", projectType: "instance" },
  });
  expect(projectResponse.status()).toBe(201);
  const project = await projectResponse.json();
  const view = await (
    await request.post(`/api/projects/${project.id}/views`, { data: { name: "Context" } })
  ).json();

  const prefix = `e2e-${project.id}`;
  const sync = await request.post(`/api/views/${view.id}/sync`, {
    data: {
      nodes: [
        { id: `${prefix}-a`, type: "part", position: { x: 80, y: 120 }, data: { label: "Battery", type: "Object" } },
        { id: `${prefix}-b`, type: "part", position: { x: 480, y: 120 }, data: { label: "Controller", type: "Object" } },
      ],
      edges: [
        {
          id: `${prefix}-ab`,
          source: `${prefix}-a`,
          target: `${prefix}-b`,
          edgeType: "association",
          sourceHandle: null,
          targetHandle: null,
        },
      ],
    },
  });
  expect(sync.ok()).toBe(true);

  await page.goto(`/project/${project.id}/view/${view.id}`);
  await expect(page.getByTestId("diagram-canvas-region")).toBeVisible();
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
  await expect(page.getByText("Battery", { exact: true })).toBeVisible();
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
  // Opening a diagram with relationships must not mark it as changed.
  await expect(page.getByTestId("button-save-diagram-header")).toBeDisabled();

  await page.reload();
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
});

test("restores the size an element was resized to", async ({ page, request }) => {
  const project = await (
    await request.post("/api/projects", { data: { name: "Sizes", projectType: "instance" } })
  ).json();
  const view = await (
    await request.post(`/api/projects/${project.id}/views`, { data: { name: "Sized" } })
  ).json();
  const id = `sized-${project.id}`;
  await request.post(`/api/views/${view.id}/sync`, {
    data: {
      nodes: [
        {
          id,
          type: "part",
          position: { x: 0, y: 0 },
          data: { label: "Big", type: "Object", _nodeStyle: { width: 420, height: 240 } },
        },
      ],
      edges: [],
    },
  });

  await page.goto(`/project/${project.id}/view/${view.id}`);
  const node = page.locator(`.react-flow__node[data-id="${id}"]`);
  await expect(node).toHaveCSS("width", "420px");
  await expect(node).toHaveCSS("height", "240px");
  // Loading a diagram must not mark it as changed.
  await expect(page.getByTestId("button-save-diagram-header")).toBeDisabled();
});

test("resizing an element by its handle is an unsaved change and is saved", async ({ page, request }) => {
  const project = await (
    await request.post("/api/projects", { data: { name: "Resize", projectType: "instance" } })
  ).json();
  const view = await (
    await request.post(`/api/projects/${project.id}/views`, { data: { name: "Resized" } })
  ).json();
  const id = `resize-${project.id}`;
  await request.post(`/api/views/${view.id}/sync`, {
    data: { nodes: [{ id, type: "part", position: { x: 0, y: 0 }, data: { label: "Box", type: "Object" } }], edges: [] },
  });

  await page.goto(`/project/${project.id}/view/${view.id}`);
  const node = page.locator(`.react-flow__node[data-id="${id}"]`);
  const save = page.getByTestId("button-save-diagram-header");
  await expect(save).toBeDisabled();
  await node.click();
  const before = (await node.boundingBox())!;
  const handle = (await page.locator(".react-flow__resize-control.bottom.right.handle").first().boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + 150, handle.y + 100, { steps: 10 });
  await page.mouse.up();
  const after = (await node.boundingBox())!;
  expect(after.width).toBeGreaterThan(before.width + 50);

  await expect(save).toBeEnabled();
  await save.click();
  await expect(save).toBeDisabled();
  const flow = await (await request.get(`/api/views/${view.id}/flow`)).json();
  const stored = flow.nodes[0].data._nodeStyle as { width: number; height: number };
  expect(stored.width).toBeGreaterThan(before.width + 50);

  await page.reload();
  await expect(node).toHaveCSS("width", `${stored.width}px`);
  await expect(save).toBeDisabled();
});

test("auto layout spreads out overlapping elements and can be undone", async ({ page, request }) => {
  const project = await (
    await request.post("/api/projects", { data: { name: "Layout", projectType: "instance" } })
  ).json();
  const view = await (
    await request.post(`/api/projects/${project.id}/views`, { data: { name: "Tangle" } })
  ).json();
  const id = (name: string) => `${name}-${project.id}`;
  const stacked = (name: string) => ({
    id: id(name),
    type: "part",
    position: { x: 100, y: 100 },
    data: { label: name, type: "Object" },
  });
  const link = (from: string, to: string) => ({
    id: `${from}-${to}-${project.id}`,
    source: id(from),
    target: id(to),
    edgeType: "association",
    sourceHandle: null,
    targetHandle: null,
  });
  await request.post(`/api/views/${view.id}/sync`, {
    data: {
      nodes: [stacked("root"), stacked("left"), stacked("right")],
      edges: [link("root", "left"), link("root", "right")],
    },
  });

  await page.goto(`/project/${project.id}/view/${view.id}`);
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
  const positions = () =>
    page.locator(".react-flow__node").evaluateAll((nodes) =>
      nodes.map((node) => (node as HTMLElement).style.transform).sort(),
    );
  const before = await positions();
  expect(new Set(before).size).toBe(1);

  await autoLayout(page);
  await expect.poll(async () => new Set(await positions()).size).toBe(3);
  await expect(page.getByTestId("button-save-diagram-header")).toBeEnabled();

  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(positions).toEqual(before);
});

test("a saved diagram is still as saved after visiting another diagram", async ({ page, request }) => {
  // The cached copy from before the save used to come back when the diagram
  // was reopened soon after, and the next save then discarded the earlier one.
  const project = await (
    await request.post("/api/projects", { data: { name: "Two diagrams", projectType: "metamodel" } })
  ).json();
  const first = await (await request.post(`/api/projects/${project.id}/views`, { data: { name: "First" } })).json();
  const second = await (await request.post(`/api/projects/${project.id}/views`, { data: { name: "Second" } })).json();

  await page.goto(`/project/${project.id}/view/${first.id}`);
  const cards = page.locator(".react-flow__node");
  await page.getByTestId("button-create-sidebar-partdef").click();
  await expect(cards).toHaveCount(1);
  // After a save the diagram is fetched again. Wait for that copy to arrive:
  // it must not replace the canvas, or the undo history would be gone.
  const fetchedAgain = page.waitForResponse(
    (response) => response.request().method() === "GET" && response.url().endsWith(`/api/views/${first.id}/flow`),
  );
  await page.getByTestId("button-save-diagram-header").click();
  await (await fetchedAgain).finished();
  await expect(page.getByTestId("button-save-diagram-header")).toBeDisabled();
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  // Saving keeps the undo history of the open diagram.
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeEnabled();

  // Leave and come back without reloading the page.
  await page.getByRole("tab", { name: "Diagrams" }).click();
  await page.getByRole("link", { name: "Second" }).click();
  await expect(page).toHaveURL(new RegExp(`/view/${second.id}$`));
  await expect(cards).toHaveCount(0);
  await page.getByRole("link", { name: "First" }).click();
  await expect(page).toHaveURL(new RegExp(`/view/${first.id}$`));
  await expect(cards).toHaveCount(1);

  // A second element and a second save keep the first one.
  await page.getByRole("tab", { name: "Add elements" }).click();
  await page.getByTestId("button-create-sidebar-partdef").click();
  await expect(cards).toHaveCount(2);
  await page.getByTestId("button-save-diagram-header").click();
  await expect(page.getByTestId("button-save-diagram-header")).toBeDisabled();
  const saved = await (await request.get(`/api/views/${first.id}/flow`)).json();
  expect(saved.nodes).toHaveLength(2);
});

test("an element shown in a second diagram is saved there without a conflict", async ({ page, request }) => {
  // Inserting an existing element stores its placement at once. The diagram
  // used to keep the revision it was opened at, and its next save was
  // refused as if someone else had changed it.
  const project = await (
    await request.post("/api/projects", { data: { name: "Shared element", projectType: "metamodel" } })
  ).json();
  const first = await (await request.post(`/api/projects/${project.id}/views`, { data: { name: "First" } })).json();
  const second = await (await request.post(`/api/projects/${project.id}/views`, { data: { name: "Second" } })).json();
  const elementId = `shared-${project.id}`;
  await request.post(`/api/views/${first.id}/sync`, {
    data: { nodes: [{ id: elementId, type: "partdef", position: { x: 0, y: 0 }, data: { label: "Pump", type: "Object" } }], edges: [] },
  });

  await page.goto(`/project/${project.id}/view/${second.id}`);
  await page.getByRole("tab", { name: "Diagrams" }).click();
  await page.locator(`[data-testid^="button-toggle-view-elements-"][data-view-name="First"]`).click();
  const row = page.locator('[data-sidebar="sidebar"] li', { hasText: "Pump" }).last();
  await row.hover();
  await row.getByTestId(`button-insert-node-${elementId}`).click();
  await expect(page.locator(".react-flow__node", { hasText: "Pump" })).toBeVisible();

  await page.getByTestId("button-save-diagram-header").click();
  await expect(page.getByTestId("button-save-diagram-header")).toBeDisabled();
  await expect(page.getByText("This diagram was changed somewhere else")).toHaveCount(0);
  const saved = await (await request.get(`/api/views/${second.id}/flow`)).json();
  expect(saved.nodes.map((node: { id: string }) => node.id)).toEqual([elementId]);
});
