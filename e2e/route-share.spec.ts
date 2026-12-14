import { expect, test, type Page } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";

// Full-stack: share(…) follows a relationship to its end, the editor lists the
// routes, and Validate names branches whose shares do not add up (#209).

const number = (name: string, value: string) => ({ id: name, name, type: "number", value, unit: "" });
const step = (id: string, duration: string, x: number, y = 200) => ({
  id,
  type: "part",
  position: { x, y },
  data: { label: id, type: "Behavior", attributes: [number("duration", duration)] },
});
const then = (source: string, target: string, share: string) => ({
  id: `${source}-${target}`,
  source,
  target,
  edgeType: "association",
  data: { label: "followed by", edgeType: "association", attributes: [number("share", share)] },
});

const openElement = async (page: Page, label: string) => {
  await expect(async () => {
    await page.locator(".react-flow__node", { hasText: label }).first().dblclick({ position: { x: 16, y: 16 } });
    await expect(page.getByTestId("node-attribute-panel")).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10_000 });
};

test("share lists the routes it followed, and Validate names shares that do not add up", async ({ page, request }) => {
  const created = await createProjectWithViews(request, {
    name: "Patient pathway",
    projectType: "instance",
    views: [
      {
        name: "Pathway",
        nodes: [
          step("Triage", "15", 0),
          step("Assessment", "90", 300),
          step("Redirect", "10", 300, 450),
          step("Ward", "360", 600),
          step("Home", "15", 600, 450),
        ],
        edges: [
          then("Triage", "Assessment", "85"),
          then("Triage", "Redirect", "15"),
          // 60 and 30: a tenth is missing.
          then("Assessment", "Ward", "60"),
          then("Assessment", "Home", "30"),
        ],
      },
    ],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await openElement(page, "Triage");

  const dialog = page.getByTestId("attribute-editor-dialog");
  await page.getByTestId("button-add-attribute").click();
  await dialog.locator('[data-testid^="input-attr-name-"]').fill("within 4 h");
  await dialog.locator('[data-testid^="select-attr-type-"]').click();
  await page.getByRole("option", { name: "Related Formula", exact: true }).click();
  await dialog.locator('[data-testid^="input-attr-formula-"]').fill('share(sum([duration]) <= 240 along "followed by" by [share])');

  // 15 % redirected (25 min), 85 % × 1/3 home (120 min), 85 % × 2/3 to the ward (465 min).
  await expect(dialog.locator('[data-testid^="related-formula-result-"]')).toContainText("Calculated value: 43.33");
  await expect(dialog.locator('[data-testid^="related-formula-used-"]')).toContainText("3 routes, 2 of them meet the comparison");
  const routes = dialog.locator('[data-testid^="related-formula-routes-"] li');
  await expect(routes).toHaveCount(3);
  await expect(routes.nth(0)).toContainText("56.7 %");
  await expect(routes.nth(0)).toContainText("465");
  await expect(routes.nth(0)).toContainText("does not meet: Triage → Assessment → Ward");
  await expect(routes.nth(1)).toContainText("meets: Triage → Assessment → Home");
  await expect(routes.nth(2)).toContainText("meets: Triage → Redirect");

  // A mistake in the wording says how it reads.
  await dialog.locator('[data-testid^="input-attr-formula-"]').fill('share([duration] <= 240 along "followed by")');
  await expect(dialog.locator('[data-testid^="related-formula-result-"]')).toContainText("share reads share(sum([attribute]) <= 240");
  await dialog.locator('[data-testid^="input-attr-formula-"]').fill('share(sum([duration]) <= 240 along "followed by" by [share])');
  await page.getByTestId("button-attribute-done").click();
  await page.getByTestId("button-save-attributes").click();

  await page.getByTestId("button-toolbar-validate").click();
  await expect(page.getByTestId("validation-results")).toContainText(
    '"share" of the 2 branches from Assessment adds up to 90, not 100 (or 1).',
  );
});
