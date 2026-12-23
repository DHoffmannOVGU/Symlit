import { expect, test } from "@playwright/test";

// Full-stack checks of canvas interactions that run through the diagram store:
// creating an element by dragging a relationship onto empty canvas, Auto Layout, undo,
// the element panel, and table mode.

test("drag a relationship onto empty canvas, create the element, undo, and edit in the panel", async ({ page, request }) => {
  const project = await (
    await request.post("/api/projects", { data: { name: "Canvas editing", projectType: "metamodel" } })
  ).json();
  const view = await (await request.post(`/api/projects/${project.id}/views`, { data: { name: "Types" } })).json();
  const startId = `start-${project.id}`;
  await request.post(`/api/views/${view.id}/sync`, {
    data: {
      nodes: [{ id: startId, type: "partdef", position: { x: 100, y: 100 }, data: { label: "Start", attributes: [] } }],
      edges: [],
    },
  });

  await page.goto(`/project/${project.id}/view/${view.id}`);
  const start = page.locator(`.react-flow__node[data-id="${startId}"]`);
  await expect(start).toBeVisible();

  // Wait for the initial fit-to-view to finish before measuring the handle.
  let previous = "";
  await expect
    .poll(async () => {
      const box = JSON.stringify(await start.boundingBox());
      const settled = box === previous;
      previous = box;
      return settled;
    }, { intervals: [150] })
    .toBe(true);

  const handle = (await start.locator('.react-flow__handle[data-handlepos="right"]').boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(950, 600, { steps: 10 });
  // The menu only opens once the pointer rests briefly on the canvas.
  await page.waitForTimeout(400);
  await page.mouse.up();

  await expect(page.getByText("Create node", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /\(default\)/ }).click();
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);

  // Auto Layout (its engine loads on first use) moves the elements; undo restores them.
  const positions = () =>
    page.locator(".react-flow__node").evaluateAll((els) => els.map((el) => (el as HTMLElement).style.transform).join("|"));
  const beforeLayout = await positions();
  await page.getByTestId("button-toolbar-auto-layout").click();
  await expect.poll(positions).not.toBe(beforeLayout);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(positions).toBe(beforeLayout);

  // Magic layout draws the relationship in right angles only (no slanted line); undo restores the diagram.
  const slanted = () =>
    page.locator(".react-flow__edge-path").evaluateAll((paths) =>
      paths.some((path) => {
        const numbers = (path.getAttribute("d") ?? "").match(/-?\d+(\.\d+)?/g)!.map(Number);
        const [x1, y1] = numbers;
        const [x2, y2] = numbers.slice(-2);
        const length = (path as SVGPathElement).getTotalLength();
        // A right-angled line is as long as the way round the corner (rounded corners cut a little off).
        return Math.abs(x1 - x2) > 2 && Math.abs(y1 - y2) > 2 && length < (Math.abs(x1 - x2) + Math.abs(y1 - y2)) * 0.9;
      }),
    );
  await page.getByTestId("button-toolbar-magic-layout").click();
  await expect.poll(positions).not.toBe(beforeLayout);
  await expect.poll(slanted).toBe(false);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(positions).toBe(beforeLayout);

  // Undo again removes the new element and its relationship together.
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.locator(".react-flow__node")).toHaveCount(1);
  await expect(page.locator(".react-flow__edge")).toHaveCount(0);

  // Double-click opens the element panel. Escape closes it at once when nothing was changed...
  await start.dblclick();
  await expect(page.getByTestId("input-node-label")).toHaveValue("Start");
  await page.getByTestId("input-node-label").click();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("node-attribute-panel")).toBeHidden();

  // ...and asks when something was (#492): discarded, the name stays as it was.
  await start.dblclick();
  const panel = page.getByTestId("node-attribute-panel");
  await expect(panel).toBeVisible();
  await panel.getByTestId("input-node-label").fill("Discarded name");
  await page.keyboard.press("Escape");
  await page.getByTestId("button-discard-changes").click();
  await expect(panel).toBeHidden();
  await expect(start).toContainText("Start");
  await expect(start).not.toContainText("Discarded name");

  // Save in the panel keeps the new name: it shows on the canvas, and saving the diagram stores it.
  await start.dblclick();
  await expect(panel.getByTestId("input-node-label")).toHaveValue("Start");
  await panel.getByTestId("input-node-label").fill("Renamed start");
  await panel.getByTestId("button-save-attributes").click();
  await expect(panel).toBeHidden();
  await expect(start).toContainText("Renamed start");
  await page.keyboard.press("ControlOrMeta+s");
  await expect
    .poll(async () => {
      const flow = await (await request.get(`/api/views/${view.id}/flow`)).json();
      return flow.nodes.map((node: { data: { label: string } }) => node.data.label);
    })
    .toEqual(["Renamed start"]);

  // Table mode lists the element under its new name, in an editable field.
  await page.getByTestId("button-toolbar-table").click();
  await expect(page.locator('input[value="Renamed start"]')).toBeVisible();
  await expect(page.locator('input[value="Start"], input[value="Discarded name"]')).toHaveCount(0);
});
