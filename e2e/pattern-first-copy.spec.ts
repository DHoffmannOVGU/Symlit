import { expect, test, type Page } from "@playwright/test";

// Saving a pattern makes the elements it is saved from its first copy
// (docs/decisions/patterns.md, F1 to F3; #536): one station drawn, one
// inserted, and a change of the pattern reaches both.

const element = (page: Page, label: string) => page.locator(".react-flow__node", { hasText: label });

async function drawnStation(page: Page) {
  const suffix = `${Date.now()}-${Math.round(Math.random() * 1e6)}`;
  const project = await (await page.request.post("/api/projects", { data: { name: `Pumps ${suffix}`, projectType: "instance" } })).json();
  const view = await (await page.request.post(`/api/projects/${project.id}/views`, { data: { name: "Pumps" } })).json();
  const node = (id: string, label: string, x: number) => ({ id: `${id}-${suffix}`, type: "part", position: { x, y: 0 }, data: { label, type: "Object" } });
  const nodes = [node("pump", "Pump", 0), node("motor", "Motor", 350)];
  await page.request.post(`/api/views/${view.id}/sync`, {
    data: { nodes, edges: [{ id: `drives-${suffix}`, source: nodes[1].id, target: nodes[0].id, edgeType: "association", data: { label: "drives" } }] },
  });
  await page.goto(`/project/${project.id}/view/${view.id}`);
  await expect(element(page, "Pump")).toBeVisible();
  return { project };
}

async function openSaveDialog(page: Page) {
  await element(page, "Pump").click({ position: { x: 12, y: 12 } });
  await element(page, "Motor").click({ modifiers: ["ControlOrMeta"], position: { x: 12, y: 12 } });
  await page.getByTestId("button-toolbar-save-pattern").click();
  await page.getByRole("dialog").getByLabel("Name").fill("Station");
}

