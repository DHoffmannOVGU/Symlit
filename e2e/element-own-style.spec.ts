import { expect, test, type Page } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";

// An element from a project file or the API can have a colour of its own and not say whether it
// matches its type (`inheritStyle` left out). It is shown in its own colour, and keeps it when
// something else about it is changed.

const ROSE = "rgb(244, 63, 94)";

const card = (page: Page, label: string) =>
  page.locator(".react-flow__node", { hasText: label }).getByTestId("element-card");

test.beforeEach(async ({ page, request }) => {
  const metamodel = await createProjectWithViews(request, {
    name: "Sensor types",
    projectType: "metamodel",
    views: [
      {
        name: "Types",
        nodes: [
          {
            id: "sensor",
            type: "partdef",
            position: { x: 80, y: 80 },
            data: { label: "Sensor", type: "Object", icon: "Cpu", color: "#3b82f6", fill: "solid", attributes: [] },
          },
        ],
        edges: [],
      },
    ],
  });
  const { project: types, firstViewId: typesView } = await metamodel.json();
  const flow = await (await request.get(`/api/views/${typesView}/flow`)).json();
  const model = await createProjectWithViews(request, {
    name: "Station",
    projectType: "instance",
    referencedMetamodels: [types.id],
    views: [
      {
        name: "Station",
        nodes: [
          {
            id: "own",
            type: "part",
            position: { x: 80, y: 80 },
            data: {
              label: "Red sensor",
              type: "Sensor",
              typeId: `mm:${types.id}:${flow.nodes[0].id}`,
              icon: "Flame",
              color: "#f43f5e",
              fill: "solid",
              attributes: [],
            },
          },
        ],
        edges: [],
      },
    ],
  });
  const { project, firstViewId } = await model.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await expect(card(page, "Red sensor")).toHaveCSS("background-color", ROSE);
});

test("renamed in its panel, an element keeps its own colour", async ({ page }) => {
  await page.locator(".react-flow__node", { hasText: "Red sensor" }).dblclick();
  await page.getByTestId("input-node-label").fill("Pump sensor");
  await page.getByRole("tab", { name: "Styling" }).click();
  await expect(page.getByTestId("switch-inherit-style")).not.toBeChecked();
  await page.getByTestId("button-save-attributes").click();
  await expect(card(page, "Pump sensor")).toHaveCSS("background-color", ROSE);
});

test("described in the table, an element keeps its own colour", async ({ page }) => {
  await page.getByTestId("button-toolbar-table").click();
  const description = page.getByTestId("table-element-row").locator("input").nth(1);
  await description.click();
  await page.keyboard.type("Beside the pump");
  await expect(description).toHaveValue("Beside the pump");
  await page.getByTestId("button-toolbar-graph").click();
  await expect(card(page, "Red sensor")).toHaveCSS("background-color", ROSE);
});
