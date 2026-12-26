import { expect, test } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";

// The table by keyboard: Enter and Space on a row select it, and on its Edit button open the panel.
// The row used to take the key from the button, so that nothing happened.

test("Edit in a table row opens the panel with Enter and with Space", async ({ page, request }) => {
  const element = (id: string, label: string, x: number) => ({ id, type: "part", position: { x, y: 0 }, data: { label, type: "Object", attributes: [] } });
  const created = await createProjectWithViews(request, {
    name: "Table keyboard",
    projectType: "instance",
    views: [
      {
        name: "Main",
        nodes: [element("pump", "Pump", 0), element("tank", "Tank", 400)],
        edges: [
          { id: "e", source: "pump", target: "tank", edgeType: "association", sourceHandle: "right", targetHandle: "left", data: { edgeType: "association", label: "fills" } },
        ],
      },
    ],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
  await page.getByTestId("button-toolbar-table").click();

  const pump = page.locator('[data-testid="table-element-row"][data-element-name="Pump"]');
  await pump.press("Enter");
  await expect(pump).toHaveAttribute("data-state", "selected");
  await expect(page.getByTestId("node-attribute-panel")).toHaveCount(0);

  const cancel = page.getByRole("button", { name: "Cancel", exact: true });
  await pump.getByRole("button", { name: "Edit" }).press("Enter");
  await expect(page.getByTestId("node-attribute-panel")).toBeVisible();
  await cancel.click();
  await expect(page.getByTestId("node-attribute-panel")).toHaveCount(0);

  const fills = page.getByTestId("canvas-table-mode").locator("table").nth(1).locator("tbody tr").first();
  await fills.press("Space");
  await expect(fills).toHaveAttribute("data-state", "selected");
  await fills.getByRole("button", { name: "Edit" }).press("Space");
  await expect(cancel).toBeVisible();
});

test("rows are added and filled in by keyboard: Enter goes down a column, and to the button after the last row (#489)", async ({ page, request }) => {
  const mass = (value: string) => [{ id: "t-mass", name: "mass", type: "number", value, unit: "kg", visibility: "public" }];
  const metamodel = await createProjectWithViews(request, {
    name: "Parts metamodel",
    projectType: "metamodel",
    views: [
      {
        name: "Types",
        nodes: [
          { id: "t-any", type: "partdef", position: { x: 0, y: 0 }, data: { label: "Thing", type: "Object", abstract: true } },
          { id: "t-part", type: "partdef", position: { x: 300, y: 0 }, data: { label: "Part", type: "Object", attributes: mass("") } },
          { id: "t-tool", type: "partdef", position: { x: 600, y: 0 }, data: { label: "Tool", type: "Object" } },
        ],
        edges: [],
      },
    ],
  });
  const part = (id: string, label: string, x: number, value: string) => ({ id, type: "part", position: { x, y: 0 }, data: { label, type: "Part", typeId: "t-part", attributes: mass(value) } });
  const created = await createProjectWithViews(request, {
    name: "Parts",
    projectType: "instance",
    referencedMetamodels: [(await metamodel.json()).project.id],
    views: [{ name: "Main", nodes: [part("a", "Bracket", 0, "1"), { id: "b", type: "part", position: { x: 300, y: 0 }, data: { label: "Drill", type: "Tool", typeId: "t-tool", attributes: [] } }, part("c", "Bolt", 600, "2")], edges: [] }],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
  await page.getByTestId("button-toolbar-table").click();

  const row = (name: string) => page.locator(`[data-testid="table-element-row"][data-element-name="${name}"]`);
  const massOf = (name: string) => row(name).getByTestId("table-attribute-mass").locator("input");
  // Down the column, past the tool, which has no mass, and back up; the text is ready to be typed over.
  await massOf("Bracket").click();
  await page.keyboard.press("Enter");
  await expect(massOf("Bolt")).toBeFocused();
  await page.keyboard.type("0,05");
  await page.keyboard.press("Shift+Enter");
  await expect(massOf("Bracket")).toBeFocused();
  await expect(massOf("Bolt")).toHaveValue("0.05");

  // The type goes on from the last row, and an abstract one cannot be picked.
  const add = page.getByTestId("button-table-add-element");
  const type = page.getByTestId("select-table-add-type");
  await expect(type.locator("option:checked")).toHaveText("Part");
  await expect(type.locator("option")).not.toContainText(["Thing"]);
  // A new row is shown even when the filter does not find it.
  await page.getByTestId("input-node-table-filter").fill("Bolt");
  await expect(page.getByTestId("table-element-row")).toHaveCount(1);
  await row("Bolt").locator("input").first().press("Enter");
  await expect(add).toBeFocused();
  await expect(page.getByTestId("table-element-row")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("table-element-row")).toHaveCount(2);
  await page.keyboard.type("Washer");
  await expect(row("Washer")).toHaveCount(1);
  await massOf("Washer").fill("0.01");

  await page.getByTestId("input-node-table-filter").fill("");
  await type.selectOption({ label: "Tool" });
  await add.click();
  await page.keyboard.type("Saw");
  await expect(row("Saw").getByRole("combobox")).toHaveText("Tool");

  // They stand beside the others in the diagram, on none of them.
  await page.getByTestId("button-toolbar-graph").click();
  await expect(page.locator(".react-flow__node")).toHaveCount(5);
  const boxes = await page.locator(".react-flow__node").evaluateAll((cards) => cards.map((element) => element.getBoundingClientRect().toJSON() as DOMRect));
  for (const [index, a] of boxes.entries()) {
    for (const b of boxes.slice(index + 1)) {
      expect(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top).toBe(true);
    }
  }
});