async function savePattern(page: Page) {
  await page.getByRole("dialog").getByRole("button", { name: "Save Pattern" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
}

test("a change of the pattern reaches the station it was saved from and the one inserted", async ({ page }) => {
  const { project } = await drawnStation(page);
  await openSaveDialog(page);
  await expect(page.getByTestId("checkbox-pattern-first-copy")).toBeChecked();
  // Without a name for the drawn station, copies are not asked for theirs. The message says where the pattern went (#517).
  await savePattern(page);
  await expect(page.getByText('Saved as the pattern "Station"', { exact: true })).toBeVisible();
  await expect(page.getByText("It is on the Diagrams tab, under Patterns.", { exact: false }).first()).toBeVisible();
  const updateButton = page.getByTestId("button-toolbar-update-from-pattern");
  await expect(updateButton).toBeVisible();

  // The link is one undo step.
  await page.keyboard.press("ControlOrMeta+z");
  await expect(updateButton).toBeHidden();
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(updateButton).toBeVisible();

  await page.getByRole("tab", { name: "Diagrams" }).click();
  const entry = page.locator('[data-sidebar="sidebar"] li', { hasText: "Station" });
  await entry.hover();
  await entry.locator('[data-testid^="button-insert-pattern-"]').click();
  await expect(element(page, "Pump")).toHaveCount(2);
  await page.getByTestId("button-save-diagram-header").click();
  await expect(page.getByTestId("diagram-save-status")).toContainText("All changes saved");

  const [pattern] = await (await page.request.get(`/api/projects/${project.id}/patterns`)).json();
  const flow = await (await page.request.get(`/api/views/${pattern.id}/flow`)).json();
  const pump = flow.nodes.find((node: { data: { label: string } }) => node.data.label === "Pump");
  const meter = `meter-${pattern.id}-${Date.now()}`;
  const changed = await page.request.post(`/api/views/${pattern.id}/sync`, {
    data: {
      nodes: [...flow.nodes, { id: meter, type: "part", position: { x: 0, y: 300 }, data: { label: "Flow meter", type: "Object" } }],
      edges: [...flow.edges, { id: `has-${meter}`, source: pump.id, target: meter, edgeType: "association", data: { label: "has" } }],
    },
  });
  expect(changed.ok()).toBe(true);

  await page.reload();
  await expect(element(page, "Pump")).toHaveCount(2);
  await updateButton.click();
  const dialog = page.getByTestId("pattern-update-dialog");
  await expect(dialog.locator('[data-testid^="pattern-update-insertion-"]')).toHaveCount(2);
  await page.getByTestId("button-apply-pattern-update").click();
  await expect(element(page, "Flow meter")).toHaveCount(2);
  await expect(page.locator(".react-flow__edge")).toHaveCount(4);
});

test("unticked, the drawing stays on its own", async ({ page }) => {
  await drawnStation(page);
  await openSaveDialog(page);
  await page.getByTestId("checkbox-pattern-first-copy").click();
  await savePattern(page);
  await expect(page.getByTestId("button-toolbar-update-from-pattern")).toBeHidden();
  await expect(page.getByTestId("diagram-save-status")).toContainText("All changes saved");
});

test("elements that follow a pattern already are not asked about again", async ({ page }) => {
  await drawnStation(page);
  await openSaveDialog(page);
  await savePattern(page);
  await expect(page.getByTestId("button-toolbar-update-from-pattern")).toBeVisible();
  await page.getByTestId("button-toolbar-save-pattern").click();
  await expect(page.getByTestId("text-pattern-already-following")).toHaveText("2 elements already follow another pattern and will keep doing so.");
  await expect(page.getByTestId("checkbox-pattern-first-copy")).toHaveCount(0);
});

test("a pattern can take the whole diagram, with nothing or one element selected (#517)", async ({ page }) => {
  const { project } = await drawnStation(page);
  const dialog = page.getByRole("dialog");
  // One element selected: that one, or all of them.
  await element(page, "Pump").click({ position: { x: 12, y: 12 } });
  await page.getByTestId("button-toolbar-save-pattern").click();
  await expect(page.getByTestId("radio-pattern-selection")).toBeChecked();
  await expect(dialog).toContainText("Saving 1 element and 0 relationships.");
  await page.getByTestId("radio-pattern-diagram").check();
  await expect(dialog).toContainText("Saving 2 elements and 1 relationship.");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();

  // Nothing selected: the whole diagram, and it says so.
  await page.keyboard.press("Escape");
  await page.locator(".react-flow__pane").click({ position: { x: 15, y: 300 } });
  await expect(page.locator(".react-flow__node.selected")).toHaveCount(0);
  await page.getByTestId("button-toolbar-save-pattern").click();
  await expect(page.getByTestId("text-pattern-whole-diagram")).toBeVisible();
  await dialog.getByLabel("Name").fill("Station");
  await savePattern(page);
  const patterns = await (await page.request.get(`/api/projects/${project.id}/patterns`)).json();
  const saved = await (await page.request.get(`/api/views/${patterns[0].id}/flow`)).json();
  expect(saved.nodes.map((node: { data: { label: string } }) => node.data.label).sort()).toEqual(["Motor", "Pump"]);
  expect(saved.edges).toHaveLength(1);

  // The puzzle button finds the pattern although it has no slot, and inserts a copy (#517).
  await element(page, "Pump").click({ position: { x: 12, y: 12 } });
  await page.getByTestId("button-toolbar-complete-with-pattern").click();
  const insert = page.getByTestId("pattern-insert-dialog");
  await expect(insert).toContainText("No pattern has a slot this element fits, so a copy goes in beside it.");
  await page.getByTestId("select-pattern-to-complete").selectOption({ label: "Station" });
  await page.getByTestId("button-insert-named-pattern").click();
  await expect(insert).toBeHidden();
  await expect(element(page, "Pump")).toHaveCount(2);
  await expect(element(page, "Motor")).toHaveCount(2);
});

const labelsIn = async (page: Page, viewId: number) =>
  (await (await page.request.get(`/api/views/${viewId}/flow`)).json()).nodes.map((node: { data: { label: string } }) => node.data.label).sort();

test("naming the drawn station names its parts, asks for each copy's name, and names a later part too (#517)", async ({ page }) => {
  const { project } = await drawnStation(page);
  await openSaveDialog(page);
  await page.getByTestId("input-pattern-first-copy-name").fill("North");
  await expect(page.getByTestId("text-pattern-copy-names")).toContainText("Pump North");
  await savePattern(page);
  await expect(element(page, "Pump North")).toBeVisible();
  await expect(element(page, "Motor North")).toBeVisible();
  const [pattern] = await (await page.request.get(`/api/projects/${project.id}/patterns`)).json();
  expect(await labelsIn(page, pattern.id)).toEqual(["Motor {name}", "Pump {name}"]);

  await page.getByRole("tab", { name: "Diagrams" }).click();
  // The arrow that inserts is there without pointing at the line.
  await page.getByTestId(`button-insert-pattern-${pattern.id}`).click();
  await page.getByTestId("input-pattern-copy-name").fill("South");
  await expect(page.getByTestId("text-pattern-copy-preview")).toContainText("Pump South");
  await page.keyboard.press("Enter");
  await expect(element(page, "Pump South")).toBeVisible();
  await page.getByTestId("button-save-diagram-header").click();
  await expect(page.getByTestId("diagram-save-status")).toContainText("All changes saved");

  // A flow meter added in the pattern without {name}: the diagram says so, and one click names it.
  const flow = await (await page.request.get(`/api/views/${pattern.id}/flow`)).json();
  await page.request.post(`/api/views/${pattern.id}/sync`, {
    data: { nodes: [...flow.nodes, { id: `meter-${pattern.id}-${Date.now()}`, type: "part", position: { x: 0, y: 300 }, data: { label: "Flow meter", type: "Object" } }], edges: flow.edges },
  });
  const model = page.url();
  await page.goto(`/project/${project.id}/view/${pattern.id}`);
  await expect(page.getByTestId("hint-parts-without-copy-name")).toContainText('"Flow meter" is called the same in every copy.');
  await page.getByTestId("button-add-copy-name").click();
  await expect(element(page, "Flow meter {name}")).toBeVisible();
  await expect(page.getByTestId("hint-parts-without-copy-name")).toBeHidden();
  await page.getByTestId("button-save-diagram-header").click();
  await expect(page.getByTestId("diagram-save-status")).toContainText("All changes saved");

  await page.goto(model);
  await page.getByTestId("button-toolbar-update-from-pattern").click();
  await expect(page.getByTestId("pattern-change-label")).toHaveText(["Flow meter North", "Flow meter South"]);
  await page.getByTestId("button-apply-pattern-update").click();
  await expect(element(page, "Flow meter North")).toBeVisible();
  await expect(element(page, "Flow meter South")).toBeVisible();
});

test("a name that every part has already is offered", async ({ page }) => {
  const { project } = await drawnStation(page);
  for (const label of ["Pump", "Motor"]) {
    await element(page, label).click({ position: { x: 12, y: 12 } });
    await page.keyboard.press("F2");
    await page.getByTestId("input-rename-element").fill(`North ${label}`);
    await page.keyboard.press("Enter");
  }
  await page.getByTestId("button-toolbar-save-pattern").click();
  await page.getByTestId("radio-pattern-diagram").check();
  await page.getByRole("dialog").getByLabel("Name").fill("Station");
  await page.getByTestId("button-pattern-use-suggested-name").click();
  await expect(page.getByTestId("input-pattern-first-copy-name")).toHaveValue("North");
  await savePattern(page);
  await expect(element(page, "North Pump")).toBeVisible();
  const [pattern] = await (await page.request.get(`/api/projects/${project.id}/patterns`)).json();
  expect(await labelsIn(page, pattern.id)).toEqual(["{name} Motor", "{name} Pump"]);
});
