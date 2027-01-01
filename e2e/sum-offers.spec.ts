import { expect, test, type Page } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";
import { saveDiagram } from "./support/tutorial";

// The total over the related elements, from what is drawn, with one click (#496).

const dish = (label: string, protein: string, x: number) => ({
  id: label,
  type: "part",
  position: { x, y: 300 },
  data: { label, type: "Object", attributes: [{ id: `protein-${label}`, name: "protein", type: "number", value: protein, unit: "g" }] },
});
const line = (target: string, data: object = {}) => ({ id: `to-${target}`, source: "Lunch", target, edgeType: "association", data: { edgeType: "association", ...data } });

const openLunch = async (page: Page) => {
  await expect(async () => {
    await page.locator(".react-flow__node", { hasText: "Lunch" }).first().dblclick({ position: { x: 16, y: 16 } });
    await expect(page.getByTestId("node-attribute-panel")).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10_000 });
};

const setUp = async (page: Page, request: Parameters<typeof createProjectWithViews>[0], attributes: object[] = []) => {
  const created = await createProjectWithViews(request, {
    name: "Lunch with a total",
    projectType: "instance",
    views: [
      {
        name: "Main",
        nodes: [{ id: "Lunch", type: "part", position: { x: 250, y: 0 }, data: { label: "Lunch", type: "Object", attributes } }, dish("Soup", "12", 0), dish("Cod", "34", 500)],
        edges: [line("Soup"), line("Cod")],
      },
    ],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  return project;
};

test("the sum over unnamed lines is offered, says what it adds up, and is kept", async ({ page, request }) => {
  const project = await setUp(page, request);
  await openLunch(page);
  const panel = page.getByTestId("node-attribute-panel");
  await expect(panel.getByTestId("sum-offers")).toContainText("Sum of protein, g");
  await panel.getByTestId("button-add-sum-protein").click();
  await expect(panel.getByTestId("attribute-summary-0")).toContainText("46 g");
  await expect(panel.getByTestId("attribute-related-0")).toHaveText("2 related elements: Soup, Cod");
  await expect(panel.getByTestId("sum-offers")).toHaveCount(0);
  await panel.getByTestId("button-save-attributes").click();
  await saveDiagram(page);
  const { elements } = await (await request.get(`/api/projects/${project.id}/graph`)).json();
  const lunch = elements.find((element: { name: string }) => element.name === "Lunch");
  expect(lunch.attributes).toMatchObject([{ name: "protein", type: "related", unit: "g", value: "46" }]);
});

test("the offer fills an empty number of the element, and a formula that is not written yet", async ({ page, request }) => {
  await setUp(page, request, [{ id: "own", name: "protein", type: "number", value: "", unit: "g" }]);
  await openLunch(page);
  const panel = page.getByTestId("node-attribute-panel");
  await panel.getByTestId("button-add-attribute").click();
  const editor = page.getByTestId("attribute-editor-dialog");
  await editor.getByTestId("input-attr-name-1").fill("total");
  await editor.getByTestId("select-attr-type-1").click();
  await page.getByRole("option", { name: "Related Formula", exact: true }).click();
  await editor.getByTestId("formula-sums-1").getByRole("button", { name: "Sum of protein" }).click();
  await expect(editor.getByTestId("related-formula-result-1")).toContainText("Calculated value: 46");
  await editor.getByTestId("button-attribute-cancel").click();

  await panel.getByTestId("button-add-sum-protein").click();
  await expect(panel.getByTestId("attribute-summary-0")).toContainText("46 g");
  await expect(panel.getByTestId("attribute-summary-1")).toHaveCount(0);
});
