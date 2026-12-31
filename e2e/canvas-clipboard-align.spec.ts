import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";

// Copy and paste of elements (Ctrl+C, Ctrl+V), the Align menu of the canvas
// toolbar, and the screenshot dialog's Copy button. Each test checks what was
// saved, not only what the canvas shows.

type SavedNode = {
  id: string;
  position: { x: number; y: number };
  parentId: string | null;
  data: { label: string; type?: string; attributes?: Array<{ name: string; value: string; unit?: string }> };
};

const savedNodes = async (request: APIRequestContext, viewId: number): Promise<SavedNode[]> =>
  (await (await request.get(`/api/views/${viewId}/flow`)).json()).nodes;

const card = (page: Page, label: string) =>
  page.locator(".react-flow__node").filter({ has: page.getByText(label, { exact: true }) });

/** Waits until the first fit-to-view has finished, so clicks land where they aim. */
async function waitForCanvasToSettle(page: Page) {
  const first = page.locator(".react-flow__node").first();
  await expect(first).toBeVisible();
  let previous = "";
  await expect
    .poll(async () => {
      const box = JSON.stringify(await first.boundingBox());
      const settled = box === previous;
      previous = box;
      return settled;
    }, { intervals: [150] })
    .toBe(true);
}

async function save(page: Page) {
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByTestId("diagram-save-status")).toHaveText("All changes saved");
}

test("Ctrl+C and Ctrl+V copy the selected elements with their values, beside the originals", async ({ page, request }) => {
  const created = await createProjectWithViews(request, {
    name: "Clipboard",
    projectType: "instance",
    views: [
      {
        name: "Main",
        nodes: [
          {
            id: "pump",
            type: "part",
            position: { x: 100, y: 100 },
            data: {
              label: "Pump",
              type: "Object",
              attributes: [{ id: "flow", name: "flow", type: "number", value: "12", unit: "l/s" }],
            },
          },
          { id: "valve", type: "part", position: { x: 500, y: 100 }, data: { label: "Valve", type: "Object", attributes: [] } },
        ],
        edges: [],
      },
    ],
  });
  const { project, firstViewId } = await created.json();
  const before = await savedNodes(request, firstViewId);
  const pump = before.find((node) => node.data.label === "Pump")!;

  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await waitForCanvasToSettle(page);

  // Nothing selected: Ctrl+V with an empty clipboard adds nothing.
  await page.keyboard.press("ControlOrMeta+v");
  await expect(page.locator(".react-flow__node")).toHaveCount(2);

  await card(page, "Pump").click();
  await page.keyboard.press("ControlOrMeta+c");
  await page.keyboard.press("ControlOrMeta+v");

  const copy = card(page, "Pump (copy)");
  await expect(copy).toBeVisible();
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
  // The copy is the selection now, the original is not.
  await expect(copy).toHaveClass(/selected/);
  await expect(card(page, "Pump")).not.toHaveClass(/selected/);

  await save(page);
  const after = await savedNodes(request, firstViewId);
  expect(after).toHaveLength(3);
  const saved = after.find((node) => node.data.label === "Pump (copy)")!;
  // A new element, not a second card of the same one.
  expect(saved.id).not.toBe(pump.id);
  expect(saved.data.type).toBe("Object");
  expect(saved.data.attributes).toEqual([expect.objectContaining({ name: "flow", value: "12", unit: "l/s" })]);
  // Placed a little below and right of the original, which stays where it was.
  expect(saved.position).toEqual({ x: pump.position.x + 40, y: pump.position.y + 40 });
  expect(after.find((node) => node.id === pump.id)!.position).toEqual(pump.position);
  expect(after.find((node) => node.id === pump.id)!.data.label).toBe("Pump");

  // Pasting again makes a second copy from the same clipboard, beside the first and not on it (#506).
  await page.keyboard.press("ControlOrMeta+v");
  await expect(page.locator(".react-flow__node")).toHaveCount(4);
  await page.keyboard.press("ControlOrMeta+v");
  await expect(page.locator(".react-flow__node")).toHaveCount(5);
  await save(page);
  const steps = (await savedNodes(request, firstViewId))
    .filter((node) => node.data.label === "Pump (copy)")
    .map((node) => [node.position.x - pump.position.x, node.position.y - pump.position.y])
    .sort((a, b) => a[0] - b[0]);
  expect(steps).toEqual([[40, 40], [80, 80], [120, 120]]);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.locator(".react-flow__node")).toHaveCount(4);
  // Undo takes the last paste back.
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
});

