import { expect, test, type Page } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";

// Measure is a built-in kind: a quantity that is an element in its own right
// (a cost, a performance indicator), not only an attribute of something else.

const openElement = async (page: Page, label: string) => {
  await expect(async () => {
    await page.locator(".react-flow__node", { hasText: label }).first().dblclick({ position: { x: 16, y: 16 } });
    await expect(page.getByTestId("node-attribute-panel")).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10_000 });
};

test("the metamodel palette offers Measure and places a Measure type", async ({ page, request }) => {
  const created = await createProjectWithViews(request, {
    name: "Cost vocabulary",
    projectType: "metamodel",
    views: [{ name: "Types", nodes: [], edges: [] }],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);

  const measure = page.getByTestId("button-create-sidebar-measuredef");
  await expect(measure).toBeVisible();
  await measure.click();
  const node = page.locator(".react-flow__node");
  await expect(node).toHaveCount(1);
  await expect(node).toContainText(/measure/i);

  await openElement(page, "Measure");
  await expect(page.getByTestId("select-node-type")).toContainText("Measure (Default)");
});

test("a Related Formula adds up the Measure elements linked to a process", async ({ page, request }) => {
  const cost = (id: string, amount: string, x: number) => ({
    id,
    type: "part",
    position: { x, y: 250 },
    data: { label: id, type: "Measure", typeId: "__default_measure__", attributes: [{ id: "amount", name: "amount", type: "number", unit: "EUR", value: amount }] },
  });
  const created = await createProjectWithViews(request, {
    name: "Process costs",
    projectType: "instance",
    views: [
      {
        name: "Main",
        nodes: [
          { id: "Milling", type: "part", position: { x: 0, y: 0 }, data: { label: "Milling", type: "Behavior", typeId: "__default_action__", attributes: [] } },
          cost("Energy cost", "120", 0),
          cost("Tool wear", "30", 300),
        ],
        edges: [
          { id: "e1", source: "Milling", target: "Energy cost", edgeType: "association", data: { label: "costs", edgeType: "association" } },
          { id: "e2", source: "Milling", target: "Tool wear", edgeType: "association", data: { label: "costs", edgeType: "association" } },
        ],
      },
    ],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await expect(page.locator(".react-flow__node", { hasText: "Energy cost" })).toContainText(/measure/i);

  await openElement(page, "Milling");
  const dialog = page.getByTestId("attribute-editor-dialog");
  await page.getByTestId("button-add-attribute").click();
  await dialog.locator('[data-testid^="input-attr-name-"]').fill("total cost");
  await dialog.locator('[data-testid^="select-attr-type-"]').click();
  await page.getByRole("option", { name: "Related Formula", exact: true }).click();
  await dialog.locator('[data-testid^="input-attr-formula-"]').fill('sum([amount] of "costs")');
  await expect(dialog.locator('[data-testid^="related-formula-result-"]')).toContainText("Calculated value: 150");
});
