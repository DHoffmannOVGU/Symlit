import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";
import { attributeRow, closeDialog, newProject, notYet, openAttribute, openFromSidebar, SOON, unique, validate } from "./support/scenarios";
import {
  addAttribute, addRule, card, connect, openEditor, openRelationship, saveDiagram, saveEditor, saveRelationship, setValues, tableCell,
} from "./support/tutorial";

/*
 * People's goals, played through the interface: scenarios/S01 to S09 (and P02). The scenario file says who
 * wants what; the tests here supply the clicks. What Symlit cannot do yet is stated with notYet().
 */

const attribute = (id: string, name: string, type: string, rest: object = {}) => ({ id, name, type, visibility: "public", value: "", ...rest });
const part = (id: string, label: string, attributes: object[], x = 0) => ({
  id, type: "part", position: { x, y: 200 }, data: { label, attributes },
});

async function openModel(page: Page, request: APIRequestContext, nodes: Array<{ id: string; type: string }>, projectType: "instance" | "metamodel" = "instance") {
  const created = await createProjectWithViews(request, { name: unique("Scenario"), projectType, views: [{ name: "Main", nodes: nodes.map((node) => (projectType === "metamodel" ? { ...node, type: "partdef" } : node)), edges: [] }] });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await expect(page.locator(".react-flow__node")).toHaveCount(nodes.length);
}

const tank = () => [
  part("tank", "Tank", [
    attribute("in", "inflow", "number", { value: "10", unit: "m³/h" }),
    attribute("out", "outflow", "number", { value: "12", unit: "m³/h" }),
    attribute("start", "start", "number", { value: "20", unit: "m³" }),
    attribute("net", "net", "derived", { formula: "[inflow] - [outflow]" }),
    attribute("level", "level", "stock", { unit: "m³", formula: "starts at [start] changes by [inflow] - [outflow] per h" }),
  ]),
];

test("S01 does the bike get too heavy: parts, a total that follows, a warning", async ({ page }) => {
  await test.step("Given an empty model and no metamodel", () => newProject(page, { name: unique("Bike"), kind: "Model" }));

  await test.step("When the bike and its frame are placed, weighed and related", async () => {
    const object = page.locator('[data-sidebar="sidebar"]').getByText("Object", { exact: true });
    await object.click();
    await expect(page.locator(".react-flow__node")).toHaveCount(1);
    await object.click();
    await expect(page.locator(".react-flow__node")).toHaveCount(2);
    await notYet(495, "new elements leave room for the line between them", async () => {
      const [first, second] = await page.locator(".react-flow__node").evaluateAll((cards) => cards.map((element) => {
        const { top, bottom, left, right } = element.getBoundingClientRect();
        return { top, bottom, left, right };
      }));
      const gap = Math.max(first.top - second.bottom, second.top - first.bottom, first.left - second.right, second.left - first.right);
      expect(gap).toBeGreaterThan(40);
    });

    await openEditor(page, "New Object 1");
    await page.getByTestId("input-node-label").fill("Frame");
    await addAttribute(page, { name: "mass", value: 3.2 });
    await saveEditor(page);
    await openEditor(page, "New Object 2");
    await page.getByTestId("input-node-label").fill("Bike");
    await addAttribute(page, { name: "total mass", type: "Related Formula", formula: 'sum([mass] of "consists of")' });
    await saveEditor(page);

    // Apart, as a person would pull them: the bike to the left of its frame.
    const bike = (await card(page, "Bike").boundingBox())!;
    const frame = (await card(page, "Frame").boundingBox())!;
    const grip = { x: bike.x + 50, y: bike.y + bike.height * 0.7 };
    await page.mouse.move(grip.x, grip.y);
    await page.mouse.down();
    await page.mouse.move(frame.x - 340 + 50, frame.y + frame.height * 0.7, { steps: 10 });
    await page.mouse.up();
    await connect(page, "Bike", "right", "Frame", "left");
    await openRelationship(page);
    await page.getByTestId("edge-attribute-panel").getByRole("textbox").first().fill("consists of");
    await page.getByTestId("edge-attribute-panel").getByText("Composition", { exact: true }).click();
    await saveRelationship(page);
  });

  await test.step("Then the total is worked out and follows a change", async () => {
    await openEditor(page, "Bike");
    await expect(attributeRow(page, "total mass")).toContainText("3.2");
    await page.getByTestId("button-cancel-attributes").click();
    await openEditor(page, "Frame");
    await setValues(page, { mass: 26 });
    await saveEditor(page);
    await openEditor(page, "Bike");
    await expect(attributeRow(page, "total mass")).toContainText("26");
    await page.getByTestId("button-cancel-attributes").click();
  });

  await test.step("Then a bike above 25 kg is pointed out, and nothing else", async () => {
    await saveDiagram(page);
    await page.locator('[data-sidebar="sidebar"]').getByText("Model rules", { exact: true }).click();
    await addRule(page, { name: "Too heavy", choices: [[3, "total mass"], [4, "is greater than"], [5, "report an issue"]], value: "25" });
    await page.getByTestId("model-rules-panel").getByRole("button", { name: /close/i }).click();
    const issues = await validate(page);
    expect(issues.join("\n")).toContain("Too heavy");
    // Relationships between built-in types are accepted (#487).
    expect(issues.join("\n")).not.toContain("is not allowed for");
  });
});

