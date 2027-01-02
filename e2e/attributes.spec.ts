import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";
import { openEditor, saveDiagram } from "./support/tutorial";

// Full-stack: defining attributes on a type in a metamodel, and how they reach
// the elements of an instance model typed by it.

async function createProjects(request: APIRequestContext, suffix: string) {
  const metamodel = await createProjectWithViews(request, {
      name: `Drone parts ${suffix}`,
      projectType: "metamodel",
      views: [
        {
          name: "Types",
          nodes: [
            {
              id: "battery",
              type: "partdef",
              position: { x: 80, y: 80 },
              data: { label: "Battery", type: "Object", attributes: [] },
            },
          ],
          edges: [],
        },
      ],
  });
  const { project: meta, firstViewId: metaViewId } = await metamodel.json();
  const flow = await (await request.get(`/api/views/${metaViewId}/flow`)).json();
  const batteryTypeId = `mm:${meta.id}:${flow.nodes[0].id}`;

  const instance = await createProjectWithViews(request, {
      name: `Drone ${suffix}`,
      projectType: "instance",
      referencedMetamodels: [meta.id],
      views: [
        {
          name: "Drone",
          nodes: [
            {
              id: "old",
              type: "part",
              position: { x: 80, y: 80 },
              // Created before the type had attributes.
              data: { label: "Old pack", type: "Battery", typeId: batteryTypeId, inheritStyle: true, attributes: [] },
            },
          ],
          edges: [],
        },
      ],
  });
  const { project: inst, firstViewId: instViewId } = await instance.json();
  return {
    batteryTypeId,
    metamodelUrl: `/project/${meta.id}/view/${metaViewId}`,
    instanceUrl: `/project/${inst.id}/view/${instViewId}`,
  };
}

// Right after loading, the canvas may still re-render elements (it applies type
// styles), which can swallow a double-click; try again until the panel opens.
const openElement = async (page: Page, label: string) => {
  await expect(async () => {
    await page.locator(".react-flow__node", { hasText: label }).first().dblclick();
    await expect(page.getByTestId("node-attribute-panel")).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10_000 });
};

const dialog = (page: Page) => page.getByTestId("attribute-editor-dialog");

async function saveElementAndDiagram(page: Page) {
  await page.getByTestId("button-save-attributes").click();
  await saveDiagram(page);
}

test("an attribute is defined in its own editor and shown in short form", async ({ page, request }) => {
  const { metamodelUrl } = await createProjects(request, "define");
  await page.goto(metamodelUrl);
  await openElement(page, "Battery");

  // A new attribute opens the editor with the name ready to type.
  await page.getByTestId("button-add-attribute").click();
  await expect(dialog(page)).toBeVisible();
  await expect(page.getByTestId("input-attr-name-0")).toBeFocused();
  await expect(page.getByTestId("button-attribute-done")).toBeDisabled();
  await page.keyboard.type("capacity");
  await page.getByTestId("input-attr-description-0").fill("Usable energy of a full charge");

  // Units come from the catalog, searchable by quantity.
  await page.getByTestId("input-attr-unit-0").click();
  await page.getByTestId("input-attr-unit-0-search").fill("energy");
  await page.getByTestId("input-attr-unit-0-option-Wh").click();
  await expect(page.getByTestId("input-attr-unit-0")).toContainText("watt-hour · Energy");
  await page.getByTestId("button-attribute-done").click();
  await expect(dialog(page)).toBeHidden();

  // The short form reads well: name, type, description, default value.
  const row = page.getByTestId("attribute-summary-0");
  await expect(row.getByTestId("attribute-name-0")).toHaveText("capacity");
  await expect(row).toContainText("Number");
  await expect(row.getByTestId("attribute-description-0")).toHaveText("Usable energy of a full charge");

  // A custom unit is allowed and marked as custom.
  await row.getByTestId("button-attr-edit-0").click();
  await page.getByTestId("input-attr-unit-0").click();
  await page.getByTestId("input-attr-unit-0-search").fill("cycles");
  await page.getByTestId("input-attr-unit-0-custom").click();
  await expect(page.getByTestId("input-attr-unit-0")).toContainText("custom unit");
  // Cancel puts the attribute back as it was.
  await page.getByTestId("button-attribute-cancel").click();
  await row.getByTestId("button-attr-edit-0").click();
  await expect(page.getByTestId("input-attr-unit-0")).toContainText("Wh");
  await page.getByTestId("button-attribute-cancel").click();

  // Cancelling a new attribute leaves nothing behind.
  await page.getByTestId("button-add-attribute").click();
  await page.keyboard.type("temporary");
  await page.getByTestId("button-attribute-cancel").click();
  await expect(page.getByTestId("attribute-summary-1")).toHaveCount(0);
});

