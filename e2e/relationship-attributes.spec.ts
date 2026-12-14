import { expect, test } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";
import { card, confirmSuggestion, connect, openEditor, openRelationship, saveDiagram, saveRelationship, addAttribute } from "./support/tutorial";

// Full-stack: a metamodel relationship defines attributes (Meixner 2021: the
// cost of where a process's input comes from); relationships drawn from it in
// a model get them, take values, and a Related Formula adds them up.

test("relationships carry attributes from their metamodel relationship, and formulas read them", async ({ page, request }) => {
  const metamodel = await createProjectWithViews(request, {
    name: "Processes and products",
    projectType: "metamodel",
    views: [
      {
        name: "Types",
        nodes: [
          { id: "process", type: "partdef", position: { x: 0, y: 80 }, data: { label: "Process", type: "Object" } },
          { id: "product", type: "partdef", position: { x: 420, y: 80 }, data: { label: "Product", type: "Object" } },
        ],
        edges: [
          {
            id: "comes-from",
            source: "process",
            target: "product",
            edgeType: "association",
            sourceHandle: "right",
            targetHandle: "left",
            data: {
              label: "comesFrom",
              edgeType: "association",
              attributes: [{ id: "cost", name: "cost", type: "number", value: "1", unit: "EUR" }],
            },
          },
        ],
      },
    ],
  });
  const { project: meta, firstViewId: metaViewId } = await metamodel.json();

  // In the metamodel, the relationship's attributes are definitions with default values.
  await page.goto(`/project/${meta.id}/view/${metaViewId}`);
  await expect(card(page, "Process")).toBeVisible();
  await openRelationship(page);
  const panel = page.getByTestId("edge-attribute-panel");
  await expect(panel.getByTestId("attribute-summary-0")).toContainText("cost");
  await addAttribute(page, { name: "lead time", type: "Number" });
  // Related Formulas belong to elements, not relationships.
  await page.getByTestId("button-add-attribute").click();
  await page.getByTestId("attribute-editor-dialog").locator('[data-testid^="select-attr-type-"]').click();
  await expect(page.getByRole("option", { name: "Derived Formula", exact: true })).toBeVisible();
  await expect(page.getByRole("option", { name: "Related Formula", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByTestId("button-attribute-cancel").click();
  await saveRelationship(page);
  await saveDiagram(page);

  const typeFlow = await (await request.get(`/api/views/${metaViewId}/flow`)).json();
  // Ids are given by the server: find each type by its name.
  const typeId = (label: string) =>
    `mm:${meta.id}:${typeFlow.nodes.find((node: { data: { label: string } }) => node.data.label === label).id}`;
  const element = (id: string, type: string, x: number, y: number) => ({
    id,
    type: "part",
    position: { x, y },
    data: { label: id, type, typeId: typeId(type) },
  });
  expect(typeFlow.edges[0].data.attributes.map((attr: { name: string }) => attr.name)).toEqual(["cost", "lead time"]);

  const model = await createProjectWithViews(request, {
    name: "Gearbox assembly",
    projectType: "instance",
    referencedMetamodels: [meta.id],
    views: [
      {
        name: "Assembly",
        nodes: [element("Assemble", "Process", 0, 120), element("Screw", "Product", 420, 0), element("Housing", "Product", 420, 300)],
        edges: [],
      },
    ],
  });
  const { project: inst, firstViewId: instViewId } = await model.json();
  await page.goto(`/project/${inst.id}/view/${instViewId}`);
  await expect(card(page, "Assemble")).toBeVisible();

  // A relationship drawn with the suggestion gets the attributes, with their default values.
  for (const [target, side, cost] of [["Screw", "right", "2"], ["Housing", "bottom", "5"]] as const) {
    await connect(page, "Assemble", side, target, "left");
    await confirmSuggestion(page, "comesFrom");
    await openRelationship(page);
    await expect(panel.getByTestId("attribute-summary-0")).toContainText("cost");
    await expect(panel.getByTestId("input-attr-value-0")).toHaveValue("1");
    await panel.getByTestId("input-attr-value-0").fill(cost);
    await saveRelationship(page);
  }

  // The process adds up the cost of where its inputs come from.
  await openEditor(page, "Assemble");
  await page.getByTestId("button-add-attribute").click();
  const dialog = page.getByTestId("attribute-editor-dialog");
  await dialog.locator('[data-testid^="input-attr-name-"]').fill("input cost");
  await dialog.locator('[data-testid^="select-attr-type-"]').click();
  await page.getByRole("option", { name: "Related Formula", exact: true }).click();
  await dialog.locator('[data-testid^="input-attr-formula-"]').fill('sum([cost] of "comesFrom")');
  await expect(dialog.locator('[data-testid^="related-formula-result-"]')).toContainText("Calculated value: 7");
  await page.getByTestId("button-attribute-done").click();
  await page.getByTestId("button-save-attributes").click();
  await saveDiagram(page);

  // Stored with the relationships, by the id of the metamodel relationship's attribute.
  const saved = await (await request.get(`/api/views/${instViewId}/flow`)).json();
  const costs = saved.edges
    .map((edge: { data: { attributes?: Array<{ id: string; value: string }> } }) => edge.data.attributes?.find((attr) => attr.id === "cost")?.value)
    .sort();
  expect(costs).toEqual(["2", "5"]);
  const assemble = saved.nodes.find((node: { data: { label: string } }) => node.data.label === "Assemble");
  expect(assemble.data.attributes.find((attr: { name: string }) => attr.name === "input cost").value).toBe("7");
});

test("a relationship's quantity shows on the line as ×N (#49)", async ({ page, request }) => {
  const response = await createProjectWithViews(request, {
    name: "Wind farm",
    projectType: "instance",
    views: [
      {
        name: "Farm",
        nodes: [
          { id: "farm", type: "part", position: { x: 0, y: 80 }, data: { label: "Hornsea 2", type: "Wind farm" } },
          { id: "turbine", type: "part", position: { x: 420, y: 80 }, data: { label: "SG 8.0-167", type: "Turbine" } },
        ],
        edges: [
          {
            id: "consists",
            source: "farm",
            target: "turbine",
            edgeType: "composition",
            sourceHandle: "right",
            targetHandle: "left",
            data: { label: "consists of", edgeType: "composition", attributes: [{ id: "q", name: "quantity", type: "number", value: "165" }] },
          },
        ],
      },
    ],
  });
  const { project, firstViewId } = await response.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await expect(card(page, "Hornsea 2")).toBeVisible();
  await expect(page.getByTestId("edge-quantity")).toHaveText("×165");
});