test("S02 values from a datasheet: what is typed is what is kept", async ({ page, request }) => {
  await openModel(page, request, [part("pump", "Pump", [])]);
  await openEditor(page, "Pump");
  await page.getByTestId("button-add-attribute").click();
  const dialog = page.getByTestId("attribute-editor-dialog");
  const value = dialog.locator('input[data-testid^="input-attr-value-"]');

  const type = async (text: string) => {
    await value.fill("");
    await value.click();
    await page.keyboard.type(text);
  };
  await type("3.2");
  await expect(value).toHaveValue("3.2");
  await type("3,2");
  // 3,2 typed in an English browser is 3.2, not 32, once the field is left (#483).
  await expect(value).toHaveValue("3,2");
  await page.keyboard.press("Tab");
  await expect(value).toHaveValue("3.2");
  // 1200 to some and 1.2 to others: asked about, not guessed.
  await type("1,200");
  await expect(dialog).toContainText("Can mean two numbers: write 1200 or 1.2.");
  await type("0,05");
  await expect(dialog).not.toContainText("two numbers");

  const unit = dialog.getByRole("button", { name: /No unit|·/ });
  const pick = async (symbol: string) => {
    await unit.click();
    await page.keyboard.type(symbol);
    await page.keyboard.press("Enter");
    await expect(page.getByPlaceholder("Search: kg, energy, metre…")).toHaveCount(0);
  };
  await pick("kg");
  await expect(unit).toContainText("kilogram");
  await pick("kW");
  // Typing kW and Enter gives kW (#484).
  await expect(unit).toContainText("kilowatt ·");
});

test("S03 does the tank run dry: the level hour by hour, before and after a change", async ({ page, request }) => {
  await openModel(page, request, tank());
  await card(page, "Tank").click();

  await test.step("When the tank is looked at over a day", async () => {
    const dialog = await openFromSidebar(page, "Balance spaces");
    await dialog.getByRole("button", { name: "New balance space" }).click();
    await dialog.getByRole("textbox").first().fill("Supply");
    await dialog.getByText("Over a time span").click();
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await dialog.getByTestId("button-balance-curves-table").click();
  });

  const hour = (at: string) => page.getByTestId("balance-curves-table").locator(`tr:has(> :first-child:text-is("${at}"))`);
  await test.step("Then it is empty after 10 hours", async () => {
    await expect(hour("5")).toContainText("10");
    await expect(hour("24")).toContainText("-28");
    await closeDialog(page);
    await openEditor(page, "Tank");
    await expect(attributeRow(page, "level")).toContainText("-28");
  });

  await test.step("When the pump is turned up to 14, then the level follows everywhere", async () => {
    await setValues(page, { inflow: 14 });
    await saveEditor(page);
    // Not saved yet: the balance says that it does not count the change, and offers to save.
    let dialog = await openFromSidebar(page, "Balance spaces");
    await expect(dialog.getByTestId("balance-unsaved")).toBeVisible();
    await dialog.getByTestId("button-balance-save-diagram").click();
    await expect(dialog.getByTestId("balance-unsaved")).toBeHidden();
    await closeDialog(page);
    await openEditor(page, "Tank");
    await expect(attributeRow(page, "level")).toContainText("68");
    await page.getByTestId("button-cancel-attributes").click();
    dialog = await openFromSidebar(page, "Balance spaces");
    // The dialog remembers whether the table was open.
    if (!(await dialog.getByTestId("balance-curves-table").isVisible())) await dialog.getByTestId("button-balance-curves-table").click();
    await expect(hour("0")).toContainText("20");
    // The balance space follows a saved change (#485).
    await expect(hour("24")).toContainText("68");
  });
});

