import { expect, test } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";
import { attributeRow, unique } from "./support/scenarios";
import { addAttribute, card, openEditor, saveEditor, waitForStillCanvas } from "./support/tutorial";

// Ways from what a person wants to what does it: a list from a spreadsheet, a Stock's curve, a value for each entry.

const object = (id: string, x: number, attributes: object[] = []) => ({
  id, type: "part", position: { x, y: 200 }, data: { label: id, type: "Object", typeId: "__default_part__", attributes },
});

test("rows of a spreadsheet become elements: columns by their headings, what cannot be read is said, one undo (#489)", async ({ page, request }) => {
  const types = await createProjectWithViews(request, {
    name: unique("Parts types"), projectType: "metamodel",
    views: [{
      name: "Types", edges: [],
      nodes: [{
        id: "part", type: "partdef", position: { x: 0, y: 0 },
        data: { label: "Part", type: "Object", attributes: [
          { id: "mass", name: "mass", type: "number", value: "", unit: "kg" },
          { id: "double", name: "double", type: "derived", formula: "[attr:mass] * 2", value: "", unit: "kg" },
          { id: "state", name: "state", type: "list", value: "", unit: "", options: ["new", "used"] },
        ] },
      }],
    }],
  });
  const { project: metamodel } = await types.json();
  const model = await createProjectWithViews(request, {
    name: unique("Parts"), projectType: "instance", referencedMetamodels: [metamodel.id],
    views: [{ name: "Main", nodes: [object("Pump", 0)], edges: [] }],
  });
  const { project, firstViewId } = await model.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await page.getByTestId("button-toolbar-table").click();
  await page.getByTestId("select-table-add-type").selectOption({ label: "Part" });
  await page.getByTestId("button-table-paste-rows").click();
  await page.getByTestId("input-paste-rows").fill("Teil\tState\tMass [g]\tshelf\nPump\tNEW\t3200\tA1\nTank\tused\t1,200\tA2\nValve\t\t\tB1");
  // The heading of the first column is none it knows: the first column is the name all the same.
  await expect(page.getByTestId("checkbox-paste-headings")).toBeChecked();
  await expect(page.getByTestId("select-paste-column-0")).toHaveValue("name");
  await expect(page.getByTestId("select-paste-column-3")).toHaveValue("none");
  await expect(page.getByTestId("paste-rows-problems")).toContainText('Row 3, mass, "1,200": Can mean two numbers: write 1200 or 1.2.');
  await expect(page.getByTestId("paste-rows-notes")).toContainText("1 name is in this diagram already");
  await page.getByTestId("select-paste-column-3").selectOption("new");
  await page.getByTestId("button-paste-rows-add").click();

  const rows = page.getByTestId("table-element-row");
  await expect(rows).toHaveCount(4);
  const pasted = rows.filter({ has: page.getByRole("combobox").filter({ hasText: "Part" }) });
  await expect(pasted).toHaveCount(3);
  await expect(pasted.first().getByTestId("table-attribute-mass").locator("input")).toHaveValue("3.2");
  await expect(pasted.first().getByTestId("table-attribute-double")).toContainText("6.4");
  await expect(pasted.first().getByTestId("table-attribute-state")).toContainText("new");
  await expect(pasted.first().getByTestId("table-attribute-shelf").locator("input")).toHaveValue("A1");
  await expect(pasted.nth(1).getByTestId("table-attribute-mass").locator("input")).toHaveValue("");

  await page.getByTestId("button-toolbar-graph").click();
  await waitForStillCanvas(page);
  await expect(page.locator(".react-flow__node")).toHaveCount(4);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator(".react-flow__node")).toHaveCount(1);
});

test("pasted rows fill a value for each entry of a list, under the table's own headings or the entry's name (#665)", async ({ page, request }) => {
  const types = await createProjectWithViews(request, {
    name: unique("Food types"), projectType: "metamodel",
    views: [{
      name: "Types", edges: [],
      nodes: [{
        id: "dish", type: "partdef", position: { x: 0, y: 0 },
        data: { label: "Dish", type: "Object", attributes: [{ id: "content", name: "content", type: "number", value: "", unit: "g", per: "nutr", values: {} }] },
      }],
    }],
  });
  const { project: metamodel } = await types.json();
  await request.patch(`/api/projects/${metamodel.id}`, {
    data: { valueLists: [{ id: "nutr", name: "Nutrients", entries: [{ id: "prot", name: "Protein" }, { id: "fatt", name: "Fat" }] }] },
  });
  const { project, firstViewId } = await (await createProjectWithViews(request, {
    name: unique("Lunch"), projectType: "instance", referencedMetamodels: [metamodel.id], views: [{ name: "Main", nodes: [], edges: [] }],
  })).json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await page.getByTestId("button-toolbar-table").click();
  await page.getByTestId("select-table-add-type").selectOption({ label: "Dish" });
  await page.getByTestId("button-table-paste-rows").click();
  await page.getByTestId("input-paste-rows").fill("Name\tcontent for Protein\tFat [mg]\nSoup\t3,5\t500\nBread\t8\t");
  await expect(page.getByTestId("select-paste-column-1").locator("option:checked")).toHaveText("content for Protein (g)");
  await page.getByTestId("button-paste-rows-add").click();
  const value = (name: string, entry: string) => page.locator(`[data-element-name="${name}"]`).getByTestId(`table-attribute-content for ${entry}`).locator("input");
  await expect(value("Soup", "Protein")).toHaveValue("3.5");
  await expect(value("Soup", "Fat")).toHaveValue("0.5");
  await expect(value("Bread", "Protein")).toHaveValue("8");
  await expect(value("Bread", "Fat")).toHaveValue("");
});

