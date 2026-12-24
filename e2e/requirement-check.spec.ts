import { expect, test, type Page } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";

// The check on a requirement (#299, #343): one condition, read on each element that
// satisfies it. Validate names the requirement, its limit and the values, and a status
// can follow it. How each case is decided is in shared/requirement-check.cases.ts.

const attribute = (name: string, value: string, type = "number", more = {}) => ({ id: name, name, type, value, unit: "", ...more });
const part = (id: string, attributes: ReturnType<typeof attribute>[], x: number, y = 260) => ({
  id,
  type: "part",
  position: { x, y },
  data: { label: id, type: "Object", attributes },
});
const line = (id: string, source: string, name: string, target: string) => ({ id, source, target, edgeType: "association", data: { label: name, edgeType: "association" } });

const openElement = async (page: Page, label: string) => {
  await expect(async () => {
    await page.locator(".react-flow__node", { hasText: label }).first().dblclick({ position: { x: 16, y: 16 } });
    await expect(page.getByTestId("node-attribute-panel")).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10_000 });
};

const addCheck = async (page: Page, check: string) => {
  const dialog = page.getByTestId("attribute-editor-dialog");
  await page.getByTestId("button-add-attribute").click();
  await dialog.locator('[data-testid^="input-attr-name-"]').fill("check");
  await dialog.locator('[data-testid^="select-attr-type-"]').click();
  await page.getByRole("option", { name: "Check", exact: true }).click();
  await dialog.locator('[data-testid^="input-attr-check-"]').fill(check);
  return dialog;
};

test("a requirement's check is read on each tube that satisfies it, and its status follows", async ({ page, request }) => {
  const created = await createProjectWithViews(request, {
    name: "Tunnel passages",
    projectType: "instance",
    views: [
      {
        name: "Safety",
        nodes: [
          part("Short way out", [attribute("limit", "500", "number", { unit: "m" }), attribute("status", "", "related", { formula: 'if([check] = "failed", "not met", "met")' })], 200, 20),
          part("East tube", [attribute("spacing", "322", "number", { unit: "m" })], 0),
          part("West tube", [attribute("spacing", "565", "number", { unit: "m" })], 260),
          part("Lighting", [attribute("power", "40")], 520),
        ],
        edges: [
          line("e1", "Short way out", "satisfied by", "East tube"),
          line("e2", "Short way out", "satisfied by", "West tube"),
          line("e3", "Short way out", "satisfied by", "Lighting"),
        ],
      },
    ],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await openElement(page, "Short way out");

  // The editor says that it is read on each, offers their attributes, and what comes out.
  const dialog = await addCheck(page, "[spacing] <=");
  const result = dialog.locator('[data-testid^="check-result-"]');
  await expect(result).toContainText('something is missing after "<="');
  await expect(dialog.locator('[data-testid^="check-syntax-"]')).toContainText("Read on each of the elements");
  await expect(dialog.locator('[data-testid^="check-attributes-"]')).toContainText("[spacing]");
  await dialog.locator('[data-testid^="input-attr-check-"]').fill("[spacing] <= [limit]");
  await expect(result).toContainText("Did you mean own [limit], the requirement's?");
  await dialog.locator('[data-testid^="input-attr-check-"]').fill("[spacing] <= own [limit]");
  await expect(result).toContainText("Failed: broken by West tube ([spacing] = 565 m, own [limit] = 500 m).");
  await expect(result).toContainText("Left out, because the check reads nothing they have: Lighting.");
  await page.getByTestId("button-attribute-done").click();
  const panel = page.getByTestId("node-attribute-panel");
  await expect(panel.getByTestId("attribute-summary-2")).toContainText("failed");
  await expect(panel.getByTestId("attribute-summary-1")).toContainText("not met");
  await page.getByTestId("button-save-attributes").click();
  await page.getByTestId("button-save-diagram-header").click();
  await expect(page.getByTestId("button-save-diagram-header")).toBeDisabled();

  await page.getByTestId("button-toolbar-validate").click();
  const message = '"Short way out" is not met: its check [spacing] <= own [limit] is broken by West tube ([spacing] = 565 m, own [limit] = 500 m).';
  await expect(page.getByText(message)).toBeVisible();
  // The API says the same.
  const issues = await (await request.post(`/api/views/${firstViewId}/validate`)).text();
  expect(issues).toContain("is broken by West tube");
  await page.keyboard.press("Escape");

  // The tube's own value changes: check and status follow before anything is saved.
  await page.getByTestId("button-toolbar-table").click();
  const row = (name: string) => page.locator(`[data-testid="table-element-row"][data-element-name="${name}"]`);
  await expect(row("Short way out").getByTestId("table-attribute-check")).toContainText("failed");
  await row("West tube").getByTestId("table-attribute-spacing").locator("input").fill("480");
  await expect(row("Short way out").getByTestId("table-attribute-check")).toContainText("passed");
  await expect(row("Short way out").getByTestId("table-attribute-status")).toContainText(/^met$/);
});

test("a type says which relationship leads to the elements its check is read on", async ({ page, request }) => {
  const metamodel = await (
    await createProjectWithViews(request, {
      name: "Rules of the house",
      projectType: "metamodel",
      views: [
        {
          name: "Types",
          nodes: [
            { id: "rule", type: "requirementdef", position: { x: 0, y: 0 }, data: { label: "House rule", type: "Need", attributes: [] } },
            { id: "room", type: "partdef", position: { x: 420, y: 0 }, data: { label: "Room", type: "Object", attributes: [attribute("noise", "")] } },
          ],
          edges: [line("applies", "rule", "applies to", "room")],
        },
      ],
    })
  ).json();
  await page.goto(`/project/${metamodel.project.id}/view/${metamodel.firstViewId}`);
  await openElement(page, "House rule");
  const dialog = await addCheck(page, "[noise] <= 70");
  await expect(dialog.locator('[data-testid^="check-result-"]')).toContainText("Each element of this type decides it");
  await dialog.locator('[data-testid^="select-check-relationship-"]').click();
  await page.getByRole("option", { name: '"applies to"', exact: true }).click();
  await page.getByTestId("button-attribute-done").click();
  await page.getByTestId("button-save-attributes").click();
  await page.getByTestId("button-save-diagram-header").click();
  await expect(page.getByTestId("button-save-diagram-header")).toBeDisabled();

  const stored = await (await request.get(`/api/views/${metamodel.firstViewId}/flow`)).json();
  const [rule] = stored.nodes as Array<{ data: { attributes: unknown[] } }>;
  expect(rule.data.attributes[0]).toMatchObject({ type: "check", formula: "[noise] <= 70", checks: { relationship: "applies to", direction: "outgoing" } });
});
