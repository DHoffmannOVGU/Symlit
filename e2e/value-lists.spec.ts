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
  await expect(lists).toContainText('Used by "flow", "share"');
  await lists.getByTestId("button-list-entry-remove-0-1").click();
  const question = page.getByTestId("delete-confirm");
  await expect(question).toContainText("Take “N2” out of Gases?");
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(lists.getByTestId("input-list-entry-0-1")).toHaveValue("N2");
  await lists.getByTestId("button-value-lists-save").click();
  await expect(lists).toHaveCount(0);
  await page.locator(".react-flow__node", { hasText: "Stream" }).dblclick();
  await panel.getByTestId("button-attr-open-1").click();
  await expect(page.getByTestId("input-attr-formula-1")).toHaveValue('[flow] for "Hydrogen" + [flow] for "N2"');
});

test("a model without a metamodel makes its list where the attribute is, and one sum follows it (#537)", async ({ page, request }) => {
  const dish = (id: string, x: number) => ({ id, type: "part", position: { x, y: 320 }, data: { label: id, type: "Object", attributes: [] } });
  const { project } = await (
    await request.post("/api/projects/import", {
      data: {
        export: { version: 1, kind: "instance-model" },
        project: { id: 2, name: "Lunch by nutrient", description: "", projectType: "instance", referencedMetamodels: [], metamodelSetup: null },
        views: [
          {
            id: 2,
            name: "Menu",
            description: "",
            modelRules: [],
            nodes: [dish("Soup", 100), dish("Cod", 420), { ...dish("Lunch", 260), position: { x: 260, y: 80 } }],
            edges: ["Soup", "Cod"].map((target) => ({ id: `to${target}`, source: "Lunch", target, type: "composition", data: { label: "consists of", edgeType: "composition" } })),
          },
        ],
        patterns: [],
      },
    })
  ).json();
  const [view] = await (await request.get(`/api/projects/${project.id}/views`)).json();
  await page.goto(`/project/${project.id}/view/${view.id}`);
  const panel = page.getByTestId("node-attribute-panel");
  const editor = page.getByTestId("attribute-editor-dialog");
  const open = (label: string) => page.locator(".react-flow__node", { hasText: label }).dblclick();
  const apply = async () => {
    await panel.getByTestId("button-save-attributes").click();
    await expect(panel).toHaveCount(0);
  };
  await expect(page.getByTestId("button-sheets")).toBeVisible();
  await expect(page.getByTestId("button-value-lists")).toHaveCount(0);

  // Named after the first nutrient, as people do; what was typed stays its value.
  await open("Soup");
  await panel.getByTestId("button-add-attribute").click();
  await editor.getByTestId("input-attr-name-0").fill("protein");
  await editor.getByTestId("input-attr-value-0").fill("12");
  await editor.getByTestId("button-attr-holds-several-0").click();
  await expect(editor.getByTestId("button-attribute-done")).toBeDisabled();
  await editor.getByTestId("input-new-list-name").fill("Nutrients");
  await editor.getByTestId("input-new-list-entries").fill("protein, protein");
  await editor.getByTestId("button-new-list-make").click();
  await expect(editor.getByTestId("new-list-fields")).toContainText("same name");
  await editor.getByTestId("input-new-list-entries").fill("protein, fat");
  await editor.getByTestId("input-new-list-entries").press("Enter");
  await expect(editor.getByTestId("select-attr-holds-0")).toContainText("A value for each of Nutrients");
  await expect(editor.getByTestId("input-attr-entries-0-protein")).toHaveValue("12");
  await expect(editor.getByTestId("attr-named-like-entry-0")).toBeVisible();
  await editor.getByTestId("input-attr-name-0").fill("content");
  await expect(editor.getByTestId("attr-named-like-entry-0")).toHaveCount(0);
  await editor.getByTestId("input-attr-entries-0-fat").fill("5");
  await editor.getByTestId("button-attribute-done").click();
  await apply();

  // The next dish takes the attribute over, list and all.
  await open("Cod");
  await panel.getByTestId("button-add-suggested-content").click();
  await panel.getByTestId("attr-entries-0-protein").fill("34");
  await panel.getByTestId("attr-entries-0-fat").fill("14");
  await apply();

  // A sum written for one value is one click from being the sum of each.
  await open("Lunch");
  await panel.getByTestId("button-add-attribute").click();
  await editor.getByTestId("input-attr-name-0").fill("total");
  await editor.getByTestId("select-attr-type-0").click();
  await page.getByRole("option", { name: "Related Formula" }).click();
  await editor.getByTestId("input-attr-formula-0").fill('sum([content] of "consists of")');
  await editor.getByTestId("button-attr-for-each-0").click();
  await expect(editor.getByTestId("input-attr-entries-0-protein")).toHaveText("46");
  await expect(editor.getByTestId("input-attr-entries-0-fat")).toHaveText("19");
  await editor.getByTestId("button-attribute-done").click();
  await apply();

  // Fibre is one more entry, added beside the values; the sum is not touched.
  await open("Soup");
  await panel.getByTestId("attr-entries-0-add").click();
  await panel.getByTestId("attr-entries-0-new").fill("fibre");
  await panel.getByTestId("attr-entries-0-new").press("Enter");
  await expect(panel.getByTestId("attr-entries-0-fibre")).toBeFocused();
  await panel.getByTestId("attr-entries-0-fibre").fill("9");
  await apply();
  await open("Cod");
  await panel.getByTestId("attr-entries-0-fibre").fill("5");
  await apply();
  await open("Lunch");
  await expect(panel.getByTestId("attr-entries-0-fibre")).toHaveText("14");
  await panel.getByTestId("button-save-attributes").click();
  await page.getByTestId("button-save-diagram-header").click();
  await expect(page.getByTestId("button-save-diagram-header")).toBeDisabled();
  await expect(page.getByTestId("button-value-lists")).toBeVisible();

  // The server calculates the same, and a project file brings the list along.
  const totalsOf = async (id: number) => {
    const { elements } = await (await request.get(`/api/projects/${id}/graph`)).json();
    const lunch = elements.find((element: { name: string }) => element.name === "Lunch");
    return Object.values(lunch.attributes.find((attribute: { name: string }) => attribute.name === "total").values).map(Number).sort((a, b) => b - a);
  };
  expect(await totalsOf(project.id)).toEqual([46, 19, 14]);
  const exported = await (await request.post(`/api/projects/${project.id}/export`, { data: { format: "json" } })).json();
  const copy = await (await request.post("/api/projects/import", { data: exported })).json();
  expect(await totalsOf(copy.project.id)).toEqual([46, 19, 14]);
});

