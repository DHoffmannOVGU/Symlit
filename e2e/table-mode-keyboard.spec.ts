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
