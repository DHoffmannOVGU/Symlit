import { readFileSync } from "node:fs";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { readXlsx } from "../server/testing/read-xlsx";
import { createProjectWithViews } from "./support/create-project";
import { openLibraryExample } from "./support/library";

// Sheets (shared/sheets.ts): a table a metamodel defines, filled in from a
// model along a spine of types, here the form of the library's Process FMEA.

test("the Process FMEA sheet shows one row per cause, can be changed beside the table, and exports to Excel", async ({
  page,
  request,
}) => {
  await openLibraryExample(page, request, "library-process-fmea");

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
  await openLibraryExample(page, request, "library-requirements");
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
  await openLibraryExample(page, request, "library-requirements");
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

  // In another one. A change made just now is saved on the way, without a question.
  await page.locator(".react-flow__node", { hasText: "Fire" }).click();
  await page.keyboard.press("ArrowRight");
  await page.getByTestId("button-sheets").click();
  await table.getByRole("button", { name: "Smoke" }).press("Enter");
  await expect(label).toHaveValue("Smoke");
  expect(page.url()).not.toBe(address);

  // Reloaded, the diagram opens without the editor.
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.reload();
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
  await expect(panel).toHaveCount(0);
});

test("the requirements have a list of their own, without a stakeholder need in front of them (#553)", async ({ page, request }) => {
  await openLibraryExample(page, request, "library-requirements");
  await page.getByTestId("button-sheets").click();
  await page.getByTestId("button-sheet-requirements").click();
  const rows = page.getByTestId("sheet-table").locator("tbody tr");
  await expect(rows).toHaveCount(8);
  await expect(rows.filter({ hasText: "SR-07" })).toContainText("not allocated");
});

test("a column's chart stands above the table, over the rows in their order, and is saved with the sheet (#281)", async ({ page, request }) => {
  const hours = Array.from({ length: 14 }, (_, index) => ({ name: `${String((18 + index) % 24).padStart(2, "0")}:00`, order: index, power: Math.round(700 + 650 * Math.sin((index / 13) * Math.PI)) }));
  const number = (id: string, name: string, value: number, unit = "") => ({ id, name, type: "number", value: String(value), unit, visibility: "public" });
  const created = await createProjectWithViews(request, {
    name: "Bus depot",
    projectType: "instance",
    views: [
      {
        name: "Night",
        nodes: hours.map(({ name, order, power }, index) => ({
          id: `h${index}`,
          type: "part",
          position: { x: index * 220, y: 0 },
          data: { label: name, type: "Hour", attributes: [number(`o${index}`, "order", order), number(`p${index}`, "power", power, "kW"), number(`l${index}`, "share", 1200, "kW")] },
        })),
        edges: [],
      },
    ],
  });
  const { project, firstViewId } = await created.json();
  const column = (header: string, value: string) => ({ header, value });
  const levels = [{ type: "Hour", sortBy: "[order]", columns: [column("Hour", "name"), column("Power", "[power]"), column("Share", "[share]")] }];
  expect((await request.patch(`/api/projects/${project.id}`, { data: { sheets: [{ id: "night", name: "Load of the night", levels }] } })).ok()).toBe(true);
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await page.getByTestId("button-sheets").click();
  await expect(page.getByTestId("sheet-table").locator("tbody tr")).toHaveCount(14);
  await expect(page.getByTestId("sheet-charts")).toHaveCount(0);

  // Ticked in the editor, it shows beside the definition before anything is saved.
  await page.getByTestId("button-sheet-edit").click();
  await page.getByTestId("button-sheet-chart-0-1").click();
  await page.getByTestId("select-sheet-chart-0-1").selectOption("bars");
  await page.getByTestId("button-sheet-chart-0-2").click();
  const chart = page.getByTestId("sheet-chart");
  await expect(chart).toHaveCount(1);
  await expect(chart.getByTestId("sheet-chart-bar-Power")).toHaveCount(14);
  await page.getByTestId("button-sheet-save").click();
  await expect(page.getByTestId("sheet-editor")).toHaveCount(0);

  await page.reload();
  await page.getByTestId("button-sheets").click();
  await expect(chart.locator("figcaption")).toHaveText(/kW\s*Power\s*Share/);
  await expect(chart.getByTestId("sheet-chart-place").first()).toHaveText("18:00");
  await chart.locator("svg").focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("sheet-chart-reading")).toHaveText(/19:00\s*856 kW\s*Power\s*1,200 kW\s*Share/);
});

test("a limit of the level above is drawn across the chart, and a chart that stands apart says why (#671)", async ({ page, request }) => {
  const number = (id: string, name: string, value: number, unit = "mg/L") => ({ id, name, type: "number", value: String(value), unit });
  const node = (id: string, label: string, type: string, attributes: unknown[], x: number, y: number) => ({ id, type: "part", position: { x, y }, data: { label, type, attributes } });
  const points = [8.1, 6.4, 7.7].map((oxygen, index) => node(`p${index}`, `Point ${index + 1}`, "Measuring point", [number(`o${index}`, "oxygen", oxygen)], index * 300, 300));
  const created = await createProjectWithViews(request, {
    name: "Brook",
    projectType: "instance",
    views: [
      {
        name: "Brook",
        nodes: [node("b", "Mill brook", "Brook", [number("n", "trout need", 7)], 300, 0), ...points],
        edges: points.map(({ id }, index) => ({ id: `e${index}`, source: "b", target: id, edgeType: "association", sourceHandle: "bottom", targetHandle: "top", data: { edgeType: "association", label: "is measured at" } })),
      },
    ],
  });
  const { project, firstViewId } = await created.json();
  const charted = (header: string, value: string) => ({ header, value, chart: "line" });
  const sheet = (above: object[], below: object[]) => [
    {
      id: "oxygen",
      name: "Oxygen",
      levels: [
        { type: "Brook", columns: [{ header: "Brook", value: "name" }, ...above] },
        { type: "Measuring point", relationship: "is measured at", columns: [{ header: "Point", value: "name" }, charted("Oxygen", "[oxygen]"), ...below] },
      ],
    },
  ];
  const chart = page.getByTestId("sheet-chart");
  const note = page.getByTestId("sheet-chart-note");
  const open = async (sheets: object[]) => {
    expect((await request.patch(`/api/projects/${project.id}`, { data: { sheets } })).ok()).toBe(true);
    await page.goto(`/project/${project.id}/view/${firstViewId}`);
    await page.getByTestId("button-sheets").click();
    await expect(chart.first()).toBeVisible();
  };
  await open(sheet([], [charted("Need", "above [trout need]")]));
  await expect(chart).toHaveCount(1);
  await expect(chart.locator("figcaption")).toHaveText(/mg\/L\s*Oxygen\s*Need/);
  await expect(chart.getByTestId("sheet-chart-line-Need")).toHaveCount(1);
  await expect(note).toHaveCount(0);

  await open(sheet([charted("Need", "[trout need]")], [charted("Seven", "7")]));
  await expect(chart).toHaveCount(3);
  await expect(note).toHaveText([/^Need belongs to Brook\. To draw it across the chart of Oxygen, give Measuring point a column/, /these values have none/]);
});
