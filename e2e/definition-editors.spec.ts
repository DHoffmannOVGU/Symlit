import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";

// Sheets, balance spaces, lists and model rules are edited in one way (#535): closing with
// changes asks as the element editor does (#492), Cancel does not, and deleting asks in the app.

const part = (id: string, label: string) => ({ id, type: "part", position: { x: 60, y: 100 }, data: { label, type: "Object", attributes: [] } });

async function open(page: Page, request: APIRequestContext, projectType: "instance" | "metamodel", stored: object = {}) {
  const type = { ...part("pump", "Pump"), type: projectType === "metamodel" ? "partdef" : "part" };
  const created = await createProjectWithViews(request, {
    name: "Pump station",
    projectType,
    views: [
      { name: "Main", nodes: [type], edges: [] },
      { name: "Second", nodes: [], edges: [] },
    ],
  });
  const { project, firstViewId } = await created.json();
  expect((await request.patch(`/api/projects/${project.id}`, { data: stored })).ok()).toBe(true);
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await expect(page.locator(".react-flow__node")).toHaveCount(1);
  const read = async () => (await request.get(`/api/projects/${project.id}`)).json();
  return { project, firstViewId, read };
}

const question = (page: Page) => page.getByTestId("unapplied-changes");

const definitions = [
  {
    noun: "sheet",
    prefix: "sheet",
    sidebar: "button-sheets",
    name: "input-sheet-name",
    field: "sheets",
    stored: { sheets: [{ id: "parts", name: "Parts", levels: [{ type: "Object", columns: [{ header: "Name", value: "name" }] }] }] },
  },
  {
    noun: "balance space",
    prefix: "balance-space",
    sidebar: "button-balance-spaces",
    name: "input-balance-space-name",
    field: "balanceSpaces",
    stored: { balanceSpaces: [{ id: "parts", name: "Parts", members: ["pump"], quantities: [{ attribute: "flow", conserved: true }] }] },
  },
];

for (const { noun, prefix, sidebar, name, field, stored } of definitions) {
  test(`a ${noun} asks before typed changes are lost, and before it is deleted`, async ({ page, request }) => {
    const { read } = await open(page, request, "instance", stored);
    const names = async () => (await read())[field].map((entry: { name: string }) => entry.name);
    const dialog = page.getByTestId(`dialog-${prefix}s`);
    const input = page.getByTestId(name);
    await page.getByTestId(sidebar).click();

    // Opened and not changed: nothing to ask.
    await dialog.getByTestId(`button-${prefix}-edit`).click();
    await expect(input).toHaveValue("Parts");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(question(page)).toBeHidden();

    // Escape with a change: keep editing, then discard.
    await page.getByTestId(sidebar).click();
    await dialog.getByTestId(`button-${prefix}-edit`).click();
    await input.fill("Bought parts");
    await page.keyboard.press("Escape");
    await expect(question(page)).toContainText(`You changed this ${noun} and did not save yet.`);
    await question(page).getByTestId("button-keep-editing").click();
    await expect(input).toHaveValue("Bought parts");
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await question(page).getByTestId("button-discard-changes").click();
    await expect(dialog).toBeHidden();
    expect(await names()).toEqual(["Parts"]);

    // What cannot be saved yet can be kept or discarded; Cancel does not ask.
    await page.getByTestId(sidebar).click();
    await dialog.getByTestId(`button-${prefix}-edit`).click();
    await input.fill("");
    await expect(dialog.getByTestId(`${prefix}-editor-error`)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(question(page).getByTestId("button-apply-changes")).toBeDisabled();
    await question(page).getByTestId("button-keep-editing").click();
    await dialog.getByTestId(`button-${prefix}-cancel`).click();
    await expect(dialog.getByTestId(`${prefix}-editor`)).toHaveCount(0);
    await expect(question(page)).toBeHidden();

    // Saved from the question.
    await dialog.getByTestId(`button-${prefix}-edit`).click();
    await input.fill("Bought parts");
    await page.keyboard.press("Escape");
    await question(page).getByTestId("button-apply-changes").click();
    await expect(dialog).toBeHidden();
    expect(await names()).toEqual(["Bought parts"]);

    await page.getByTestId(sidebar).click();
    const deleting = page.getByTestId("delete-confirm");
    await dialog.getByTestId(`button-${prefix}-delete`).click();
    await expect(deleting).toContainText(`Delete the ${noun} “Bought parts”?`);
    await deleting.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog.getByTestId(`button-${prefix}-parts`)).toBeVisible();
    await dialog.getByTestId(`button-${prefix}-delete`).click();
    await deleting.getByRole("button", { name: "Delete" }).click();
    await expect(dialog.getByTestId(`text-no-${prefix}s`)).toBeVisible();
    expect(await names()).toEqual([]);
  });
}

