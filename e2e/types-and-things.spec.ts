import { expect, test } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";

// A metamodel's table lists types. Someone who has a list of things to enter is told so, and led to a model (#608).

const type = (id: string, label: string, x: number, attributes: object[] = []) => ({ id, type: "partdef", position: { x, y: 0 }, data: { label, type: "Object", attributes } });

test("a metamodel's table speaks of types and leads to a model of it, unsaved changes included", async ({ page, request }) => {
  const name = `Instruments ${Date.now()}`;
  const created = await createProjectWithViews(request, {
    name,
    projectType: "metamodel",
    views: [
      {
        name: "Types",
        nodes: [type("t-piano", "Grand piano", 0, [{ id: "a-year", name: "Year", type: "number", value: "2008", visibility: "public" }]), type("t-harp", "Harp", 300)],
        edges: [],
      },
    ],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
  await page.getByTestId("button-toolbar-table").click();
  const table = page.getByTestId("canvas-table-mode");
  await expect(table).toContainText("2 of 2 types");
  await expect(table.getByTestId("table-types-hint")).toContainText("go into a model");
  // The dash says why nothing can be typed there.
  await expect(page.locator('[data-element-name="Harp"]').getByTitle('The type Harp has no "Year"')).toBeVisible();

  await table.getByRole("button", { name: "Add type" }).click();
  await page.keyboard.type("Violin");
  await table.getByTestId("button-table-new-model").click();
  await page.getByRole("button", { name: /save and leave/i }).click();

  // The dialog stands on Model, with this metamodel chosen.
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByTestId("select-template-blank-instance")).toBeChecked();
  await expect(dialog.getByRole("combobox")).toContainText(name);
  await expect(page).toHaveURL(/\/projects$/);
  await dialog.getByRole("textbox").first().fill("Our instruments");
  await dialog.getByRole("button", { name: "Create model" }).click();

  await expect(page).toHaveURL(/\/project\/\d+\/view\/\d+/);
  await page.getByTestId("button-toolbar-table").click();
  await expect(page.getByTestId("table-types-hint")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add element" })).toBeVisible();
  await expect(page.getByTestId("select-table-add-type").locator("option")).toHaveText(["Grand piano", "Harp", "Violin"]);
});
