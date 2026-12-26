import { expect, test } from "@playwright/test";

// Inserting patterns from the sidebar (docs/decisions/patterns.md): inserting
// keeps unsaved edits and is one undo step (I3); patterns of a referenced
// metamodel are offered, insert-only (L2).

test("insert patterns without losing unsaved work, undo one insert, use a metamodel's pattern", async ({ page, request }) => {
  const metamodel = await (
    await request.post("/api/projects", { data: { name: "Library MM", projectType: "metamodel" } })
  ).json();
  const mmView = await (await request.post(`/api/projects/${metamodel.id}/views`, { data: { name: "Types" } })).json();
  const typeNodeId = `sensor-${metamodel.id}`;
  await request.post(`/api/views/${mmView.id}/sync`, {
    data: { nodes: [{ id: typeNodeId, type: "partdef", position: { x: 0, y: 0 }, data: { label: "Sensor" } }], edges: [] },
  });
  const typeId = `mm:${metamodel.id}:${typeNodeId}`;
  expect(
    (
      await request.post(`/api/projects/${metamodel.id}/patterns`, {
        data: {
          name: "Sensor kit",
          nodes: [{ nodeId: "s", type: "part", position: { x: 0, y: 0 }, data: { label: "Kit sensor", type: "Sensor", typeId } }],
          edges: [],
        },
      })
    ).status(),
  ).toBe(201);

  const project = await (await request.post("/api/projects", { data: { name: "Pattern user", projectType: "instance" } })).json();
  await request.patch(`/api/projects/${project.id}`, { data: { referencedMetamodels: [metamodel.id] } });
  const view = await (await request.post(`/api/projects/${project.id}/views`, { data: { name: "Context" } })).json();
  expect(
    (
      await request.post(`/api/projects/${project.id}/patterns`, {
        data: {
          name: "Pair",
          nodes: [
            { nodeId: "a", type: "part", position: { x: -120, y: 0 }, data: { label: "Left", type: "Sensor", typeId } },
            { nodeId: "b", type: "part", position: { x: 120, y: 0 }, data: { label: "Right", type: "Sensor", typeId } },
          ],
          edges: [{ source: "a", target: "b", edgeType: "association", sourceHandle: "right", targetHandle: "left" }],
        },
      })
    ).status(),
  ).toBe(201);

  await page.goto(`/project/${project.id}/view/${view.id}`);
  await page.getByRole("tab", { name: "Diagrams" }).click();
  const nodes = page.locator(".react-flow__node");
  const edges = page.locator(".react-flow__edge");
  const insert = async (name: string) => {
    const item = page.locator("li", { hasText: name }).last();
    await item.hover();
    await item.getByTitle("Insert pattern into this diagram").click();
  };

  // Two inserts in a row: the second must not drop the first (unsaved) copy.
  await insert("Pair");
  await expect(nodes).toHaveCount(2);
  await insert("Pair");
  await expect(nodes).toHaveCount(4);
  await expect(edges).toHaveCount(2);
  // The second copy stands beside the first, not on it, and on screen (#516).
  await expect
    .poll(async () => {
      const boxes = await nodes.evaluateAll((cards) => cards.map((element) => element.getBoundingClientRect().toJSON() as DOMRect));
      return boxes.some((a, i) => boxes.some((b, j) => i < j && a.x < b.right && b.x < a.right && a.y < b.bottom && b.y < a.bottom));
    })
    .toBe(false);
  for (const node of await nodes.all()) await expect(node).toBeInViewport({ ratio: 1 });

  // Undo removes the last insert only.
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(nodes).toHaveCount(2);
  await expect(edges).toHaveCount(1);

  // The metamodel's pattern is listed with its origin and can be inserted.
  await expect(page.getByTestId(/library-pattern-/)).toContainText("Library MM");
  await insert("Sensor kit");
  await expect(nodes).toHaveCount(3);
  await expect(page.getByText("Kit sensor")).toBeVisible();
});

// A metamodel's pattern library is written in the metamodel itself, as a
// model of it; models that use the metamodel insert from it, and a {name}
// in an element's name is asked for on insert.
test("write a pattern in a metamodel, then insert it in a model with a name", async ({ page, request }) => {
  const metamodel = await (
    await request.post("/api/projects", { data: { name: "Joining MM", projectType: "metamodel" } })
  ).json();
  const mmView = await (await request.post(`/api/projects/${metamodel.id}/views`, { data: { name: "Types" } })).json();
  const typeNodeId = `screwdriver-${metamodel.id}`;
  await request.post(`/api/views/${mmView.id}/sync`, {
    data: { nodes: [{ id: typeNodeId, type: "partdef", position: { x: 0, y: 0 }, data: { label: "Screwdriver" } }], edges: [] },
  });

  await page.goto(`/project/${metamodel.id}/view/${mmView.id}`);
  await page.getByRole("tab", { name: "Diagrams" }).click();
  // Metamodel diagrams do not take patterns; the library is listed and grows here.
  await page.getByTestId("button-new-pattern").click();
  await page.getByTestId("input-new-pattern-name").fill("Screw joint");
  await page.getByTestId("button-create-pattern").click();
  await expect(page).toHaveURL(new RegExp(`/project/${metamodel.id}/view/\\d+$`));
  await expect(page.getByText("Pattern", { exact: true })).toBeVisible();

  // In the pattern, "Add elements" offers the metamodel's types as elements.
  await page.getByRole("tab", { name: "Add elements" }).click();
  const paletteItem = page.getByTestId(`button-insert-referenced-class-mm:${metamodel.id}:${typeNodeId}`);
  await expect(paletteItem).toBeVisible();
  await paletteItem.dragTo(page.getByTestId("diagram-canvas-region"), { targetPosition: { x: 400, y: 280 } });
  const node = page.locator(".react-flow__node");
  await expect(node).toHaveCount(1);
  await node.click();
  await page.keyboard.press("F2");
  await page.getByTestId("input-rename-element").fill("Screwdriver {name}");
  await page.keyboard.press("Enter");
  await page.getByTestId("button-save-diagram-header").click();
  await expect(page.getByTestId("diagram-save-status")).toContainText("All changes saved");

  const project = await (await request.post("/api/projects", { data: { name: "Joining line", projectType: "instance" } })).json();
  await request.patch(`/api/projects/${project.id}`, { data: { referencedMetamodels: [metamodel.id] } });
  const view = await (await request.post(`/api/projects/${project.id}/views`, { data: { name: "Station" } })).json();
  await page.goto(`/project/${project.id}/view/${view.id}`);
  await page.getByRole("tab", { name: "Diagrams" }).click();
  const item = page.locator("li", { hasText: "Screw joint" }).last();
  await expect(item).toContainText("Joining MM");
  await item.hover();
  await item.getByTitle("Insert pattern into this diagram").click();
  await page.getByTestId("input-pattern-copy-name").fill("Housing");
  await page.getByTestId("button-insert-named-pattern").click();
  await expect(page.locator(".react-flow__node")).toHaveCount(1);
  await expect(page.getByTestId("element-label")).toHaveText("Screwdriver Housing");
});