test("pasting a container with its contents nests the copied contents in the copied container", async ({ page, request }) => {
  const created = await createProjectWithViews(request, {
    name: "Clipboard nesting",
    projectType: "instance",
    views: [
      {
        name: "Main",
        nodes: [
          {
            id: "plant",
            type: "part",
            position: { x: 100, y: 100 },
            style: { width: 420, height: 260 },
            data: { label: "Plant", type: "Object", attributes: [], _nodeStyle: { width: 420, height: 260 } },
          },
          { id: "tank", type: "part", parentId: "plant", position: { x: 40, y: 80 }, data: { label: "Tank", type: "Object", attributes: [] } },
          { id: "boiler", type: "part", parentId: "plant", position: { x: 220, y: 80 }, data: { label: "Boiler", type: "Object", attributes: [] } },
        ],
        edges: [],
      },
    ],
  });
  const { project, firstViewId } = await created.json();
  const before = await savedNodes(request, firstViewId);
  const plant = before.find((node) => node.data.label === "Plant")!;

  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await waitForCanvasToSettle(page);

  // The container and one of its contents.
  // (Its top left corner: the contents cover most of it.)
  await card(page, "Plant").first().click({ position: { x: 8, y: 8 } });
  await card(page, "Tank").click({ modifiers: ["ControlOrMeta"] });
  await expect(page.locator(".react-flow__node.selected")).toHaveCount(2);
  await page.keyboard.press("ControlOrMeta+c");
  await page.keyboard.press("ControlOrMeta+v");
  await expect(page.locator(".react-flow__node")).toHaveCount(5);
  await save(page);

  const after = await savedNodes(request, firstViewId);
  const plantCopy = after.find((node) => node.data.label === "Plant (copy)")!;
  const tankCopy = after.find((node) => node.data.label === "Tank (copy)")!;
  // The copied tank sits in the copied plant, not in the original one.
  expect(tankCopy.parentId).toBe(plantCopy.id);
  expect(plantCopy.parentId).toBeNull();
  expect(plantCopy.position).toEqual({ x: plant.position.x + 40, y: plant.position.y + 40 });
  // The boiler was not selected, so it has no copy; the originals keep their container.
  expect(after.filter((node) => node.data.label.startsWith("Boiler"))).toHaveLength(1);
  expect(after.find((node) => node.data.label === "Tank")!.parentId).toBe(plant.id);
});

