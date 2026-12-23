import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";
import { openEditor, openRelationship } from "./support/tutorial";

// Closing an editor by Escape, its X or a click beside it asks when something typed was not
// applied (#492); Cancel says what it does and does not ask. Enter in the name applies.

const part = (id: string, label: string, x: number) => ({ id, type: "part", position: { x, y: 100 }, data: { label, type: "Object", attributes: [] } });

async function open(page: Page, request: APIRequestContext) {
  const created = await createProjectWithViews(request, {
    name: "Pump station",
    projectType: "instance",
    views: [
      {
        name: "Main",
        nodes: [part("pump", "Pump", 60), part("valve", "Valve", 460)],
        edges: [{ id: "feeds", source: "pump", target: "valve", edgeType: "association", data: { edgeType: "association", label: "feeds" } }],
      },
    ],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
}

const card = (page: Page, name: string) => page.locator(".react-flow__node").filter({ has: page.getByText(name, { exact: true }) });

test("the element editor asks before typed changes are lost, and Enter in the name applies", async ({ page, request }) => {
  await open(page, request);
  const panel = page.getByTestId("node-attribute-panel");
  const question = page.getByTestId("unapplied-changes");
  const name = page.getByTestId("input-node-label");

  // The X, with a change: keep editing, then discard.
  await openEditor(page, "Pump");
  await name.fill("Feed pump");
  await panel.getByRole("button", { name: "Close", exact: true }).click();
  await expect(question).toContainText("You changed this element but did not apply it.");
  await question.getByTestId("button-keep-editing").click();
  await expect(question).toBeHidden();
  await expect(name).toHaveValue("Feed pump");
  await panel.getByRole("button", { name: "Close", exact: true }).click();
  await question.getByTestId("button-discard-changes").click();
  await expect(panel).toBeHidden();
  await expect(card(page, "Pump")).toBeVisible();

  // Typed and typed back is no change; a click beside the panel then closes it.
  await openEditor(page, "Pump");
  await name.fill("Feed pump");
  await name.fill("Pump");
  await page.mouse.click(5, 300);
  await expect(panel).toBeHidden();
  await expect(question).toBeHidden();

  // A new attribute is a change too, and Cancel does not ask.
  await openEditor(page, "Pump");
  await page.getByTestId("button-add-attribute").click();
  await page.locator('[data-testid^="input-attr-name-"]').fill("mass");
  await page.getByTestId("button-attribute-done").click();
  await expect(page.getByTestId("attribute-editor-dialog")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(question).toBeVisible();
  await question.getByTestId("button-keep-editing").click();
  await expect(question).toBeHidden();
  await page.getByTestId("button-cancel-attributes").click();
  await expect(panel).toBeHidden();
  await expect(question).toBeHidden();

  await openEditor(page, "Pump");
  await name.fill("Feed pump");
  await name.press("Enter");
  await expect(panel).toBeHidden();
  await expect(card(page, "Feed pump")).toBeVisible();
});

test("the relationship editor asks too", async ({ page, request }) => {
  await open(page, request);
  await openRelationship(page);
  const panel = page.getByTestId("edge-attribute-panel");
  await page.getByTestId("input-edge-label").fill("supplies");
  await page.keyboard.press("Escape");
  const question = page.getByTestId("unapplied-changes");
  await expect(question).toContainText("You changed this relationship");
  await question.getByTestId("button-apply-changes").click();
  await expect(panel).toBeHidden();
  await expect(page.locator(".react-flow__edgelabel-renderer")).toContainText("supplies");
});
