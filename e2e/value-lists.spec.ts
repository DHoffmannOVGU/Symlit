import { expect, test } from "@playwright/test";

// One attribute with a value for each entry of a list (#473): the list is made on the metamodel, the type's
// attribute holds a value for each gas, and an element of a model calculates with them gas by gas.

const attributes = (inherited: boolean) =>
  [
    { id: "flow", name: "flow", type: "number", unit: "kg/h", value: "", visibility: "public" },
    { id: "total", name: "total", type: "derived", unit: "kg/h", value: "", formula: "[attr:flow]", visibility: "public" },
    { id: "share", name: "share", type: "derived", unit: "", value: "", formula: "[attr:flow] / [attr:total]", visibility: "public" },
  ].map((attribute) => (inherited ? { ...attribute, inheritedFrom: { nodeId: "mm:1:stream", attrId: attribute.id } } : attribute));

const file = {
  export: { version: 1, kind: "instance-model" },
  project: { id: 2, name: "Plant with gases", description: "", projectType: "instance", referencedMetamodels: [1], metamodelSetup: null },
  views: [
    {
      id: 2,
      name: "Plant",
      description: "",
      modelRules: [],
      nodes: [{ id: "feed", type: "part", position: { x: 200, y: 200 }, data: { label: "Feed", type: "Stream", typeId: "mm:1:stream", attributes: attributes(true) } }],
      edges: [],
    },
  ],
  patterns: [],
  referencedMetamodels: [
    {
      project: { id: 1, name: "Process with gases", description: "", projectType: "metamodel", referencedMetamodels: [], metamodelSetup: null },
      views: [{ id: 1, name: "Types", description: "", modelRules: [], nodes: [{ id: "stream", type: "partdef", position: { x: 200, y: 200 }, data: { label: "Stream", attributes: attributes(false) } }], edges: [] }],
    },
  ],
};

test("a list of gases on the metamodel gives an attribute a value for each, in the type and in a model", async ({ page, request }) => {
  const { project } = await (await request.post("/api/projects/import", { data: file })).json();
  const metamodelId = (await (await request.get(`/api/projects/${project.id}`)).json()).referencedMetamodels[0];
  const viewOf = async (id: number) => (await (await request.get(`/api/projects/${id}/views`)).json())[0].id;
  await page.goto(`/project/${metamodelId}/view/${await viewOf(metamodelId)}`);

  // The list.
  await page.getByTestId("button-value-lists").click();
  const lists = page.getByTestId("dialog-value-lists");
  await lists.getByTestId("button-value-list-new").click();
  await lists.getByTestId("input-value-list-name-0").fill("Gases");
  await lists.getByTestId("input-list-entry-new-0").fill("H2, N2");
  await lists.getByTestId("input-list-entry-new-0").press("Enter");
  await expect(lists.getByTestId("input-list-entry-0-1")).toHaveValue("N2");
  await lists.getByTestId("button-value-lists-save").click();
  await expect(lists).toHaveCount(0);

  // The type: a flow for each gas, their total, and each gas's share.
  await page.locator(".react-flow__node", { hasText: "Stream" }).dblclick();
  const panel = page.getByTestId("node-attribute-panel");
  const holds = async (index: number, choice: string) => {
    await page.getByTestId(`select-attr-holds-${index}`).click();
    await page.getByRole("option", { name: choice }).click();
  };
  await panel.getByTestId("button-attr-open-0").click();
  await holds(0, "A value for each of Gases");
  await expect(page.getByTestId("input-attr-entries-0")).toContainText("H2");
  await page.getByTestId("button-attribute-done").click();

  // Read as one value, the flow is a mistake that says what to write.
  await panel.getByTestId("button-attr-open-1").click();
  await expect(page.getByTestId("input-attr-value-1")).toContainText('for "H2"');
  await page.getByTestId("input-attr-formula-1").fill('[flow] for "H2" + [flow] for "N2"');
  await expect(page.getByTestId("input-attr-value-1")).toContainText("Calculated by whatever is made from this");
  await page.getByTestId("button-attribute-done").click();
  await panel.getByTestId("button-attr-open-2").click();
  await holds(2, "A value for each of Gases");
  await page.getByTestId("button-attribute-done").click();
  await panel.getByTestId("button-save-attributes").click();
  await page.getByTestId("button-save-diagram-header").click();
  await expect(page.getByTestId("button-save-diagram-header")).toBeDisabled();

  // The model's element follows its type, and holds a value for each gas.
  await page.goto(`/project/${project.id}/view/${await viewOf(project.id)}`);
  await page.locator(".react-flow__node", { hasText: "Feed" }).dblclick();
  await expect(panel).not.toContainText("a formula other than");
  await panel.getByTestId("attr-entries-0-H2").fill("90");
  await panel.getByTestId("attr-entries-0-N2").fill("30");
  await expect(panel.getByTestId("attribute-summary-1")).toContainText("120");
  await expect(panel.getByTestId("attr-entries-2-H2")).toHaveText("0.75");
  await expect(panel.getByTestId("attr-entries-2-N2")).toHaveText("0.25");
  await panel.getByTestId("button-attr-open-1").click();
  await expect(page.getByTestId("input-attr-formula-1")).toHaveValue('[flow] for "H2" + [flow] for "N2"');
  await page.getByTestId("button-attribute-done").click();
  await panel.getByTestId("button-save-attributes").click();
  await page.getByTestId("button-save-diagram-header").click();
  await expect(page.getByTestId("button-save-diagram-header")).toBeDisabled();

  const { elements } = await (await request.get(`/api/projects/${project.id}/graph`)).json();
  const stored = (name: string) => elements[0].attributes.find((attribute: { name: string }) => attribute.name === name);
  expect(stored("total").value).toBe("120");
  expect(Object.values(stored("share").values).sort()).toEqual(["0.25", "0.75"]);

  // The table has a column for each gas; a value typed there is calculated with.
  await page.getByRole("button", { name: "Table", exact: true }).click();
  await expect(page.getByTestId("table-attribute-share for H2")).toHaveText("0.75");
  await page.getByTestId("table-attribute-flow for N2").locator("input").fill("60");
  await expect(page.getByTestId("table-attribute-total")).toContainText("150");
  await expect(page.getByTestId("table-attribute-share for H2")).toHaveText("0.6");
  await page.getByTestId("button-save-diagram-header").click();
  await expect(page.getByTestId("button-save-diagram-header")).toBeDisabled();

  // A renamed gas is renamed in the formulas; one taken out asks first.
  await page.goto(`/project/${metamodelId}/view/${await viewOf(metamodelId)}`);
  await page.getByTestId("button-value-lists").click();
  await lists.getByTestId("input-list-entry-0-0").fill("Hydrogen");
  const asked = new Promise<string>((resolve) =>
    page.once("dialog", (dialog) => {
      resolve(dialog.message());
      void dialog.dismiss();
    }),
  );
  await expect(lists).toContainText('Used by "flow", "share"');
  await lists.getByTestId("button-list-entry-remove-0-1").click();
  expect(await asked).toContain('Take "N2" out of Gases?');
  await expect(lists.getByTestId("input-list-entry-0-1")).toHaveValue("N2");
  await lists.getByTestId("button-value-lists-save").click();
  await expect(lists).toHaveCount(0);
  await page.locator(".react-flow__node", { hasText: "Stream" }).dblclick();
  await panel.getByTestId("button-attr-open-1").click();
  await expect(page.getByTestId("input-attr-formula-1")).toHaveValue('[flow] for "Hydrogen" + [flow] for "N2"');
});