test("a model's own list goes through XMI and back (#537)", async ({ request }) => {
  const own = structuredClone(file) as typeof file & { project: { valueLists?: unknown } };
  own.project.name = "Plant with its own list";
  own.referencedMetamodels[0].project.name = "Process without lists";
  own.project.valueLists = [{ id: "months", name: "Months", entries: [{ id: "janu", name: "January" }, { id: "febr", name: "February" }] }];
  own.views[0].nodes[0].data.attributes = [{ id: "cost", name: "cost", type: "number", unit: "", value: "", visibility: "public", per: "months", values: { janu: "3", febr: "4" } } as never];
  const { project } = await (await request.post("/api/projects/import", { data: own })).json();
  const xmi = await (await request.post(`/api/projects/${project.id}/export`, { data: { format: "xmi" } })).text();
  const back = await (await request.post("/api/projects/import-ecore", { data: { xmi } })).json();
  const read = await (await request.get(`/api/projects/${back.project.id}`)).json();
  expect(read.valueLists).toEqual(own.project.valueLists);
  const { elements } = await (await request.get(`/api/projects/${back.project.id}/graph`)).json();
  expect(elements[0].attributes.find((attribute: { name: string }) => attribute.name === "cost")).toMatchObject({ per: "months", values: { janu: "3", febr: "4" } });
});