test("new typed elements get copies of their type's attributes; older ones are offered the missing ones", async ({ page, request }) => {
  const { metamodelUrl, instanceUrl, batteryTypeId } = await createProjects(request, "copy");

  // Give the Battery type an attribute with a unit and a default value.
  await page.goto(metamodelUrl);
  await openElement(page, "Battery");
  await page.getByTestId("button-add-attribute").click();
  await page.keyboard.type("capacity");
  await page.getByTestId("input-attr-unit-0").click();
  await page.getByTestId("input-attr-unit-0-search").fill("Wh");
  await page.getByTestId("input-attr-unit-0-option-Wh").click();
  await page.getByTestId("input-attr-value-0").fill("160");
  await page.getByTestId("button-attribute-done").click();
  await saveElementAndDiagram(page);

  // The element created before the type had attributes is offered them.
  await page.goto(instanceUrl);
  await openElement(page, "Old pack");
  await expect(page.getByTestId("attributes-missing-from-type")).toContainText("capacity");
  await page.getByTestId("button-add-missing-attributes").click();
  await expect(page.getByTestId("attributes-missing-from-type")).toHaveCount(0);
  await expect(page.getByTestId("attribute-name-0")).toHaveText("capacity");
  await page.getByTestId("button-cancel-attributes").click();
  await expect(page.getByTestId("node-attribute-panel")).toBeHidden();

  // A Battery added to the instance model now comes with that attribute.
  await page.getByTestId(`button-insert-referenced-class-${batteryTypeId}`).click();
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
  await openElement(page, "New Battery");
  const row = page.getByTestId("attribute-summary-0");
  await expect(row.getByTestId("attribute-name-0")).toHaveText("capacity");
  // Values are set right in the list; the unit is shown next to it.
  await expect(row.getByTestId("input-attr-value-0")).toHaveValue("160");
  await expect(row).toContainText("Wh");
  await row.getByTestId("input-attr-value-0").fill("180");
  await saveElementAndDiagram(page);
  await page.reload();
  await openElement(page, "New Battery");
  await expect(page.getByTestId("input-attr-value-0")).toHaveValue("180");

});

test("an element added before the diagram has loaded its metamodel still gets its type's attributes", async ({ page, request }) => {
  const { metamodelUrl, instanceUrl, batteryTypeId } = await createProjects(request, "early");
  const metaId = /\/project\/(\d+)\//.exec(metamodelUrl)![1];
  const metaViewId = /\/view\/(\d+)/.exec(metamodelUrl)![1];
  const flow = await (await request.get(`/api/views/${metaViewId}/flow`)).json();
  flow.nodes[0].data.attributes = [{ id: "capacity", name: "capacity", type: "number", value: "160", unit: "Wh" }];
  expect((await request.post(`/api/views/${metaViewId}/sync`, { data: { nodes: flow.nodes, edges: flow.edges } })).ok()).toBe(true);

  // The palette lists the type from its own request; the diagram's request for the metamodel is held back.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(`**/api/projects/${metaId}`, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(instanceUrl);
  await page.getByTestId(`button-insert-referenced-class-${batteryTypeId}`).click();
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
  // The editor shows an element as it was when it opened: open it once the type has arrived.
  const arrived = page.waitForResponse((response) => response.url().endsWith(`/api/projects/${metaId}`));
  release();
  await (await arrived).finished();

  await expect(async () => {
    await page.keyboard.press("Escape");
    await openElement(page, "New Battery");
    await expect(page.getByTestId("attribute-name-0")).toHaveText("capacity", { timeout: 1000 });
  }).toPass({ timeout: 10_000 });
  await expect(page.getByTestId("input-attr-value-0")).toHaveValue("160");
});

test("clicking a type in the Metamodels palette places an element of it, like in metamodels", async ({ page, request }) => {
  const { instanceUrl, batteryTypeId } = await createProjects(request, "click");
  await page.goto(instanceUrl);
  await expect(page.locator(".react-flow__node")).toHaveCount(1);

  const paletteItem = page.getByTestId(`button-insert-referenced-class-${batteryTypeId}`);
  await paletteItem.click();
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
  await expect(page.locator(".react-flow__node", { hasText: "New Battery" })).toBeInViewport();
  // It does not cover the element that was already in the middle.
  const boxes = await page.locator(".react-flow__node").evaluateAll((els) =>
    els.map((el) => el.getBoundingClientRect()).map((r) => ({ x: r.x, y: r.y, w: r.width, h: r.height })),
  );
  const [a, b] = boxes;
  expect(a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y).toBe(false);

  // The keyboard works too.
  await paletteItem.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".react-flow__node")).toHaveCount(3);

  // Placing is undoable like any other edit.
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
});

