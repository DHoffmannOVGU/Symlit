import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";
import { openRelationship } from "./support/tutorial";

// What is typed in a panel stays when the diagram behind it changes: here the
// project's relationships arrive late, and the total calculated over them is
// written into the element while someone is already editing.

/** Opens a machine with a calculated total; its relationships are answered when the returned function is called. */
async function openWithLateTotals(page: Page, request: APIRequestContext) {
  const created = await createProjectWithViews(request, {
    name: "Espresso machine on a slow connection",
    projectType: "instance",
    views: [
      {
        name: "Structure",
        nodes: [
          {
            id: "Machine",
            type: "part",
            position: { x: 0, y: 200 },
            data: {
              label: "Machine",
              type: "Object",
              attributes: [
                { id: "total", name: "total mass", type: "related", value: "", unit: "kg", formula: 'sum([mass] of "consists of")' },
              ],
            },
          },
          {
            id: "Boiler",
            type: "part",
            position: { x: 500, y: 200 },
            data: { label: "Boiler", type: "Object", attributes: [{ id: "mass", name: "mass", type: "number", value: "3", unit: "kg" }] },
          },
        ],
        edges: [
          { id: "e1", source: "Machine", target: "Boiler", edgeType: "composition", data: { label: "consists of", edgeType: "composition" } },
        ],
      },
    ],
  });
  const { project, firstViewId } = await created.json();
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/projects/*/graph", async (route) => {
    await released;
    await route.continue();
  });
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  return release;
}

test("a calculated value that arrives late keeps what is typed in the element panel", async ({ page, request }) => {
  const answerRelationships = await openWithLateTotals(page, request);
  await page.locator(".react-flow__node", { hasText: "Machine" }).dblclick({ position: { x: 16, y: 16 } });
  const panel = page.getByTestId("node-attribute-panel");
  await panel.getByTestId("input-node-label").fill("Espresso machine");

  answerRelationships();
  await expect(panel.getByTestId("attribute-summary-0")).toContainText("3 kg");
  await expect(panel.getByTestId("input-node-label")).toHaveValue("Espresso machine");

  await page.getByTestId("button-save-attributes").click();
  await page.getByTestId("button-toolbar-table").click();
  const row = page.locator('[data-testid="table-element-row"][data-element-name="Espresso machine"]');
  await expect(row.getByTestId("table-attribute-total mass")).toContainText("3");
});

test("and what is typed in the relationship panel", async ({ page, request }) => {
  const answerRelationships = await openWithLateTotals(page, request);
  await openRelationship(page);
  const label = page.getByTestId("input-edge-label");
  await label.fill("is built from");

  const answered = page.waitForResponse("**/api/projects/*/graph");
  answerRelationships();
  await answered;
  // Long enough for the total to be calculated and written into the machine, which used to reset the panel.
  await page.waitForTimeout(500);
  await expect(label).toHaveValue("is built from");
});
