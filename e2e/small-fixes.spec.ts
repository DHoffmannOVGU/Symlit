import { expect, test } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";
import { attributeRow, newProject, unique } from "./support/scenarios";
import { addAttribute, card, openEditor, saveEditor, waitForStillCanvas } from "./support/tutorial";

// Small things people stumbled over in the user tests.

const part = (id: string, x: number, attributes: object[] = []) => ({
  id, type: "part", position: { x, y: 200 }, data: { label: id, type: "Object", typeId: "__default_part__", attributes },
});

test("a line let go on the empty canvas makes an ordinary element, and Ctrl+A selects them all", async ({ page }) => {
  await newProject(page, { name: unique("Pumps"), kind: "Model" });
  await page.locator('[data-sidebar="sidebar"]').getByText("Object", { exact: true }).click();
  await waitForStillCanvas(page);
  const handle = (await page.locator('.react-flow__node .react-flow__handle[data-handlepos="bottom"]').boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + 10, handle.y + 160, { steps: 5 });
  // No rest: a line that leads somewhere is meant (#518).
  await page.mouse.up();
  await expect(page.getByText("Create element", { exact: true })).toBeVisible();
  await expect(page.getByText("No valid target types")).toHaveCount(0);
  await page.getByRole("button", { name: "Object (default)" }).click();
  await expect(page.locator(".react-flow__node")).toHaveCount(2);

  await page.locator(".react-flow__pane").click({ position: { x: 20, y: 400 } });
  await expect(page.locator(".react-flow__node.selected")).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+a");
  await expect(page.locator(".react-flow__node.selected")).toHaveCount(2);

  await page.getByTestId("button-toolbar-table").click();
  const table = page.getByTestId("canvas-table-mode");
  await expect(table.getByTestId("table-element-row")).toHaveCount(2);
  await expect(table.getByText("Unmapped")).toHaveCount(0);
  // A line without a label has an empty field, not an id (#501).
  await expect(table.getByRole("textbox", { name: "Label", exact: true })).toHaveValue("");
  // The help is here too, and begins with the words (#610).
  await page.getByTestId("button-toolbar-help").click();
  await expect(page.getByTestId("help-words")).toContainText("A type is a kind of thing");
});