test("pasting connected elements keeps the relationships between them (#466)", async ({ page, request }) => {
  const part = (id: string, label: string, x: number) => ({ id, type: "part", position: { x, y: 100 }, data: { label, type: "Object", attributes: [] } });
  const created = await createProjectWithViews(request, {
    name: "Clipboard relationships",
    projectType: "instance",
    views: [
      {
        name: "Main",
        nodes: [part("lens", "Lens", 60), part("glass", "Glass", 360), part("camera", "Camera", 660)],
        edges: [
          {
            id: "made-of",
            source: "lens",
            target: "glass",
            edgeType: "association",
            data: { edgeType: "association", label: "made of", attributes: [{ id: "t", name: "thickness", type: "number", value: "4", unit: "mm" }] },
          },
          { id: "in", source: "glass", target: "camera", edgeType: "association", data: { edgeType: "association", label: "in" } },
        ],
      },
    ],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await waitForCanvasToSettle(page);

  await card(page, "Lens").click();
  await card(page, "Glass").click({ modifiers: ["ControlOrMeta"] });
  await expect(page.locator(".react-flow__node.selected")).toHaveCount(2);
  await page.keyboard.press("ControlOrMeta+c");
  await page.keyboard.press("ControlOrMeta+v");
  await expect(page.locator(".react-flow__edge")).toHaveCount(3);
  await expect(page.getByText("1 relationship was not copied", { exact: true })).toBeVisible();

  // One undo takes elements and relationships back, one redo brings them again.
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.locator(".react-flow__edge")).toHaveCount(2);
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(page.locator(".react-flow__edge")).toHaveCount(3);
  await save(page);

  const flow = await (await request.get(`/api/views/${firstViewId}/flow`)).json();
  const idOf = (label: string) => flow.nodes.find((node: SavedNode) => node.data.label === label).id;
  const madeOf = flow.edges.filter((edge: { data: { label?: string } }) => edge.data.label === "made of");
  expect(madeOf).toHaveLength(2);
  const pasted = madeOf.find((edge: { source: string }) => edge.source === idOf("Lens (copy)"));
  expect(pasted.target).toBe(idOf("Glass (copy)"));
  expect(pasted.data.attributes).toEqual([expect.objectContaining({ name: "thickness", value: "4", unit: "mm" })]);
  expect(pasted.data.copyOf).toBeUndefined();
});

test("Ctrl+D duplicates the selection and leaves the clipboard alone (#507)", async ({ page, request }) => {
  const part = (id: string, label: string, x: number) => ({ id, type: "part", position: { x, y: 100 }, data: { label, type: "Object", attributes: [] } });
  const created = await createProjectWithViews(request, {
    name: "Duplicate",
    projectType: "instance",
    views: [
      {
        name: "Main",
        nodes: [part("lens", "Lens", 60), part("glass", "Glass", 360)],
        edges: [{ id: "made-of", source: "lens", target: "glass", edgeType: "association", data: { edgeType: "association", label: "made of" } }],
      },
    ],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await waitForCanvasToSettle(page);

  // Nothing selected: nothing to duplicate.
  await page.keyboard.press("ControlOrMeta+d");
  await expect(page.locator(".react-flow__node")).toHaveCount(2);

  await card(page, "Glass").click();
  await page.keyboard.press("ControlOrMeta+c");
  await card(page, "Lens").click({ modifiers: ["ControlOrMeta"] });
  await expect(page.locator(".react-flow__node.selected")).toHaveCount(2);
  await page.keyboard.press("ControlOrMeta+d");
  await expect(card(page, "Lens (copy)")).toHaveClass(/selected/);
  await expect(card(page, "Glass (copy)")).toHaveClass(/selected/);
  await expect(page.locator(".react-flow__edge")).toHaveCount(2);

  // The clipboard still holds the glass alone.
  await page.keyboard.press("ControlOrMeta+v");
  await expect(card(page, "Glass (copy)")).toHaveCount(2);
  await expect(card(page, "Lens (copy)")).toHaveCount(1);

  // One undo takes a duplicate back; in an open panel the shortcut does nothing to the diagram.
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
  await card(page, "Lens").dblclick();
  await expect(page.getByTestId("node-attribute-panel")).toBeVisible();
  await page.getByTestId("button-reach").focus();
  await page.keyboard.press("ControlOrMeta+d");
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
});

test("the first drag of the empty canvas says how to select several, once (#507)", async ({ page, request }) => {
  const part = (id: string, label: string, x: number) => ({ id, type: "part", position: { x, y: 100 }, data: { label, type: "Object", attributes: [] } });
  const created = await createProjectWithViews(request, {
    name: "Drag hint",
    projectType: "instance",
    views: [{ name: "Main", nodes: [part("lens", "Lens", 60), part("glass", "Glass", 460)], edges: [] }],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await waitForCanvasToSettle(page);
  const hint = page.getByTestId("hint-select-several");
  const lens = (await card(page, "Lens").boundingBox())!;
  const glass = (await card(page, "Glass").boundingBox())!;
  const drag = async () => {
    await page.mouse.move(lens.x - 20, lens.y - 30);
    await page.mouse.down();
    await page.mouse.move(glass.x + glass.width + 20, glass.y + glass.height + 30, { steps: 8 });
    await page.mouse.up();
  };

  // With Shift it selects, and there is nothing to say.
  await page.keyboard.down("Shift");
  await drag();
  await page.keyboard.up("Shift");
  await expect(page.locator(".react-flow__node.selected")).toHaveCount(2);
  await expect(hint).toBeHidden();
  // Neither for a click on the empty canvas.
  await page.mouse.click(lens.x - 20, lens.y - 30);
  await expect(page.locator(".react-flow__node.selected")).toHaveCount(0);
  await expect(hint).toBeHidden();

  await drag();
  await expect(hint).toContainText("hold Shift and drag a box around them");
  expect((await card(page, "Lens").boundingBox())!.x).toBeGreaterThan(lens.x + 100);
  await hint.getByRole("button", { name: "Close hint" }).click();
  await expect(hint).toBeHidden();

  await page.reload();
  await waitForCanvasToSettle(page);
  await drag();
  await expect.poll(async () => (await card(page, "Lens").boundingBox())!.x).toBeGreaterThan(lens.x + 100);
  await expect(hint).toBeHidden();
});

test("Ctrl+V in a text field pastes text there, not elements", async ({ page, request }) => {
  const created = await createProjectWithViews(request, {
    name: "Clipboard fields",
    projectType: "instance",
    views: [
      {
        name: "Main",
        nodes: [{ id: "pump", type: "part", position: { x: 100, y: 100 }, data: { label: "Pump", type: "Object", attributes: [] } }],
        edges: [],
      },
    ],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await waitForCanvasToSettle(page);

  await card(page, "Pump").click();
  await page.keyboard.press("ControlOrMeta+c");
  await card(page, "Pump").dblclick();
  const label = page.getByTestId("input-node-label");
  await label.focus();
  // The name is selected (#653), and pasting an empty clipboard over it would clear it.
  await page.keyboard.press("End");
  await page.keyboard.press("ControlOrMeta+v");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("node-attribute-panel")).toBeHidden();
  await expect(page.locator(".react-flow__node")).toHaveCount(1);
});

test("Align: layout and center the selected elements; the others stay put", async ({ page, request }) => {
  const created = await createProjectWithViews(request, {
    name: "Align",
    projectType: "instance",
    views: [
      {
        name: "Main",
        // Three elements in a chain (Alpha feeds Bravo feeds Charlie), scattered over the
        // canvas, and one that is not selected. Layout lays the chain out in the direction
        // chosen; elements without relationships between them would go across it instead.
        nodes: [
          { id: "a", type: "part", position: { x: 0, y: 0 }, data: { label: "Alpha", type: "Object", attributes: [] } },
          { id: "b", type: "part", position: { x: 300, y: 260 }, data: { label: "Bravo", type: "Object", attributes: [] } },
          { id: "c", type: "part", position: { x: 700, y: 90 }, data: { label: "Charlie", type: "Object", attributes: [] } },
          { id: "d", type: "part", position: { x: 900, y: 600 }, data: { label: "Delta", type: "Object", attributes: [] } },
        ],
        edges: [
          { id: "ab", source: "a", target: "b", edgeType: "association", data: { edgeType: "association", label: "feeds" } },
          { id: "bc", source: "b", target: "c", edgeType: "association", data: { edgeType: "association", label: "feeds" } },
        ],
      },
    ],
  });
  const { project, firstViewId } = await created.json();
  const original = await savedNodes(request, firstViewId);
  const delta = original.find((node) => node.data.label === "Delta")!;
  const selectedLabels = ["Alpha", "Bravo", "Charlie"];

  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await waitForCanvasToSettle(page);

  const align = page.getByTestId("button-toolbar-align");
  // Nothing selected, or one element, is not enough to align.
  await expect(align).toBeDisabled();
  await card(page, "Alpha").click();
  await expect(align).toBeDisabled();
  await card(page, "Bravo").click({ modifiers: ["ControlOrMeta"] });
  await card(page, "Charlie").click({ modifiers: ["ControlOrMeta"] });
  await expect(align).toBeEnabled();

  // Element sizes as drawn: centring uses them.
  const sizes = Object.fromEntries(
    await Promise.all(
      selectedLabels.map(async (label) => {
        const box = (await card(page, label).boundingBox())!;
        const zoom = await page
          .locator(".react-flow__viewport")
          .evaluate((el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).a);
        return [label, { width: box.width / zoom, height: box.height / zoom }] as const;
      }),
    ),
  );

  const choose = async (item: string) => {
    await align.click();
    await page.getByRole("menuitem", { name: item }).click();
    // Layout runs after its engine has loaded: wait for the change before saving it.
    await expect(page.getByTestId("diagram-save-status")).toHaveText("Unsaved changes");
    await save(page);
    const nodes = await savedNodes(request, firstViewId);
    // The element that was not selected never moves.
    expect(nodes.find((node) => node.id === delta.id)!.position).toEqual(delta.position);
    return selectedLabels.map((label) => ({ label, ...nodes.find((node) => node.data.label === label)!.position }));
  };

  // Center vertical: all centres on one vertical line.
  const vertical = await choose("Center vertical");
  const centresX = vertical.map((node) => node.x + sizes[node.label].width / 2);
  for (const x of centresX) expect(x).toBeCloseTo(centresX[0], 0);
  // ... at the average of where the centres were, and the heights are untouched.
  const expectedX =
    selectedLabels.reduce((sum, label) => {
      const node = original.find((n) => n.data.label === label)!;
      return sum + node.position.x + sizes[label].width / 2;
    }, 0) / selectedLabels.length;
  expect(centresX[0]).toBeCloseTo(expectedX, 0);
  for (const node of vertical) expect(node.y).toBe(original.find((n) => n.data.label === node.label)!.position.y);

  // Center horizontal: all centres on one horizontal line, x as after the last step.
  const horizontal = await choose("Center horizontal");
  const centresY = horizontal.map((node) => node.y + sizes[node.label].height / 2);
  for (const y of centresY) expect(y).toBeCloseTo(centresY[0], 0);
  for (const node of horizontal) expect(node.x).toBeCloseTo(vertical.find((n) => n.label === node.label)!.x, 0);

  // Layout horizontal: side by side in one row, in the chain's order, apart from each other.
  const row = (await choose("Layout horizontal")).sort((a, b) => a.x - b.x);
  expect(row.map((node) => node.label)).toEqual(["Alpha", "Bravo", "Charlie"]);
  for (const node of row) expect(node.y).toBeCloseTo(row[0].y, 0);
  for (let i = 1; i < row.length; i++) {
    expect(row[i].x).toBeGreaterThanOrEqual(row[i - 1].x + sizes[row[i - 1].label].width);
  }

  // Layout vertical: one above the other in one column, in the chain's order.
  const column = (await choose("Layout vertical")).sort((a, b) => a.y - b.y);
  expect(column.map((node) => node.label)).toEqual(["Alpha", "Bravo", "Charlie"]);
  for (const node of column) expect(node.x).toBeCloseTo(column[0].x, 0);
  for (let i = 1; i < column.length; i++) {
    expect(column[i].y).toBeGreaterThanOrEqual(column[i - 1].y + sizes[column[i - 1].label].height);
  }

  // Undo goes back to the row.
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await save(page);
  const undone = await savedNodes(request, firstViewId);
  for (const node of row) {
    expect(undone.find((n) => n.data.label === node.label)!.position).toEqual({ x: node.x, y: node.y });
  }
});

test("the screenshot's Copy button puts a PNG of the diagram on the clipboard", async ({ page, request, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const created = await createProjectWithViews(request, {
    name: "Screenshot",
    projectType: "instance",
    views: [
      {
        name: "Main",
        nodes: [{ id: "pump", type: "part", position: { x: 100, y: 100 }, data: { label: "Pump", type: "Object", attributes: [] } }],
        edges: [],
      },
    ],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await waitForCanvasToSettle(page);

  await page.getByTestId("button-toolbar-screenshot").click();
  const dialog = page.getByRole("dialog", { name: "Diagram Screenshot" });
  const preview = dialog.getByRole("img", { name: "Diagram Screenshot" });
  await expect(preview).toBeVisible();
  const previewSrc = await preview.getAttribute("src");
  expect(previewSrc).toMatch(/^data:image\/png;base64,/);

  await dialog.getByRole("button", { name: "Copy" }).click();
  await expect(page.getByText("Screenshot copied to clipboard.").first()).toBeVisible();

  // The clipboard holds the very image the dialog shows: same size, same pixels
  // (the browser may encode the PNG again, so the bytes are not compared).
  const pixels = async (source: "clipboard" | "preview") =>
    page.evaluate(async (from) => {
      const blob =
        from === "clipboard"
          ? await (await navigator.clipboard.read())[0].getType("image/png")
          : await (await fetch(document.querySelector<HTMLImageElement>('img[alt="Diagram Screenshot"]')!.src)).blob();
      const bitmap = await createImageBitmap(blob);
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext("2d")!;
      context.drawImage(bitmap, 0, 0);
      const data = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
      return { width: bitmap.width, height: bitmap.height, type: blob.type, digest: Array.from(digest).join(",") };
    }, source);
  const copied = await pixels("clipboard");
  const shown = await pixels("preview");
  expect(copied.type).toBe("image/png");
  expect(copied.width).toBeGreaterThan(100);
  expect(copied).toEqual(shown);
});