test("S04 a risk got worse: the form, the number and the Excel file follow", async ({ page }) => {
  await newProject(page, { template: "Process FMEA" });
  await expect(card(page, "Gasket missing").first()).toBeVisible();
  const untouched = await validate(page);
  // The untouched template passes its own check (#488).
  expect(untouched.join("\n")).not.toContain("unknown kind");

  const row = page.getByTestId("sheet-table").getByRole("row").filter({ hasText: "Worn bit" });
  let sheet = await openFromSidebar(page, "Sheets");
  await expect(row).toContainText("108");
  // The cause stands in another diagram than the open one: a double click, as in Excel, leads there (#493).
  await sheet.getByText("Worn bit").dblclick();
  await expect(page.getByTestId("node-attribute-panel")).toBeVisible();
  await expect(page.getByTestId("input-node-label")).toHaveValue("Worn bit");
  await setValues(page, { occurrence: 6 });
  await saveEditor(page);
  await saveDiagram(page);

  sheet = await openFromSidebar(page, "Sheets");
  await expect(row).toContainText("162");
  const download = page.waitForEvent("download");
  await sheet.getByTestId("button-sheet-download").click();
  expect((await download).suggestedFilename()).toMatch(/\.xlsx$/);
  await closeDialog(page);
  expect((await validate(page)).join("\n")).toContain("no action is planned");
});

test("S05 which requirement is not covered: the answer is complete", async ({ page }) => {
  await newProject(page, { template: "Requirements fulfilment" });
  await expect(card(page, "Cargo box").first()).toBeVisible();

  // Pressed once, where the project opens. The uncovered requirement is in the next diagram.
  await validate(page);
  // Validate does not give an all-clear while another diagram has issues, and leads there (#486).
  await expect(page.getByText(/^2 other diagrams have issues: Regulator \(\d+\), Fleet operator \(\d+\)\.$/).first()).toBeVisible();
  await expect(page.getByTestId("button-open-diagram-with-issues")).toHaveText("Open Regulator");

  const sheet = await openFromSidebar(page, "Sheets");
  await expect(sheet.getByTestId("sheet-table").getByRole("row").filter({ hasText: "Front and rear lights" })).toContainText("not allocated");
  await closeDialog(page);

  await page.getByRole("tab", { name: "Diagrams" }).click();
  await page.locator('[data-sidebar="sidebar"]').getByText("Regulator").click();
  await expect(card(page, "Front and rear lights").first()).toBeVisible();
  expect((await validate(page)).join("\n")).toContain("No system element satisfies this requirement yet");
});

test("P02 a requirement nobody covers: a diagram of one's own is checked too", async ({ page }) => {
  await newProject(page, { template: "Requirements fulfilment" });
  await page.getByRole("tab", { name: "Diagrams" }).click();
  await page.getByRole("button", { name: "Create view" }).click();
  await page.getByRole("dialog").getByRole("textbox").first().fill("Bike light");
  await page.getByRole("dialog").getByRole("button", { name: /^Create/ }).click();
  await expect(page.getByText("This diagram is empty")).toBeVisible();
  await page.getByRole("tab", { name: "Add elements" }).click();
  await page.locator('[data-sidebar="sidebar"]').getByText("System requirement", { exact: true }).click();
  await expect(card(page, "New System requirement").first()).toBeVisible();

  const issues = await validate(page);
  // The template's rules hold in a new diagram (#498).
  expect(issues.join("\n")).toContain("No system element satisfies this requirement yet");
});