test("lists ask before typed changes are lost", async ({ page, request }) => {
  const { read } = await open(page, request, "metamodel", { valueLists: [{ id: "gases", name: "Gases", entries: [{ id: "hydrogen", name: "H2" }] }] });
  const dialog = page.getByTestId("dialog-value-lists");
  await page.getByTestId("button-value-lists").click();
  // An entry typed and not added yet is a change too.
  await dialog.getByTestId("input-list-entry-new-0").fill("N2");
  await page.keyboard.press("Escape");
  await expect(question(page)).toContainText("You changed these lists and did not save yet.");
  await question(page).getByTestId("button-discard-changes").click();
  await expect(dialog).toBeHidden();

  await page.getByTestId("button-value-lists").click();
  await expect(dialog.getByTestId("input-list-entry-new-0")).toHaveValue("");
  await dialog.getByTestId("input-list-entry-new-0").fill("N2");
  await page.keyboard.press("Escape");
  await question(page).getByTestId("button-apply-changes").click();
  await expect(dialog).toBeHidden();
  expect((await read()).valueLists[0].entries.map((entry: { name: string }) => entry.name)).toEqual(["H2", "N2"]);

  await page.getByTestId("button-value-lists").click();
  await dialog.getByTestId("input-value-list-name-0").fill("Fluids");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await expect(question(page)).toBeHidden();
});

test("model rules ask before the panel closes and before the diagram is left", async ({ page, request }) => {
  const { project, firstViewId } = await open(page, request, "instance");
  const panel = page.getByTestId("model-rules-panel");
  const rules = panel.getByTestId("model-rule");
  const write = async (name: string) => {
    await page.getByTestId("button-add-rule").click();
    await rules.last().getByLabel("Rule name").fill(name);
    await rules.last().getByTestId("rule-text").fill("for every element where name is set");
  };
  const stored = async () =>
    (await (await request.get(`/api/projects/${project.id}/views`)).json()).flatMap((view: { modelRules: Array<{ name: string }> }) =>
      view.modelRules.map((rule) => rule.name),
    );

  // The X and the button in the sidebar ask; discarded rules are gone.
  await page.getByTestId("button-model-rules").click();
  await write("Heavy");
  await panel.getByLabel("Close model rules").click();
  await expect(question(page)).toContainText("You changed the model rules and did not save yet.");
  await question(page).getByTestId("button-keep-editing").click();
  await expect(rules).toHaveCount(1);
  await page.getByTestId("button-model-rules").click();
  await question(page).getByTestId("button-discard-changes").click();
  await expect(panel).toBeHidden();
  await page.getByTestId("button-model-rules").click();
  await expect(rules).toHaveCount(0);

  // Leaving the diagram asks too, and saves the rules.
  await write("Named");
  await page.getByRole("tab", { name: "Diagrams" }).click();
  await page.getByRole("link", { name: "Second" }).click();
  const leaving = page.getByRole("dialog").filter({ hasText: "You have unsaved changes in the model rules." });
  await leaving.getByRole("button", { name: "Stay" }).click();
  await expect(rules).toHaveCount(1);
  await expect(page).toHaveURL(new RegExp(`/view/${firstViewId}$`));
  await page.getByRole("link", { name: "Second" }).click();
  await leaving.getByRole("button", { name: "Save and leave" }).click();
  await expect(page).not.toHaveURL(new RegExp(`/view/${firstViewId}$`));
  expect(await stored()).toEqual(["Named"]);

  // The panel stays open with the model's rules; saved, they are nothing to ask about.
  await expect(rules).toHaveCount(1);
  await panel.getByLabel("Close model rules").click();
  await expect(panel).toBeHidden();
  await expect(question(page)).toBeHidden();
});
