import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { readXlsx } from "../server/testing/read-xlsx";

// Sheets (shared/sheets.ts): a table a metamodel defines, filled in from a
// model along a spine of types, here the Process FMEA template's form.

test("the Process FMEA sheet shows one row per cause, can be changed beside the table, and exports to Excel", async ({
  page,
  request,
}) => {
  const created = await (await request.post("/api/project-templates/process-fmea/projects", { data: {} })).json();
  await page.goto(`/project/${created.project.id}/view/${created.firstViewId}`);

  await page.getByTestId("button-sheets").click();
  const table = page.getByTestId("sheet-table");
  await expect(table.locator("thead th")).toHaveText([
    "Process step", "Failure mode", "Effects", "S", "Cause", "O", "Controls", "D", "RPN", "AP",
    "Action", "Responsible", "Due", "Status",
  ]);
  await expect(table.locator("tbody tr")).toHaveCount(11);
  // The step's cell is merged over its failure modes' and causes' rows, from all diagrams.
  await expect(table.getByRole("cell", { name: "20 Screw cover", exact: true })).toHaveAttribute("rowspan", "5");
  const worn = table.locator("tbody tr", { hasText: "Worn bit" });
  await expect(worn.getByRole("cell").last()).toBeVisible();
  await expect(worn).toContainText("108");
  // The action priority is looked up in the type's AP table: severity 9, occurrence 4, detection 3 is high (#222).
  await expect(worn.getByRole("cell", { name: "H", exact: true })).toBeVisible();
  await expect(page.getByTestId("sheet-problems")).toHaveCount(0);

  // The definition is edited beside the table, which follows before anything is saved.
  await page.getByTestId("button-sheet-edit").click();
  await page.getByTestId("button-sheet-add-column-2").click();
  await page.getByTestId("input-sheet-header-2-6").fill("Number of controls");
  await page.getByTestId("input-sheet-value-2-6").fill('count(of "detected by")');
  await expect(table.locator("thead th")).toHaveCount(15);
  await expect(table.locator("tbody tr", { hasText: "Wrong screwing program" })).toContainText("36");
  // A formula that does not read is said, and the sheet cannot be saved empty-handed.
  await page.getByTestId("input-sheet-value-2-6").fill("sum(");
  await expect(page.getByTestId("sheet-problems")).toContainText('Column "Number of controls"');
  await page.getByTestId("input-sheet-value-2-6").fill('count(of "detected by")');
  await expect(page.getByTestId("sheet-problems")).toHaveCount(0);
  await page.getByTestId("button-sheet-save").click();
  await expect(page.getByTestId("sheet-editor")).toHaveCount(0);
  await expect(table.locator("thead th")).toHaveCount(15);

  const download = page.waitForEvent("download");
  await page.getByTestId("button-sheet-download").click();
  expect((await download).suggestedFilename()).toBe("cover-assembly-process-fmea-process-fmea.xlsx");
});

test("a model shows every sheet of its metamodel: requirements by need, and by element against the relationship", async ({
  page,
  request,
}) => {
  const created = await (await request.post("/api/project-templates/requirements-fulfilment/projects", { data: {} })).json();
  await page.goto(`/project/${created.project.id}/view/${created.firstViewId}`);
  await page.getByTestId("button-sheets").click();
  const table = page.getByTestId("sheet-table");
  // Requirements of all three diagrams, ordered by their ids under each need.
  await expect(table.locator("tbody tr")).toHaveCount(10);
  await expect(table.locator("tbody tr", { hasText: "SR-03" })).toContainText("failed");
  await expect(table.locator("tbody tr", { hasText: "SR-07" })).toContainText("not allocated");

  await page.getByTestId("button-sheet-allocation").click();
  await expect(table.locator("thead th")).toHaveText(["System element", "ID", "System requirement", "Contribution", "Status"]);
  // The contribution is a value of the relationship, one per requirement the motor satisfies.
  await expect(table.getByRole("cell", { name: "Mid-drive motor", exact: true })).toHaveAttribute("rowspan", "2");
  await expect(table.locator("tbody tr", { hasText: "SR-06" })).toContainText("250 W continuous rated power");
});

test("a requirement that no sheet row leads to is named above the table and in the Excel file (#515)", async ({ page, request }) => {
  const created = await (await request.post("/api/project-templates/requirements-fulfilment/projects", { data: {} })).json();
  await page.goto(`/project/${created.project.id}/view/${created.firstViewId}`);
  await page.getByTestId("button-sheets").click();
  const table = page.getByTestId("sheet-table");
  await expect(table.locator("tbody tr")).toHaveCount(10);
  await expect(page.getByTestId("sheet-left-out-1")).toHaveCount(0);

  // The requirement about the lights is allocated to nothing: it has no row, and the sheet says so.
  await page.getByTestId("button-sheet-allocation").click();
  const leftOut = page.getByTestId("sheet-left-out-1");
  await expect(leftOut).toContainText('Not in this sheet: 1 element of the type "System requirement"');
  const name = await leftOut.getByRole("listitem").innerText();
  await expect(table.locator("tbody")).not.toContainText(name);

  const download = page.waitForEvent("download");
  await page.getByTestId("button-sheet-download").click();
  const { cells } = readXlsx(readFileSync(await (await download).path()));
  expect([...cells.values()]).toContain(name);
});