test("P02 a line drawn the wrong way round can be turned, and one sees it", async ({ page, request }) => {
  await openModel(page, request, [part("a", "Housing", [], 0), part("b", "Survives rain", [], 500)]);
  await connect(page, "Housing", "right", "Survives rain", "left");
  const line = page.locator(".react-flow__edge-path").last();
  const arrowAt = () => line.evaluate((path) => {
    const drawn = path as SVGPathElement;
    const at = path.getAttribute("marker-end") ? drawn.getPointAtLength(drawn.getTotalLength()) : drawn.getPointAtLength(0);
    return Math.round(at.x / 50);
  });
  const before = await arrowAt();
  const middle = await line.evaluate((path) => {
    const { left, right, top, bottom } = path.getBoundingClientRect();
    return { x: (left + right) / 2, y: (top + bottom) / 2 };
  });
  await page.mouse.click(middle.x, middle.y);
  const from = () => page.locator(".react-flow__edge").last().getAttribute("aria-label");
  const fromBefore = await from();
  await page.locator('[title="Reverse edge direction"]').click();
  await expect.poll(from).not.toBe(fromBefore);
  await page.waitForTimeout(300); // the line and its arrowhead are redrawn one after the other
  // The arrowhead moves to the other end (#499).
  expect(await arrowAt()).not.toBe(before);
});

test("S06 heating month by month: a value for each month and a total", async ({ page }) => {
  const types = unique("House types");
  await newProject(page, { name: types, kind: "Metamodel" });
  const lists = await openFromSidebar(page, "Lists");
  await lists.getByTestId("button-value-list-new").click();
  await lists.getByTestId("input-value-list-name-0").fill("Months");
  await lists.getByTestId("input-list-entry-new-0").fill("January, February, March");
  await page.keyboard.press("Enter");
  await lists.getByTestId("button-value-lists-save").click();
  await expect(lists).toBeHidden();

  await page.locator('[data-sidebar="sidebar"]').getByText("Object", { exact: true }).click();
  await openEditor(page, "New Object");
  await page.getByTestId("input-node-label").fill("House");
  await page.getByTestId("button-add-attribute").click();
  const dialog = page.getByTestId("attribute-editor-dialog");
  await dialog.locator('[data-testid^="input-attr-name-"]').fill("heating");
  await dialog.getByText("One value", { exact: true }).click();
  await page.getByRole("option", { name: "A value for each of Months" }).click();
  await page.getByTestId("button-attribute-done").click();
  await addAttribute(page, { name: "winter", type: "Derived Formula", formula: "sum([heating])" });
  await saveEditor(page);
  await saveDiagram(page);

  await newProject(page, { name: unique("My house"), kind: "Model", types });
  await page.locator('[data-sidebar="sidebar"]').getByText("House", { exact: true }).click();
  await openEditor(page, "New House");
  for (const [month, value] of [["January", "1200"], ["February", "1000"], ["March", "800"]]) {
    await page.getByTestId("node-attribute-panel").getByLabel(new RegExp(month)).fill(value);
  }
  await expect(attributeRow(page, "winter")).toContainText("3000");
  // A row copied from a spreadsheet fills the months, rather than one of them with all its digits (#483).
  await page.getByTestId("node-attribute-panel").getByLabel(/January/).evaluate((field) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", "1.200,5\t1000\t900");
    field.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  });
  await expect(attributeRow(page, "winter")).toContainText("3100.5");

  await page.getByTestId("input-node-label").fill("Our house");
  await page.keyboard.press("Escape");
  // Escape does not throw away what was typed without asking (#492).
  const question = page.getByRole("alertdialog");
  await expect(question).toContainText("Apply your changes?");
  await question.getByRole("button", { name: "Keep editing" }).click();
  await expect(question).toBeHidden();
  await expect(page.getByTestId("input-node-label")).toHaveValue("Our house");
  await expect(attributeRow(page, "winter")).toContainText("3100.5");
  await page.keyboard.press("Escape");
  await question.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByTestId("node-attribute-panel")).toBeHidden();
  await expect(card(page, "Our house")).toBeVisible();
});

