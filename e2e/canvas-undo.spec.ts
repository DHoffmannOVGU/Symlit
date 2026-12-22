import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";

// Every edit made by dragging on the canvas is one undo step of its own: moving an end of a
// relationship, moving a straight line sideways, straightening it, resizing an element, and
// showing a relationship of another diagram.

async function openDiagram(page: Page, request: APIRequestContext) {
  const project = await (
    await request.post("/api/projects", { data: { name: "Undo on the canvas", projectType: "metamodel" } })
  ).json();
  const view = await (await request.post(`/api/projects/${project.id}/views`, { data: { name: "Main" } })).json();
  const nodes = [
    { id: `a-${project.id}`, type: "partdef", position: { x: 100, y: 0 }, data: { label: "Alpha", attributes: [] } },
    { id: `b-${project.id}`, type: "partdef", position: { x: 160, y: 400 }, data: { label: "Beta", attributes: [] } },
  ];
  const edges = [
    {
      id: `ab-${project.id}`,
      source: nodes[0].id,
      target: nodes[1].id,
      edgeType: "association",
      sourceHandle: "bottom",
      targetHandle: "top",
      data: { pathType: "straight" },
    },
  ];
  expect((await request.post(`/api/views/${view.id}/sync`, { data: { nodes, edges } })).ok()).toBe(true);
  await page.goto(`/project/${project.id}/view/${view.id}`);
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
  await settled(page.locator(".react-flow__node").first());
  return { project, view, nodes, edges };
}

/** Waits until the initial fit-to-view has finished moving the diagram. */
async function settled(locator: Locator) {
  let last = "";
  await expect
    .poll(async () => {
      const box = JSON.stringify(await locator.boundingBox());
      const still = box === last;
      last = box;
      return still;
    }, { intervals: [150] })
    .toBe(true);
}

const centreOf = async (locator: Locator) => {
  const box = (await locator.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

async function dragBy(page: Page, handle: Locator, dx: number, dy: number) {
  const from = await centreOf(handle);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 8 });
  await page.mouse.up();
}

const undoButton = (page: Page) => page.getByRole("button", { name: "Undo", exact: true });
const redoButton = (page: Page) => page.getByRole("button", { name: "Redo", exact: true });
const linePath = (page: Page) => page.locator(".react-flow__edge-path").first();

async function selectLine(page: Page) {
  const middle = await centreOf(page.locator(".react-flow__edge-path").first());
  await page.mouse.click(middle.x, middle.y);
  await expect(page.locator(".edge-anchor-handle")).toHaveCount(2);
}

for (const [what, edit] of [
  ["moving an end of a relationship", (page: Page) => dragBy(page, page.locator(".edge-anchor-handle").first(), 45, 0)],
  ["moving a straight relationship sideways", (page: Page) => dragBy(page, page.locator(".edge-drag-handle"), 30, 0)],
  ["straightening a relationship", (page: Page) => page.getByTestId("button-toolbar-straighten").click()],
] as const) {
  test(`${what} is one undo step`, async ({ page, request }) => {
    await openDiagram(page, request);
    await selectLine(page);
    const before = (await linePath(page).getAttribute("d"))!;
    await expect(undoButton(page)).toBeDisabled();

    await edit(page);
    await expect(linePath(page)).not.toHaveAttribute("d", before);
    const after = (await linePath(page).getAttribute("d"))!;

    await undoButton(page).click();
    await expect(linePath(page)).toHaveAttribute("d", before);
    await expect(undoButton(page)).toBeDisabled();
    await redoButton(page).click();
    await expect(linePath(page)).toHaveAttribute("d", after);
  });
}

test("pressing a relationship's end without moving it leaves no undo step", async ({ page, request }) => {
  await openDiagram(page, request);
  await selectLine(page);
  await page.locator(".edge-anchor-handle").first().click();
  await expect(undoButton(page)).toBeDisabled();
});

test("resizing an element is one undo step", async ({ page, request }) => {
  await openDiagram(page, request);
  const card = page.locator(".react-flow__node").first();
  await card.click();
  const before = (await card.boundingBox())!;
  await dragBy(page, page.locator(".react-flow__resize-control.bottom.right.handle").first(), 90, 60);
  await expect.poll(async () => (await card.boundingBox())!.width).toBeGreaterThan(before.width + 40);

  await undoButton(page).click();
  await expect.poll(async () => Math.round((await card.boundingBox())!.width)).toBe(Math.round(before.width));
  await expect.poll(async () => Math.round((await card.boundingBox())!.height)).toBe(Math.round(before.height));
  await expect(undoButton(page)).toBeDisabled();
  await redoButton(page).click();
  await expect.poll(async () => (await card.boundingBox())!.width).toBeGreaterThan(before.width + 40);
});

test("showing a relationship of another diagram is one undo step", async ({ page, request }) => {
  const { project, nodes } = await openDiagram(page, request);
  const other = await (await request.post(`/api/projects/${project.id}/views`, { data: { name: "Other" } })).json();
  expect((await request.post(`/api/views/${other.id}/sync`, { data: { nodes, edges: [] } })).ok()).toBe(true);
  await page.goto(`/project/${project.id}/view/${other.id}`);
  await page.getByTestId("element-hidden-relationships").first().click();
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);

  await undoButton(page).click();
  await expect(page.locator(".react-flow__edge")).toHaveCount(0);
  await expect(page.getByTestId("element-hidden-relationships")).toHaveCount(2);
  await redoButton(page).click();
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
});