test("the instance palette lists all types without dropdowns, with search and built-in kinds", async ({ page, request }) => {
  const { instanceUrl, batteryTypeId } = await createProjects(request, "palette");
  await page.goto(instanceUrl);

  // The metamodel's types are listed right away, under its name.
  await expect(page.getByTestId(`button-insert-referenced-class-${batteryTypeId}`)).toBeVisible();
  await expect(page.locator('[data-testid^="palette-group-"]').first()).toContainText("Drone parts palette");
  // Built-in kinds are there, but folded away while a metamodel provides types.
  await expect(page.getByTestId("button-insert-base-class-__default_part__")).toHaveCount(0);

  // Search filters across groups; built-in kinds show up when they match.
  const search = page.getByTestId("input-palette-search");
  await search.fill("behav");
  await expect(page.getByTestId(`button-insert-referenced-class-${batteryTypeId}`)).toHaveCount(0);
  await expect(page.getByTestId("button-insert-base-class-__default_action__")).toBeVisible();
  await search.fill("zzz");
  await expect(page.getByTestId("palette-nothing-found")).toBeVisible();
  await search.press("Escape");
  await expect(page.getByTestId(`button-insert-referenced-class-${batteryTypeId}`)).toBeVisible();
});

test("an instance model without a metamodel offers the built-in kinds", async ({ page, request }) => {
  const created = await createProjectWithViews(request, { name: "No metamodel", projectType: "instance", views: [{ name: "Main", nodes: [], edges: [] }] });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  const object = page.getByTestId("button-insert-base-class-__default_part__");
  await expect(object).toBeVisible();
  await object.click();
  await expect(page.locator(".react-flow__node")).toHaveCount(1);
});

test("a formula can use functions, and an unknown one says what exists", async ({ page, request }) => {
  const { instanceUrl } = await createProjects(request, "functions");
  await page.goto(instanceUrl);
  await openElement(page, "Old pack");
  const add = async (attribute: { name: string; type?: string; value?: string; formula?: string }) => {
    await page.getByTestId("button-add-attribute").click();
    await dialog(page).locator('[data-testid^="input-attr-name-"]').fill(attribute.name);
    if (attribute.type) {
      await dialog(page).locator('[data-testid^="select-attr-type-"]').click();
      await page.getByRole("option", { name: attribute.type, exact: true }).click();
    }
    if (attribute.value !== undefined) await dialog(page).locator('input[data-testid^="input-attr-value-"]').fill(attribute.value);
    if (attribute.formula) await dialog(page).locator('[data-testid^="input-attr-formula-"]').fill(attribute.formula);
  };
  await add({ name: "cells", value: "12" });
  await page.getByTestId("button-attribute-done").click();
  await add({ name: "rows", value: "7" });
  await page.getByTestId("button-attribute-done").click();

  // A function that does not exist is a mistake, and the message lists those that do.
  await add({ name: "per row", type: "Derived Formula", formula: "mean([cells], [rows])" });
  await expect(dialog(page)).toContainText('Unknown function "mean"');
  await expect(dialog(page)).toContainText("avg");
  await dialog(page).locator('[data-testid^="input-attr-formula-"]').fill("round([cells] / [rows], 2)");
  await page.getByTestId("button-attribute-done").click();
  await add({ name: "largest", type: "Derived Formula", formula: "max([cells], [rows], 10)" });
  await page.getByTestId("button-attribute-done").click();

  const panel = page.getByTestId("node-attribute-panel");
  await expect(panel.getByTestId("attribute-summary-2")).toContainText("1.71");
  await expect(panel.getByTestId("attribute-summary-3")).toContainText("12");
  // Results follow their inputs.
  await panel.getByTestId("input-attr-value-0").fill("21");
  await expect(panel.getByTestId("attribute-summary-2")).toContainText("3");
  await expect(panel.getByTestId("attribute-summary-3")).toContainText("21");
  await saveElementAndDiagram(page);
});