test("a line let go beside a handle relates the two elements and does not ask for a new one", async ({ page, request }) => {
  const created = await createProjectWithViews(request, {
    name: unique("Pumps"), projectType: "instance",
    views: [{ name: "Main", nodes: [part("Tank", 0), part("Pump", 500)], edges: [] }],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await waitForStillCanvas(page);
  const middle = async (name: string, side: string) => {
    const box = (await card(page, name).locator(`.react-flow__handle[data-handlepos="${side}"]`).first().boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const [from, to] = [await middle("Tank", "right"), await middle("Pump", "left")];
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  // Near enough for the line to snap to the handle, on the empty canvas all the same.
  await page.mouse.move(to.x - 18, to.y, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
  await expect(page.getByText("Create element", { exact: true })).toHaveCount(0);
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
});

test("the table says it shows one diagram, and stays open in the next", async ({ page, request }) => {
  const created = await createProjectWithViews(request, {
    name: unique("Wind farm"), projectType: "instance",
    views: [{ name: "Substation", nodes: [part("Transformer", 0)], edges: [] }, { name: "Array", nodes: [part("T1", 0), part("T2", 400)], edges: [] }],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await page.getByTestId("button-toolbar-table").click();
  await expect(page.getByText(/1 of 1 element in this diagram, (3 in the model|one of 2 in the model)/)).toBeVisible();
  await page.getByRole("tab", { name: "Diagrams" }).click();
  await page.locator('[data-sidebar="sidebar"]').getByText("Array", { exact: true }).click();
  await expect(page.getByTestId("canvas-table-mode").getByTestId("table-element-row")).toHaveCount(2);
});

test("a number can be typed with its unit, and Enter in a value finishes", async ({ page }) => {
  await newProject(page, { name: unique("Trailer"), kind: "Model" });
  await page.locator('[data-sidebar="sidebar"]').getByText("Object", { exact: true }).click();
  await openEditor(page, "New Object 1");
  await addAttribute(page, { name: "load", value: 1 });
  const row = attributeRow(page, "load");
  const value = row.getByRole("textbox", { name: "load value" });
  await value.fill("1000 kg");
  await value.press("Enter");
  await expect(value).toHaveValue("1000");
  await expect(row.getByText("kg", { exact: true })).toBeVisible();
  // Another unit is asked about, never changed without a word.
  await value.fill("2 t");
  await value.blur();
  await expect(row.getByText("The unit here is kg.")).toBeVisible();
  await row.getByRole("button", { name: "Write 2000 kg" }).click();
  await expect(value).toHaveValue("2000");
  await value.press("Enter");
  await expect(page.getByTestId("node-attribute-panel")).toBeHidden();
  await openEditor(page, "New Object 1");
  await expect(value).toHaveValue("2000");
  await saveEditor(page);
});

test("Validate's list says when it is out of date, and does not cover what it leads to", async ({ page, request }) => {
  const created = await createProjectWithViews(request, {
    name: unique("Halls"), projectType: "instance",
    views: [{ name: "Hall", nodes: ["Saw", "Press", "Lathe"].map((id, index) => part(id, index * 420, [{ id: "p", name: "power", type: "number", value: "9", unit: "kW" }])), edges: [] }],
  });
  const { project, firstViewId } = await created.json();
  const rule = { id: "r", name: "Not above 5", enabled: true, targetType: "all", expression: "[power] > 5", outcome: { kind: "issue", severity: "warning" } };
  expect((await request.patch(`/api/views/${firstViewId}`, { data: { modelRules: [rule] } })).ok()).toBe(true);
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await page.getByTestId("button-toolbar-validate").click();
  const panel = page.getByTestId("validation-results");
  await expect(panel.getByTestId("validation-out-of-date")).toHaveCount(0);
  await panel.getByRole("button", { name: /Lathe/ }).click();
  await waitForStillCanvas(page);
  const [list, lathe] = [(await panel.boundingBox())!, (await card(page, "Lathe").boundingBox())!];
  expect(lathe.x + lathe.width).toBeLessThanOrEqual(list.x);

  await openEditor(page, "Lathe");
  await attributeRow(page, "power").getByRole("textbox").fill("4");
  await saveEditor(page);
  await expect(panel.getByTestId("validation-out-of-date")).toBeVisible();
  await panel.getByTestId("button-validate-again").click();
  await expect(panel.getByTestId("validation-out-of-date")).toHaveCount(0);
  await expect(panel.getByRole("button", { name: /Lathe/ })).toHaveCount(0);
});

test("a pattern's number of elements follows a save", async ({ page, request }) => {
  const project = await (await request.post("/api/projects", { data: { name: unique("Station"), projectType: "instance" } })).json();
  await request.post(`/api/projects/${project.id}/views`, { data: { name: "Plant" } });
  const made = await request.post(`/api/projects/${project.id}/patterns`, {
    data: { name: "Pump station", nodes: [{ nodeId: "a", type: "part", position: { x: 0, y: 0 }, data: { label: "Pump", type: "Object" } }], edges: [] },
  });
  expect(made.status()).toBe(201);
  const [pattern] = await (await request.get(`/api/projects/${project.id}/patterns`)).json();
  await page.goto(`/project/${project.id}/view/${pattern.id}`);
  await expect(card(page, "Pump")).toBeVisible();
  const listed = page.waitForResponse((response) => response.url().endsWith(`/api/projects/${project.id}/patterns`) && response.request().method() === "GET");
  await page.locator('[data-sidebar="sidebar"]').getByText("Object", { exact: true }).first().click();
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
  await page.keyboard.press("ControlOrMeta+s");
  expect((await (await listed).json())[0].elementCount).toBeGreaterThan(0);
  await expect(page.getByTestId("diagram-save-status")).toHaveText("All changes saved");
  await expect.poll(async () => (await (await request.get(`/api/projects/${project.id}/patterns`)).json())[0].elementCount).toBe(2);
});

test("a new rule comes into view with the cursor in its text, and the examples fit a model without a metamodel", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 700 });
  await newProject(page, { name: unique("Streets"), kind: "Model" });
  await page.locator('[data-sidebar="sidebar"]').getByText("Object", { exact: true }).click();
  await expect(card(page, "New Object 1")).toBeVisible();
  await page.getByTestId("button-model-rules").click();
  const rules = page.getByTestId("model-rules-panel");
  for (let count = 1; count <= 3; count += 1) {
    await page.getByTestId("button-add-rule").click();
    const added = rules.getByTestId("model-rule").nth(count - 1);
    await expect(added.locator("textarea")).toBeFocused();
    await expect(added.locator("textarea")).toBeInViewport();
  }
  await expect(rules.getByText(/^for Drone/)).toHaveCount(0);
  await expect(rules.getByText(/^for Battery/)).toHaveCount(0);
});

test("many elements added one after the other each come into sight", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 700 });
  await newProject(page, { name: unique("Crowd"), kind: "Model" });
  for (let count = 1; count <= 9; count += 1) {
    await page.locator('[data-sidebar="sidebar"]').getByText("Object", { exact: true }).click();
    await expect(card(page, `New Object ${count}`)).toBeInViewport({ ratio: 0.9 });
  }
});

test("Validate's list closes when it leads to another diagram, and is not called out of date there (#693)", async ({ page, request }) => {
  const created = await createProjectWithViews(request, {
    name: unique("Stores"), projectType: "instance",
    views: [
      { name: "Hall", nodes: ["Saw", "Press"].map((id, index) => part(id, index * 420, [{ id: "p", name: "power", type: "number", value: "9", unit: "kW" }])), edges: [] },
      { name: "Stores", nodes: [part("Fridge", 0, [{ id: "p", name: "power", type: "number", value: "9", unit: "kW" }])], edges: [] },
    ],
  });
  const { project, firstViewId } = await created.json();
  const rule = { id: "r", name: "Not above 5", enabled: true, targetType: "all", expression: "[power] > 5", outcome: { kind: "issue", severity: "warning" } };
  const views = await (await request.get(`/api/projects/${project.id}/views`)).json();
  for (const view of views) expect((await request.patch(`/api/views/${view.id}`, { data: { modelRules: [rule] } })).ok()).toBe(true);
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await page.getByTestId("button-toolbar-validate").click();
  const panel = page.getByTestId("validation-results");
  await expect(panel).toBeVisible();
  await expect(panel.getByTestId("validation-out-of-date")).toHaveCount(0);
  await panel.getByRole("button", { name: /Stores/ }).click();
  await expect(card(page, "Fridge").first()).toBeVisible();
  // The list of the first diagram does not stay open over the second one.
  await expect(page.getByTestId("validation-results")).toHaveCount(0);
  await page.getByTestId("button-toolbar-validate").click();
  await expect(page.getByTestId("validation-results")).toBeVisible();
  await expect(page.getByTestId("validation-results").getByTestId("validation-out-of-date")).toHaveCount(0);
  await expect(page.getByTestId("validation-results")).toContainText("Fridge");
});
