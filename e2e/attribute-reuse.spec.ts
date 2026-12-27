import { expect, test } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";
import { openRelationship } from "./support/tutorial";

// Setting the same thing up again: on another relationship (#567), and as another attribute (#537).

const element = (id: string, label: string, x: number, attributes: object[] = []) => ({ id, type: "part", position: { x, y: 0 }, data: { label, type: "Object", attributes } });

test("what one relationship has is one click on the next, with only the value to type", async ({ page, request }) => {
  const line = (id: string, source: string, target: string, attributes?: object[]) => ({
    id, source, target, edgeType: "association", sourceHandle: "right", targetHandle: "left", data: { edgeType: "association", label: id, ...(attributes ? { attributes } : {}) },
  });
  const created = await createProjectWithViews(request, {
    name: "Cheese vat",
    projectType: "instance",
    views: [
      {
        name: "Main",
        nodes: [element("milk", "Milk", 0), element("vat", "Vat", 450), element("cheese", "Cheese", 900)],
        edges: [
          line("fills", "milk", "vat", [{ id: "w", name: "weight", type: "number", value: "130", unit: "kg" }]),
          line("gives", "vat", "cheese"),
        ],
      },
    ],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await expect(page.locator(".react-flow__edge")).toHaveCount(2);
  const { edges } = await (await request.get(`/api/views/${firstViewId}/flow`)).json();
  await openRelationship(page, edges.find((edge: any) => edge.data.label === "gives").id);

  await expect(page.getByTestId("attribute-suggestions")).toContainText("On other relationships:");
  await page.getByTestId("button-add-suggested-weight").click();
  await expect(page.getByTestId("input-attr-value-0")).toBeFocused();
  await page.keyboard.type("13");
  await expect(page.getByTestId("attribute-summary-0")).toContainText("kg");
  await expect(page.getByTestId("attribute-suggestions")).toHaveCount(0);
  await page.getByTestId("button-save-edge").click();
  await page.getByTestId("button-save-diagram-header").click();
  await expect(page.getByTestId("diagram-save-status")).toContainText("All changes saved");
  const saved = await (await request.get(`/api/views/${firstViewId}/flow`)).json();
  const attributes = saved.edges.find((edge: any) => edge.data.label === "gives").data.attributes;
  expect(attributes).toHaveLength(1);
  expect(attributes[0]).toMatchObject({ name: "weight", type: "number", value: "13", unit: "kg" });
  expect(attributes[0].id).not.toBe("w");
});

test("a sum is duplicated with its formula and unit, and takes a new name", async ({ page, request }) => {
  const created = await createProjectWithViews(request, {
    name: "Lunch",
    projectType: "instance",
    views: [
      {
        name: "Main",
        nodes: [
          element("lunch", "Lunch", 0, [
            { id: "a", name: "bread protein", type: "number", value: "8", unit: "g" },
            { id: "b", name: "cheese protein", type: "number", value: "12", unit: "g" },
            { id: "p", name: "protein", type: "derived", value: "20", unit: "g", formula: "[attr:a] + [attr:b]" },
          ]),
        ],
        edges: [],
      },
    ],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await page.locator(".react-flow__node").dblclick();
  await page.getByTestId("button-attr-duplicate-2").click();
  // The name is selected, to be typed over.
  await expect(page.getByTestId("input-attr-name-3")).toHaveValue("protein copy");
  await page.keyboard.type("fat");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("attribute-name-3")).toHaveText("fat");
  await expect(page.getByTestId("attribute-summary-3")).toContainText("20 g");
  // Cancelled, no copy stays.
  await page.getByTestId("button-attr-duplicate-0").click();
  await page.getByTestId("button-attribute-cancel").click();
  await expect(page.getByTestId("attribute-name-1")).toHaveText("cheese protein");
  await expect(page.getByTestId("attribute-summary-4")).toHaveCount(0);

  await page.getByTestId("button-save-attributes").click();
  await page.getByTestId("button-save-diagram-header").click();
  await expect(page.getByTestId("diagram-save-status")).toContainText("All changes saved");
  const { nodes } = await (await request.get(`/api/views/${firstViewId}/flow`)).json();
  expect(nodes[0].data.attributes.map(({ name, formula, unit, value }: any) => ({ name, formula, unit, value }))[3]).toEqual({
    name: "fat", formula: "[attr:a] + [attr:b]", unit: "g", value: "20",
  });
});