test("a list pasted into a model without a metamodel brings its columns as attributes", async ({ page, request }) => {
  const { project, firstViewId } = await (await createProjectWithViews(request, { name: unique("Loose parts"), projectType: "instance", views: [{ name: "Main", nodes: [], edges: [] }] })).json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await page.getByTestId("button-toolbar-table").click();
  await page.getByTestId("button-table-paste-rows").click();
  await page.getByTestId("input-paste-rows").fill("Name\tmass (kg)\tcolour\nPump\t3,2\tred\nTank\t40\tblue");
  await page.getByTestId("button-paste-rows-add").click();
  await expect(page.locator('[data-element-name="Pump"]').getByTestId("table-attribute-mass")).toContainText("kg");
  await expect(page.locator('[data-element-name="Tank"]').getByTestId("table-attribute-colour").locator("input")).toHaveValue("blue");
});

test("a pasted list has its sum under it, and the filter gives a partial one (#642)", async ({ page, request }) => {
  const { project, firstViewId } = await (await createProjectWithViews(request, { name: unique("Trees"), projectType: "instance", views: [{ name: "Main", nodes: [], edges: [] }] })).json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await page.getByTestId("button-toolbar-table").click();
  await expect(page.getByTestId("table-totals")).toHaveCount(0);
  await page.getByTestId("button-table-paste-rows").click();
  await page.getByTestId("input-paste-rows").fill("Name\tCost (€)\tkind\nTree 1\t120\toak\nTree 2\t80,5\tash\nTree 3\t40\toak");
  await page.getByTestId("button-paste-rows-add").click();
  const total = page.getByTestId("table-total-Cost");
  await expect(total).toHaveText("240.5 €");
  await expect(page.getByTestId("table-totals")).toContainText("Sum of the 3 rows shown");
  await page.getByTestId("input-node-table-filter").fill("oak");
  await expect(total).toHaveText("160 €");
});

test("a Stock in no balance space leads to one, and to its curve (#552)", async ({ page, request }) => {
  const { project, firstViewId } = await (await createProjectWithViews(request, { name: unique("Nursery"), projectType: "instance", views: [{ name: "Main", nodes: [object("Water tank", 0)], edges: [] }] })).json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await openEditor(page, "Water tank");
  await page.getByTestId("button-add-attribute").click();
  const dialog = page.getByTestId("attribute-editor-dialog");
  await dialog.locator('[data-testid^="input-attr-name-"]').fill("water");
  await dialog.locator('[data-testid^="select-attr-type-"]').click();
  await page.getByRole("option", { name: "Stock", exact: true }).click();
  await dialog.locator("textarea").last().fill("starts at 18 changes by -1.5 per d");
  await dialog.getByTestId("button-new-balance-space").click();

  // Applied, saved, and a new space with the tank inside, over days.
  await expect(page.getByTestId("input-balance-space-name")).toHaveValue("Water tank");
  await expect(page.getByTestId("radio-balance-over-time")).toBeChecked();
  await expect(page.getByTestId("select-balance-time-unit")).toHaveValue("d");
  await expect(page.getByRole("checkbox", { name: /Water tank/ })).toBeChecked();
  await expect(page.getByTestId("balance-view").locator("svg").first()).toBeVisible();
  await expect(page.getByText("Nothing is balanced yet")).toHaveCount(0);
  await expect(page.getByTestId("balance-unsaved")).toHaveCount(0);
});

test("a number's editor says that it can hold a value for each entry of a list (#537), and a range can leave out its bound (#445)", async ({ page, request }) => {
  const { project, firstViewId } = await (await createProjectWithViews(request, { name: unique("Wines"), projectType: "instance", views: [{ name: "Main", nodes: [object("Brut", 0)], edges: [] }] })).json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await openEditor(page, "Brut");
  await page.getByTestId("button-add-attribute").click();
  await page.getByTestId("attribute-editor-dialog").locator('[data-testid^="select-attr-type-"]').click();
  await page.getByRole("option", { name: "Number", exact: true }).click();
  await expect(page.locator('[data-testid^="attr-holds-hint-"]')).toContainText("a model's metamodel, under Lists");
  await page.getByTestId("button-attribute-cancel").click();

  await addAttribute(page, { name: "sugar", type: "Number", value: 12 });
  const row = attributeRow(page, "sugar");
  await row.locator('[data-testid^="button-attr-range-"]').click();
  await page.getByTestId("input-range-max").fill("12");
  await page.getByTestId("checkbox-range-max-exclusive").click();
  await page.getByTestId("button-range-done").click();
  await expect(row.locator('[data-testid^="attribute-range-text-"]')).toHaveText("Range: < 12");
  await expect(row.locator('[data-testid^="attribute-range-warning-"]')).toContainText("leaves out 12 itself");
  await saveEditor(page);
  await openEditor(page, "Brut");
  await expect(row.locator('[data-testid^="attribute-range-text-"]')).toHaveText("Range: < 12");
  await expect(card(page, "Brut")).toBeVisible();
});
