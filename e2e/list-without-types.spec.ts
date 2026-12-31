import { expect, test, type Page } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";

// A list typed into a model without a metamodel (#657), and naming an element as its panel opens (#653).

const boat = (id: string, label: string, x: number, attributes: object[] = [], type = "Object") => ({ id, type: "part", position: { x, y: 0 }, data: { label, type, attributes } });
const row = (page: Page, name: string) => page.locator(`[data-testid="table-element-row"][data-element-name="${name}"]`);
const cell = (page: Page, name: string, attribute: string) => row(page, name).getByTestId(`table-attribute-${attribute}`);

test("what the first element got by hand is a column to fill for the others of its kind (#657)", async ({ page, request }) => {
  const created = await createProjectWithViews(request, {
    name: "Rowing club",
    projectType: "instance",
    views: [
      {
        name: "Boats",
        nodes: [
          boat("four", "Coxed four", 0, [
            { id: "year", name: "Year", type: "number", value: "2016", visibility: "public" },
            { id: "price", name: "Price", type: "number", value: "21000", unit: "€", visibility: "public" },
          ]),
          boat("eight", "Eight", 300),
          boat("pair", "Pair", 600),
          boat("anna", "Anna", 900, [], "Performer"),
        ],
        edges: [],
      },
    ],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await expect(page.locator(".react-flow__node")).toHaveCount(4);
  await page.getByTestId("button-toolbar-table").click();

  await cell(page, "Eight", "Year").locator("input").click();
  await page.keyboard.type("2011");
  await page.keyboard.press("Enter");
  await expect(cell(page, "Pair", "Year").locator("input")).toBeFocused();
  await expect(cell(page, "Eight", "Price")).toContainText("€");
  // A person is not a boat.
  await expect(cell(page, "Anna", "Year")).toHaveCount(0);
  await page.getByTestId("table-add-to-all-Price").click();
  await expect(page.getByTestId("table-add-to-all-Price")).toHaveCount(0);

  await page.getByTestId("button-save-diagram-header").click();
  await expect(page.getByTestId("button-save-diagram-header")).toBeDisabled();
  const { nodes } = await (await request.get(`/api/views/${firstViewId}/flow`)).json();
  const saved = Object.fromEntries(
    nodes.map((node: { data: { label: string; attributes?: Array<{ name: string; value: string }> } }) => [node.data.label, (node.data.attributes ?? []).map(({ name, value }) => `${name}=${value}`)]),
  );
  expect(saved).toEqual({ "Coxed four": ["Year=2016", "Price=21000"], Eight: ["Year=2011", "Price="], Pair: ["Price="], Anna: [] });
});

test("without any metamodel the list of metamodels leads to a new one, after the question about unsaved changes (#657)", async ({ page, request }) => {
  const created = await createProjectWithViews(request, { name: "First list", projectType: "instance", views: [{ name: "Boats", nodes: [boat("four", "Coxed four", 0)], edges: [] }] });
  const { project, firstViewId } = await created.json();
  // Other tests' metamodels are in the same workspace.
  await page.route("**/api/projects", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    await route.fulfill({ response, json: (await response.json()).filter((candidate: { projectType: string }) => candidate.projectType !== "metamodel") });
  });
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await page.locator(".react-flow__node").dblclick();
  await page.keyboard.type("Coxed four Anna");
  await page.keyboard.press("Enter");
  await page.getByTestId("button-metamodel-selector").click();
  await expect(page.getByTestId("metamodel-selector-empty")).toContainText("There is no metamodel yet");
  await page.getByTestId("button-selector-new-metamodel").click();
  await page.getByRole("button", { name: /save and leave/i }).click();
  await expect(page.getByRole("dialog").getByTestId("select-template-blank-metamodel")).toBeChecked();
  await expect(page).toHaveURL(/\/projects$/);
});

test("a double-click on an element, its name and Enter name it (#653)", async ({ page, request }) => {
  const created = await createProjectWithViews(request, { name: "Kiosks", projectType: "instance", views: [{ name: "Main", nodes: [boat("one", "New element", 0)], edges: [] }] });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  const element = page.locator(".react-flow__node");
  for (const name of ["Kiosk north", "Kiosk south"]) {
    await element.dblclick();
    await expect(page.getByTestId("input-node-label")).toBeFocused();
    await page.keyboard.type(name);
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("node-attribute-panel")).toBeHidden();
    await expect(element).toContainText(name);
  }
  // Opened and left alone, nothing has changed and nothing is asked.
  await element.dblclick();
  await expect(page.getByTestId("input-node-label")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("node-attribute-panel")).toBeHidden();
});