test("a multiselect attribute: options on the type, several chosen on an element, in the table", async ({ page, request }) => {
  const { metamodelUrl, instanceUrl } = await createProjects(request, "multiselect");

  // The type defines the attribute and its options; nothing is chosen by default.
  await page.goto(metamodelUrl);
  await openElement(page, "Battery");
  await page.getByTestId("button-add-attribute").click();
  await page.keyboard.type("chemistries");
  await dialog(page).locator('[data-testid^="select-attr-type-"]').click();
  await page.getByRole("option", { name: "Multiselect", exact: true }).click();
  for (const option of ["Li-ion", "LiPo", "NiMH"]) {
    await page.getByTestId("input-attr-options-0").fill(option);
    await page.getByTestId("input-attr-options-0").press("Enter");
  }
  await expect(dialog(page).getByTestId("input-attr-value-0")).toContainText("Choose");
  await page.getByTestId("button-attribute-done").click();
  await expect(page.getByTestId("attribute-summary-0")).toContainText("Multiselect");
  await saveElementAndDiagram(page);

  // On an element, several options are ticked in a row.
  await page.goto(instanceUrl);
  await openElement(page, "Old pack");
  await page.getByTestId("button-add-missing-attributes").click();
  const value = page.getByTestId("node-attribute-panel").getByTestId("input-attr-value-0");
  await value.click();
  await page.getByRole("menuitemcheckbox", { name: "LiPo" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Li-ion" }).click();
  await page.keyboard.press("Escape");
  // Shown in the order of the type's options, not the order they were ticked.
  await expect(value).toHaveText(/Li-ion, LiPo/);
  await saveElementAndDiagram(page);

  // The table shows the chosen options, its filter finds them, and they can be changed there.
  await page.getByTestId("button-toolbar-table").click();
  const cell = page.getByTestId("table-attribute-chemistries");
  await expect(cell).toContainText("Li-ion, LiPo");
  await page.getByTestId("input-node-table-filter").fill("lipo");
  await expect(page.locator('[data-testid="table-element-row"]')).toHaveCount(1);
  await page.getByTestId("input-node-table-filter").fill("");
  await cell.getByRole("button").click();
  await page.getByRole("menuitemcheckbox", { name: "NiMH" }).click();
  await page.keyboard.press("Escape");
  await expect(cell).toContainText("Li-ion, LiPo, NiMH");
  await saveDiagram(page);

  // Stored, and read back after a reload.
  await page.reload();
  await openElement(page, "Old pack");
  await expect(page.getByTestId("node-attribute-panel").getByTestId("input-attr-value-0")).toHaveText(/Li-ion, LiPo, NiMH/);
});

test("an attribute's metadata: source, author, domain and fields of one's own, kept with the attribute (#54)", async ({ page, request }) => {
  const created = await createProjectWithViews(request, {
    name: "Traceability",
    projectType: "instance",
    views: [
      {
        name: "Main",
        nodes: [
          {
            id: "farm",
            type: "part",
            position: { x: 0, y: 0 },
            data: { label: "Hornsea 2", type: "Wind farm", attributes: [{ id: "cap", name: "capacity", type: "number", value: "1320", unit: "MW" }] },
          },
        ],
        edges: [],
      },
    ],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await openEditor(page, "Hornsea 2");

  await page.getByTestId("button-attr-metadata-0").click();
  const popover = page.getByTestId("attribute-metadata-0");
  await popover.getByLabel("Source").fill("Ørsted, Hornsea 2 fact sheet");
  await popover.getByLabel("Author").fill("DH");
  // A source of some sentences is there to be read, not one line of it (#692).
  const source = popover.getByLabel("Source");
  const oneLine = (await source.boundingBox())!.height;
  await source.fill("Two hours to 21 °C, then four to 5 °C. ".repeat(6));
  expect((await source.boundingBox())!.height).toBeGreaterThan(3 * oneLine);
  expect(await source.evaluate((field) => field.scrollHeight - field.clientHeight)).toBeLessThanOrEqual(0);
  await source.fill("Ørsted, Hornsea 2 fact sheet");
  expect((await source.boundingBox())!.height).toBe(oneLine);
  await popover.getByTestId("button-add-metadata-field").click();
  await popover.getByTestId("input-metadata-key-3").fill("Confidence");
  await popover.getByTestId("input-metadata-value-3").fill("published");
  await popover.getByTestId("button-metadata-done").click();
  await expect(page.getByTestId("button-attr-metadata-0")).toHaveAttribute("title", "Source: Ørsted, Hornsea 2 fact sheet · Author: DH · Confidence: published");
  await page.getByTestId("button-save-attributes").click();
  await saveDiagram(page);

  const flow = await (await request.get(`/api/views/${firstViewId}/flow`)).json();
  expect(flow.nodes[0].data.attributes[0].metadata).toEqual([
    { key: "Source", value: "Ørsted, Hornsea 2 fact sheet" },
    { key: "Author", value: "DH" },
    { key: "Confidence", value: "published" },
  ]);
});

test("a Number's range: lowest and highest value beside the value, kept with it, checked by Validate", async ({ page, request }) => {
  const created = await createProjectWithViews(request, {
    name: "Battery options",
    projectType: "instance",
    views: [
      {
        name: "Main",
        nodes: [
          {
            id: "pack",
            type: "part",
            position: { x: 0, y: 0 },
            data: { label: "Pack", type: "Battery", attributes: [{ id: "cap", name: "capacity", type: "number", value: "500", unit: "Wh" }] },
          },
        ],
        edges: [],
      },
    ],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await openEditor(page, "Pack");

  await page.getByTestId("button-attr-range-0").click();
  const popover = page.getByTestId("attribute-range-0");
  await popover.getByTestId("input-range-min").fill("400");
  await popover.getByTestId("input-range-max").fill("750");
  await popover.getByTestId("button-range-done").click();
  await expect(page.getByTestId("attribute-range-text-0")).toHaveText("Range: 400 – 750 Wh");
  await expect(page.getByTestId("attribute-range-warning-0")).toHaveCount(0);

  // The value is still the one formulas use; outside the range it is marked.
  await page.getByTestId("input-attr-value-0").fill("800");
  await expect(page.getByTestId("attribute-range-warning-0")).toHaveText("800 Wh is above its range 400 – 750 Wh.");
  await page.getByTestId("button-save-attributes").click();
  await saveDiagram(page);

  const flow = await (await request.get(`/api/views/${firstViewId}/flow`)).json();
  expect(flow.nodes[0].data.attributes[0]).toMatchObject({ value: "800", range: { min: "400", max: "750" } });

  await page.getByTestId("button-toolbar-validate").click();
  await expect(page.getByTestId("validation-results")).toContainText('"capacity": 800 Wh is above its range 400 – 750 Wh.');
  const checked = await (await request.post(`/api/projects/${project.id}/validate`)).json();
  expect(JSON.stringify(checked)).toContain("is above its range 400 – 750 Wh");
});

test("an attribute marked unique within its type makes Validate report elements that share a value (#190)", async ({ page, request }) => {
  const metamodel = await createProjectWithViews(request, {
    name: "Unique serials",
    projectType: "metamodel",
    views: [
      {
        name: "Types",
        nodes: [
          {
            id: "battery",
            type: "partdef",
            position: { x: 80, y: 80 },
            data: { label: "Battery", type: "Object", attributes: [{ id: "serial", name: "serial", type: "string", value: "", unit: "" }] },
          },
        ],
        edges: [],
      },
    ],
  });
  const { project: meta, firstViewId: metaViewId } = await metamodel.json();
  const typeFlow = await (await request.get(`/api/views/${metaViewId}/flow`)).json();
  const typeNode = typeFlow.nodes[0];
  const batteryTypeId = `mm:${meta.id}:${typeNode.id}`;
  const attrId = typeNode.data.attributes[0].id;

  await page.goto(`/project/${meta.id}/view/${metaViewId}`);
  await openElement(page, "Battery");
  await page.getByTestId("attribute-summary-0").getByTestId("button-attr-edit-0").click();
  await page.getByTestId("checkbox-attr-unique-0").click();
  await page.getByTestId("button-attribute-done").click();
  await saveElementAndDiagram(page);
  await expect
    .poll(async () => (await (await request.get(`/api/views/${metaViewId}/flow`)).json()).nodes[0].data.attributes[0].unique)
    .toBe(true);

  const battery = (id: string, label: string, serial: string, x: number) => ({
    id,
    type: "part",
    position: { x, y: 80 },
    data: {
      label,
      type: "Battery",
      typeId: batteryTypeId,
      attributes: [{ id: `${id}-serial`, name: "serial", type: "string", value: serial, unit: "", inheritedFrom: { nodeId: batteryTypeId, attrId } }],
    },
  });
  const model = await createProjectWithViews(request, {
    name: "Unique serials: packs",
    projectType: "instance",
    referencedMetamodels: [meta.id],
    views: [{ name: "Packs", nodes: [battery("a", "Pack A", "SN-1", 80), battery("b", "Pack B", "sn-1", 380), battery("c", "Pack C", "SN-2", 680)], edges: [] }],
  });
  const { project: inst, firstViewId: instViewId } = await model.json();
  await page.goto(`/project/${inst.id}/view/${instViewId}`);
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
  await page.getByTestId("button-toolbar-validate").click();
  const results = page.getByTestId("validation-results");
  await expect(results).toContainText('"serial" SN-1 is not unique among Battery elements: Pack B has it too.');
  await expect(results).toContainText('"serial" sn-1 is not unique among Battery elements: Pack A has it too.');
  await expect(results).not.toContainText("Pack C");

  // The whole-model check through the API says the same.
  const checked = await (await request.post(`/api/projects/${inst.id}/validate`)).json();
  expect(JSON.stringify(checked)).toContain("is not unique among Battery elements");
});

test("a value corrected on the type reaches its elements; one changed on purpose is marked and can go back (#317)", async ({ page, request }) => {
  const { metamodelUrl, instanceUrl, batteryTypeId } = await createProjects(request, "value-follow");
  const metaViewId = /\/view\/(\d+)/.exec(metamodelUrl)![1];
  const instViewId = /\/view\/(\d+)/.exec(instanceUrl)![1];
  const capacity = (value: string) => ({ id: "capacity", name: "capacity", type: "number", value, unit: "Wh" });
  const meta = await (await request.get(`/api/views/${metaViewId}/flow`)).json();
  const saveType = async (value: string) => {
    meta.nodes[0].data.attributes = [capacity(value), { id: "half", name: "half", type: "derived", formula: "[capacity] / 2", value: "", unit: "Wh" }];
    return (await request.post(`/api/views/${metaViewId}/sync`, { data: { nodes: meta.nodes, edges: meta.edges } })).json();
  };
  await saveType("400");
  const pack = (id: string, label: string, value: string) => ({
    id: `${id}-${batteryTypeId}`,
    type: "part",
    position: { x: id === "same" ? 80 : 400, y: 80 },
    data: {
      label,
      type: "Battery",
      typeId: batteryTypeId,
      inheritStyle: true,
      attributes: [capacity(value), meta.nodes[0].data.attributes[1]].map((attribute) => ({ ...attribute, inheritedFrom: { nodeId: batteryTypeId, attrId: attribute.id } })),
    },
  });
  const inst = await (await request.get(`/api/views/${instViewId}/flow`)).json();
  const nodes = [pack("same", "Same pack", "400"), pack("cold", "Cold pack", "350")];
  expect((await request.post(`/api/views/${instViewId}/sync`, { data: { nodes, edges: inst.edges } })).ok()).toBe(true);

  // The datasheet was wrong.
  expect((await saveType("420")).followedTypeChanges).toBe(1);

  await page.goto(instanceUrl);
  await openElement(page, "Same pack");
  const panel = page.getByTestId("node-attribute-panel");
  await expect(panel.getByTestId("input-attr-value-0")).toHaveValue("420");
  await expect(panel.getByTestId("attribute-summary-1")).toContainText("Value: 210 Wh");
  await expect(panel.getByTestId("attribute-type-value-0")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);

  await openElement(page, "Cold pack");
  await expect(panel.getByTestId("input-attr-value-0")).toHaveValue("350");
  await expect(panel.getByTestId("attribute-type-value-0")).toContainText("Battery: 420 Wh");
  await panel.getByTestId("button-use-type-value-0").click();
  await expect(panel.getByTestId("input-attr-value-0")).toHaveValue("420");
  await expect(panel.getByTestId("attribute-type-value-0")).toHaveCount(0);
  await expect(panel.getByTestId("attribute-summary-1")).toContainText("Value: 210 Wh");
});

test("a formula changed on the type reaches its elements; one changed on purpose is marked and can go back (#280)", async ({ page, request }) => {
  const { metamodelUrl, instanceUrl, batteryTypeId } = await createProjects(request, "follow");
  const metaViewId = /\/view\/(\d+)/.exec(metamodelUrl)![1];
  const instViewId = /\/view\/(\d+)/.exec(instanceUrl)![1];
  const typeAttributes = (formula: string) => [
    { id: "capacity", name: "capacity", type: "number", value: "", unit: "Wh" },
    { id: "reserve", name: "reserve", type: "derived", formula, value: "", unit: "Wh" },
  ];
  const meta = await (await request.get(`/api/views/${metaViewId}/flow`)).json();
  meta.nodes[0].data.attributes = typeAttributes("[capacity] * 0.1");
  expect((await request.post(`/api/views/${metaViewId}/sync`, { data: { nodes: meta.nodes, edges: meta.edges } })).ok()).toBe(true);

  const pack = (id: string, label: string, formula: string) => ({
    id,
    type: "part",
    position: { x: id === "copy" ? 80 : 400, y: 80 },
    data: {
      label,
      type: "Battery",
      typeId: batteryTypeId,
      inheritStyle: true,
      attributes: typeAttributes(formula).map((attribute) => ({
        ...attribute,
        value: attribute.id === "capacity" ? "200" : "",
        inheritedFrom: { nodeId: batteryTypeId, attrId: attribute.id },
      })),
    },
  });
  const inst = await (await request.get(`/api/views/${instViewId}/flow`)).json();
  const nodes = [pack(`copy`, "Copy pack", "[capacity] * 0.1"), pack(`own`, "Own pack", "[capacity] * 0.5")];
  expect((await request.post(`/api/views/${instViewId}/sync`, { data: { nodes, edges: inst.edges } })).ok()).toBe(true);

  // The type's formula is corrected.
  meta.nodes[0].data.attributes = typeAttributes("[capacity] * 0.2");
  const saved = await request.post(`/api/views/${metaViewId}/sync`, { data: { nodes: meta.nodes, edges: meta.edges } });
  expect((await saved.json()).followedTypeChanges).toBe(1);

  await page.goto(instanceUrl);
  await openElement(page, "Copy pack");
  await expect(page.getByTestId("attribute-summary-1")).toContainText("Value: 40 Wh");
  await expect(page.getByTestId("attribute-own-formula-reserve")).toHaveCount(0);
  await page.getByTestId("button-cancel-attributes").click();

  await openElement(page, "Own pack");
  await expect(page.getByTestId("attribute-summary-1")).toContainText("Value: 100 Wh");
  await expect(page.getByTestId("attribute-own-formula-reserve")).toContainText("is calculated with a formula other than Battery's");
  await page.getByTestId("button-use-type-formula-reserve").click();
  await expect(page.getByTestId("attribute-own-formula-reserve")).toHaveCount(0);
  await saveElementAndDiagram(page);
  await page.reload();
  await openElement(page, "Own pack");
  await expect(page.getByTestId("attribute-summary-1")).toContainText("Value: 40 Wh");
});

test("a type's limit keeps its unit when one element is given in another (#621)", async ({ page, request }) => {
  const metamodel = await createProjectWithViews(request, {
    name: "Pump types",
    projectType: "metamodel",
    views: [{
      name: "Types",
      nodes: [{
        id: "pump",
        type: "partdef",
        position: { x: 80, y: 80 },
        data: { label: "Suction pump", type: "Object", attributes: [{ id: "suction", name: "suction", type: "number", value: "", unit: "mmHg", range: { max: "125" } }] },
      }],
      edges: [],
    }],
  });
  const { project: meta, firstViewId: metaViewId } = await metamodel.json();
  const typeId = `mm:${meta.id}:${(await (await request.get(`/api/views/${metaViewId}/flow`)).json()).nodes[0].id}`;
  const created = await createProjectWithViews(request, {
    name: "Ward pumps",
    projectType: "instance",
    referencedMetamodels: [meta.id],
    views: [{
      name: "Main",
      nodes: [{
        id: "birk",
        type: "part",
        position: { x: 0, y: 0 },
        data: {
          label: "Birk", type: "Suction pump", typeId,
          attributes: [{ id: "suction", name: "suction", type: "number", value: "", unit: "mmHg", range: { max: "125" }, inheritedFrom: { nodeId: typeId, attrId: "suction" } }],
        },
      }],
      edges: [],
    }],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await openEditor(page, "Birk");
  await page.getByTestId("button-attr-edit-0").click();
  await page.locator('[data-testid^="unit-picker"], [data-testid*="unit"]').filter({ hasText: "mmHg" }).first().click();
  await page.getByPlaceholder("Search: kg, energy, metre…").fill("kPa");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Done", exact: true }).click();

  await page.getByTestId("input-attr-value-0").fill("18");
  await expect(page.getByTestId("attribute-range-text-0")).toHaveText("Range: ≤ 125 mmHg");
  await expect(page.getByTestId("attribute-range-warning-0")).toHaveText("18 kPa (135.011 mmHg) is above its highest value, 125 mmHg.");
  // It still is the type's range, not one of its own.
  await expect(page.getByTestId("attribute-own-range-suction")).toHaveCount(0);
  await page.getByTestId("button-save-attributes").click();

  await page.getByTestId("button-toolbar-validate").click();
  await expect(page.getByTestId("validation-results")).toContainText('"suction": 18 kPa (135.011 mmHg) is above its highest value, 125 mmHg.');
  await saveDiagram(page);
  const flow = await (await request.get(`/api/views/${firstViewId}/flow`)).json();
  expect(flow.nodes[0].data.attributes[0]).toMatchObject({ unit: "kPa", range: { max: "125", unit: "mmHg" } });

  // The bounds are edited in the unit they are in, or turned into the attribute's.
  await openEditor(page, "Birk");
  await page.getByTestId("button-attr-edit-0").click();
  await page.getByTestId("button-attr-range-0").click();
  const popover = page.getByTestId("attribute-range-0");
  await expect(popover).toContainText("The bounds are in mmHg, the value in kPa.");
  await popover.getByTestId("button-range-own-unit").click();
  await expect(popover.getByTestId("input-range-max")).toHaveValue("16.6653");
  await popover.getByTestId("button-range-done").click();
  await page.getByTestId("button-attribute-done").click();
  await expect(page.getByTestId("attribute-range-text-0")).toHaveText("Range: ≤ 16.6653 kPa");
  await expect(page.getByTestId("attribute-own-range-suction")).toContainText("has a range of its own; Suction pump's is ≤ 125 mmHg.");
  await page.getByTestId("button-use-type-range-suction").click();
  await expect(page.getByTestId("attribute-range-text-0")).toHaveText("Range: ≤ 125 mmHg");
});

test("an element keeps what its type defines, and says where a number is entered instead of calculated (#640)", async ({ page, request }) => {
  const { metamodelUrl, instanceUrl, batteryTypeId } = await createProjects(request, "definitions");
  const [metaViewId, instViewId] = [metamodelUrl, instanceUrl].map((url) => /\/view\/(\d+)/.exec(url)![1]);
  const typeAttributes = [
    { id: "capacity", name: "capacity", type: "number", value: "", unit: "Wh", description: "When new" },
    { id: "reserve", name: "reserve", type: "derived", formula: "[capacity] * 0.1", value: "", unit: "Wh" },
    { id: "cell", name: "cell", type: "list", value: "", options: ["LFP", "NMC"] },
  ];
  const meta = await (await request.get(`/api/views/${metaViewId}/flow`)).json();
  meta.nodes[0].data.attributes = typeAttributes;
  const saveTypes = () => request.post(`/api/views/${metaViewId}/sync`, { data: { nodes: meta.nodes, edges: meta.edges } });
  expect((await saveTypes()).ok()).toBe(true);
  const inst = await (await request.get(`/api/views/${instViewId}/flow`)).json();
  const copies = typeAttributes.map((attribute) => ({ ...attribute, inheritedFrom: { nodeId: batteryTypeId, attrId: attribute.id } }));
  Object.assign(inst.nodes[0].data, {
    attributes: [
      { ...copies[0], value: "200" },
      copies[1],
      { ...copies[2], value: "LFP" },
      { id: "own", name: "shelf", type: "number", value: "3", unit: "" },
    ],
  });
  expect((await request.post(`/api/views/${instViewId}/sync`, { data: { nodes: inst.nodes, edges: inst.edges } })).ok()).toBe(true);
  // An option the type gains reaches the element, which cannot add one itself.
  meta.nodes[0].data.attributes[2].options = ["LFP", "NMC", "LTO"];
  expect((await (await saveTypes()).json()).followedTypeChanges).toBe(1);

  await page.goto(instanceUrl);
  await openElement(page, "Old pack");
  const panel = page.getByTestId("node-attribute-panel");
  for (const button of ["button-attr-duplicate", "button-remove-attribute", "button-attr-range"]) {
    await expect(panel.getByTestId(`${button}-0`)).toHaveCount(0);
    await expect(panel.getByTestId(`${button}-3`)).toBeVisible();
  }
  await panel.getByTestId("button-attr-edit-0").click();
  await expect(dialog(page)).toContainText("defined in the type Battery of Drone parts definitions");
  await expect(dialog(page)).toContainText("When new");
  await expect(page.getByTestId("input-attr-name-0")).toHaveCount(0);
  await expect(page.getByTestId("button-attribute-delete")).toHaveCount(0);
  await page.getByTestId("button-attr-range-0").click();
  await page.getByTestId("input-range-max").fill("250");
  await page.getByTestId("button-range-done").click();
  await expect(page.getByTestId("button-attr-range-0")).toContainText("≤ 250 Wh");
  await page.getByTestId("button-attribute-done").click();
  await expect(panel.getByTestId("attribute-range-text-0")).toHaveText("Range: ≤ 250 Wh");

  await panel.getByTestId("input-attr-value-2").click();
  await page.getByRole("option", { name: "LTO" }).click();
  await panel.getByTestId("button-attr-edit-2").click();
  await expect(page.getByTestId("text-attr-type-2")).toHaveText("Choice");
  await expect(page.getByTestId("input-attr-options-2")).toHaveCount(0);
  await page.getByTestId("button-attribute-cancel").click();

  // Entered instead of calculated: possible, said, and taken back.
  await panel.getByTestId("button-attr-edit-1").click();
  await page.getByTestId("select-attr-type-1").click();
  await expect(page.getByRole("option")).toHaveText(["Number", "Derived Formula", "Related Formula", "Stock"]);
  await page.getByRole("option", { name: "Number" }).click();
  await dialog(page).getByTestId("input-attr-value-1").fill("35");
  await page.getByTestId("button-attribute-done").click();
  await expect(panel.getByTestId("attribute-own-definition-reserve")).toContainText("reserve is entered here, while Battery calculates it.");
  await panel.getByTestId("button-use-type-definition-reserve").click();
  await expect(panel.getByTestId("attribute-own-definition-reserve")).toHaveCount(0);
  await expect(panel.getByTestId("attribute-summary-1")).toContainText("Value: 20 Wh");

  // One of its own is changed as before, also to a name its type has on the way.
  await panel.getByTestId("button-attr-edit-3").click();
  await page.getByTestId("input-attr-name-3").fill("cell");
  await page.getByTestId("input-attr-name-3").fill("cell count");
  await page.getByTestId("button-attribute-done").click();
  await saveElementAndDiagram(page);
  const saved = await (await request.get(`/api/views/${instViewId}/flow`)).json();
  expect(saved.nodes[0].data.attributes.map((attribute: any) => [attribute.name, attribute.type, attribute.value])).toEqual([
    ["capacity", "number", "200"],
    ["reserve", "derived", "20"],
    ["cell", "list", "LTO"],
    ["cell count", "number", "3"],
  ]);
});
