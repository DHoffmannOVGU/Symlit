import { readFileSync } from "node:fs";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { readXlsx } from "../server/testing/read-xlsx";
import { createProjectWithViews } from "./support/create-project";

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

const part = (id: string, type: string, label: string, values: Record<string, string>, x: number) => ({
  id, type: "part", position: { x, y: 100 },
  data: { label, type, attributes: Object.entries(values).map(([name, value]) => ({ id: `${id}-${name}`, name, type: "number", value, visibility: "public" })) },
});
const leads = (id: string, source: string, target: string) => ({
  id, source, target, edgeType: "association", sourceHandle: "right", targetHandle: "left", data: { edgeType: "association", label: "can lead to" },
});

/** A hazard log over two diagrams, in which one cause leads to two hazards. */
async function openHazardLog(page: Page, request: APIRequestContext) {
  const leak = part("leak", "Cause", "Leak", { likelihood: "2" }, 0);
  const created = await createProjectWithViews(request, {
    name: "Hazard log",
    projectType: "instance",
    views: [
      { name: "Fire", nodes: [leak, part("fire", "Hazard", "Fire", { severity: "10" }, 400)], edges: [leads("e1", "leak", "fire")] },
      { name: "Smoke", nodes: [leak, part("smoke", "Hazard", "Smoke", { severity: "9" }, 400)], edges: [leads("e2", "leak", "smoke")] },
    ],
  });
  const { project, firstViewId } = await created.json();
  const levels = [
    { type: "Hazard", columns: [{ header: "Hazard", value: "name" }, { header: "S", value: "[severity]" }] },
    { type: "Cause", relationship: "can lead to", direction: "incoming", columns: [{ header: "Cause", value: "name" }, { header: "L", value: "[likelihood]" }, { header: "Risk", value: "[likelihood]" }] },
  ];
  const saved = await request.patch(`/api/projects/${project.id}`, { data: { sheets: [{ id: "hazards", name: "Hazard log", levels }] } });
  expect(saved.ok(), await saved.text()).toBe(true);
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
}

test("a column reads the level above in its row: a shared cause has a risk with each hazard (#342)", async ({ page, request }) => {
  await openHazardLog(page, request);
  await page.getByTestId("button-sheets").click();
  await page.getByTestId("button-sheet-edit").click();
  await page.getByTestId("input-sheet-value-1-2").fill("above [severity] * [likelihood]");
  const rows = page.getByTestId("sheet-table").locator("tbody tr");
  await expect(rows).toHaveText([/Fire\s*10\s*Leak\s*2\s*20/, /Smoke\s*9\s*Leak\s*2\s*18/]);
  await page.getByTestId("button-sheet-save").click();
  await expect(page.getByTestId("sheet-editor")).toHaveCount(0);
  const download = page.waitForEvent("download");
  await page.getByTestId("button-sheet-download").click();
  const { cells } = readXlsx(readFileSync(await (await download).path()));
  expect([...cells.values()]).toEqual(expect.arrayContaining([20, 18]));
});

test("a click on a sheet's cell opens its element, in the diagram that shows it (#493)", async ({ page, request }) => {
  await openHazardLog(page, request);
  const panel = page.getByTestId("node-attribute-panel");
  const label = page.getByTestId("input-node-label");
  const table = page.getByTestId("sheet-table");
  const address = page.url();

  // In the open diagram, which stays; any cell of the element does, and Enter on its name.
  await page.getByTestId("button-sheets").click();
  await table.getByRole("cell", { name: "10", exact: true }).click();
  await expect(label).toHaveValue("Fire");
  await expect(table).toHaveCount(0);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(panel).toHaveCount(0);
  expect(page.url()).toBe(address);

  // In another one. A change that is not saved is asked about first, and staying opens nothing.
  await page.locator(".react-flow__node", { hasText: "Fire" }).click();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("diagram-save-status")).toContainText("Unsaved changes");
  const toSmoke = async () => {
    await page.getByTestId("button-sheets").click();
    await table.getByRole("button", { name: "Smoke" }).press("Enter");
  };
  await toSmoke();
  await page.getByRole("button", { name: "Stay", exact: false }).or(page.getByRole("button", { name: "Cancel", exact: true })).first().click();
  await expect(panel).toHaveCount(0);
  await toSmoke();
  await page.getByRole("button", { name: /save and leave/i }).click();
  await expect(label).toHaveValue("Smoke");
  expect(page.url()).not.toBe(address);

  // Reloaded, the diagram opens without the editor.
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.reload();
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
  await expect(panel).toHaveCount(0);
});

test("the requirements have a list of their own, without a stakeholder need in front of them (#553)", async ({ page, request }) => {
  const created = await (await request.post("/api/project-templates/requirements-fulfilment/projects", { data: {} })).json();
  await page.goto(`/project/${created.project.id}/view/${created.firstViewId}`);
  await page.getByTestId("button-sheets").click();
  await page.getByTestId("button-sheet-requirements").click();
  const rows = page.getByTestId("sheet-table").locator("tbody tr");
  await expect(rows).toHaveCount(8);
  await expect(rows.filter({ hasText: "SR-07" })).toContainText("not allocated");
});