test("S07 a parts list from Excel: values in a table, and rows to add", async ({ page, request }) => {
  await openModel(page, request, ["Bracket", "Bolt", "Cover"].map((name, index) => part(name, name, [attribute(`mass-${index}`, "mass", "number", { value: "1", unit: "kg" })], index * 300)));
  await page.getByRole("button", { name: "Table", exact: true }).click();
  const mass = tableCell(page, "Bolt", "mass").locator("input");
  await mass.fill("0.05");
  await mass.press("Tab");
  await saveDiagram(page);
  await page.reload();
  await page.getByRole("button", { name: "Table", exact: true }).click();
  await expect(tableCell(page, "Bolt", "mass").locator("input")).toHaveValue("0.05");
  // More parts, by keyboard alone: name, Enter to the button, Enter for the next row (#489).
  await page.getByRole("button", { name: "Add element" }).press("Enter");
  for (const name of ["Washer", "Nut"]) {
    await page.keyboard.type(name);
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
  }
  await page.keyboard.type("Gasket");
  await saveDiagram(page);
  await page.reload();
  await expect(page.locator(".react-flow__node")).toHaveCount(6);
  for (const name of ["Washer", "Nut", "Gasket"]) await expect(card(page, name)).toBeVisible();
});

test("S08 changing my mind: a new name keeps the numbers", async ({ page, request }) => {
  const [given] = tank();
  const entered = { ...given, data: { ...given.data, attributes: given.data.attributes.slice(0, 3) } };
  await openModel(page, request, [entered], "metamodel");
  // The formulas are written in the editor, as a person writes them: that is what ties them to the attributes.
  await openEditor(page, "Tank");
  await addAttribute(page, { name: "net", type: "Derived Formula", formula: "[inflow] - [outflow]" });
  await addAttribute(page, { name: "level", type: "Stock", formula: "starts at [start] changes by [inflow] - [outflow] per h" });
  await saveEditor(page);
  const dialog = await openAttribute(page, "Tank", "inflow");
  await dialog.locator('[data-testid^="input-attr-name-"]').fill("supply");
  await page.getByTestId("button-attribute-done").click();
  await expect(attributeRow(page, "net")).toContainText("-2");
  // A Stock's formula follows the new name as well (#490).
  await expect(attributeRow(page, "level")).not.toContainText("Invalid formula");
  await page.getByTestId("node-attribute-panel").getByText("level", { exact: true }).click();
  await expect(page.getByTestId("attribute-editor-dialog").locator('[data-testid^="input-attr-formula-"]')).toHaveValue(
    "starts at [start] changes by [supply] - [outflow] per h",
  );
  await page.getByTestId("button-attribute-done").click();
  await saveEditor(page);
});

test("S08 changing my mind: what was deleted comes back", async ({ page, request }) => {
  await openModel(page, request, tank(), "metamodel");
  await card(page, "Tank").click();
  await page.keyboard.press("Delete");
  const question = page.getByRole("alertdialog");
  await expect(question).toBeVisible();
  // The question does not claim that deleting is final (#491).
  await expect(question).toContainText("brings it back");
  await question.getByRole("button", { name: "Delete" }).click();
  await expect(card(page, "Tank")).toHaveCount(0);
  await page.keyboard.press("Control+z");
  await expect(card(page, "Tank")).toHaveCount(1);
});

test("S09 on a small laptop: the whole picture, nothing behind a button", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await newProject(page, { template: "Requirements fulfilment" });
  await expect(card(page, "Cargo box").first()).toBeVisible();
  await page.getByRole("button", { name: "Fit view" }).click();
  await notYet(494, "no card lies under the toolbar", async () => {
    await expect
      .poll(async () => {
        const toolbar = (await page.getByRole("button", { name: "Validate", exact: true }).boundingBox())!;
        const tops = await page.locator(".react-flow__node").evaluateAll((cards) => cards.map((element) => element.getBoundingClientRect().top));
        return Math.min(...tops) - (toolbar.y + toolbar.height);
      }, SOON)
      .toBeGreaterThanOrEqual(0);
  });
});
