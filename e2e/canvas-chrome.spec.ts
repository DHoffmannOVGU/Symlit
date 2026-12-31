import { expect, test, type Locator } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";
import { autoLayout } from "./support/auto-layout";

// The canvas's own controls must not cover each other.

const overlaps = async (a: Locator, b: Locator) => {
  const [boxA, boxB] = [await a.boundingBox(), await b.boundingBox()];
  if (!boxA || !boxB) return false;
  return boxA.x < boxB.x + boxB.width && boxA.x + boxA.width > boxB.x && boxA.y < boxB.y + boxB.height && boxA.y + boxA.height > boxB.y;
};

test("an element's edit bar goes below it when above would cover the canvas toolbar", async ({ page, request }) => {
  const created = await createProjectWithViews(request, {
      name: "Edit bar",
      projectType: "instance",
      views: [
        {
          name: "Main",
          nodes: [
            { id: "top", type: "part", position: { x: 0, y: 0 }, data: { label: "Top element", type: "Object", attributes: [] } },
            { id: "low", type: "part", position: { x: 0, y: 500 }, data: { label: "Lower element", type: "Object", attributes: [] } },
          ],
          edges: [],
        },
      ],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);

  await page.locator(".react-flow__node", { hasText: "Top element" }).click();
  const bar = page.getByTestId("element-action-bar");
  await expect(bar).toHaveAttribute("data-placement", "below");
  for (const id of ["graph", "auto-layout", "validate", "help"]) {
    expect(await overlaps(bar, page.getByTestId(`button-toolbar-${id}`))).toBe(false);
  }

  await page.locator(".react-flow__node", { hasText: "Lower element" }).click();
  await expect(bar).toHaveAttribute("data-placement", "above");
});

test("the save button says what it does; the state is shown next to it; Ctrl+S saves", async ({ page, request }) => {
  const created = await createProjectWithViews(request, {
      name: "Saving",
      projectType: "instance",
      views: [
        {
          name: "Main",
          // Two elements on the same spot, so Auto layout has something to change.
          nodes: [
            { id: "a", type: "part", position: { x: 0, y: 0 }, data: { label: "Pump", type: "Object", attributes: [] } },
            { id: "b", type: "part", position: { x: 0, y: 0 }, data: { label: "Valve", type: "Object", attributes: [] } },
          ],
          edges: [],
        },
      ],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);

  const save = page.getByTestId("button-save-diagram-header");
  const status = page.getByTestId("diagram-save-status");
  await expect(save).toHaveText("Save");
  await expect(save).toBeDisabled();
  await expect(status).toHaveText("All changes saved");

  await autoLayout(page);
  await expect(status).toHaveText("Unsaved changes");
  await expect(save).toBeEnabled();

  await page.keyboard.press("ControlOrMeta+s");
  await expect(status).toHaveText("All changes saved");
  await expect(save).toBeDisabled();
});

test("validation lists issues beside the canvas and shows the element; a clean result is only a note", async ({ page, request }) => {
  const metamodel = await createProjectWithViews(request, {
    name: "Validation types",
    projectType: "metamodel",
    views: [{ name: "Types", nodes: [{ id: "pump", type: "partdef", position: { x: 0, y: 0 }, data: { label: "Pump", type: "Object", attributes: [] } }], edges: [] }],
  });
  const { project: meta, firstViewId: metaViewId } = await metamodel.json();
  const flow = await (await request.get(`/api/views/${metaViewId}/flow`)).json();
  const pumpType = `mm:${meta.id}:${flow.nodes[0].id}`;
  const created = await createProjectWithViews(request, {
      name: "Validation",
      projectType: "instance",
      referencedMetamodels: [meta.id],
      views: [
        {
          name: "Main",
          nodes: [
            { id: "ok", type: "part", position: { x: 0, y: 0 }, data: { label: "Pump 1", type: "Pump", typeId: pumpType, attributes: [] } },
            // Its type no longer exists in the metamodel.
            { id: "bad", type: "part", position: { x: 400, y: 0 }, data: { label: "Orphan", type: "Valve", typeId: `mm:${meta.id}:gone`, attributes: [] } },
          ],
          edges: [],
        },
      ],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await expect(page.locator(".react-flow__node")).toHaveCount(2);

  await page.getByTestId("button-toolbar-validate").click();
  const results = page.getByTestId("validation-results");
  await expect(results).toContainText("1 issue in this diagram");
  await expect(results).toContainText("Orphan");
  // Not a modal: the canvas stays usable, and the issue leads to its element.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByTestId("validation-issue-0").click();
  await expect(page.locator(".react-flow__node.selected")).toContainText("Orphan");

  // Fix it (delete the orphan) and validate again: the panel goes away.
  await page.keyboard.press("Delete");
  await page.getByRole("button", { name: /delete/i }).last().click();
  await expect(page.locator(".react-flow__node")).toHaveCount(1);
  await page.getByTestId("button-validate-again").click();
  await expect(results).toHaveCount(0);
  await expect(page.getByText("No issues in this diagram", { exact: true })).toBeVisible();

  // Ctrl+Z brings the element back.
  await page.locator(".react-flow__pane").click({ position: { x: 20, y: 300 } });
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
});

test("the table shows names and attribute values instead of ids, and values can be edited there", async ({ page, request }) => {
  const created = await createProjectWithViews(request, {
    name: "Table",
    projectType: "instance",
    views: [
      {
        name: "Main",
        nodes: [
          {
            id: "drone",
            type: "part",
            position: { x: 0, y: 0 },
            data: {
              label: "Courier with a long descriptive name",
              type: "Object",
              attributes: [{ id: "mass", name: "mass", value: "4.2", unit: "kg", type: "number" }],
            },
          },
          { id: "pack", type: "part", position: { x: 400, y: 0 }, data: { label: "Pack A", type: "Object", attributes: [] } },
        ],
        edges: [{ id: "e", source: "drone", target: "pack", edgeType: "association", sourceHandle: "right", targetHandle: "left", data: { edgeType: "association", label: "powered by" } }],
      },
    ],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
  await page.getByTestId("button-toolbar-table").click();

  // No internal ids anywhere; the attribute has its own column with the unit.
  await expect(page.getByText(/drone-[0-9a-f]{8}/)).toHaveCount(0);
  await expect(page.getByTestId("table-attribute-column-mass")).toBeVisible();
  const mass = page.locator(`[data-element-name="Courier with a long descriptive name"]`).getByTestId("table-attribute-mass");
  await expect(mass).toContainText("kg");
  // Relationships name the elements they connect.
  const relationship = page.getByRole("row", { name: /powered by/ });
  await expect(relationship).toContainText("Courier with a long descriptive name");
  await expect(relationship).toContainText("Pack A");

  // Edit the value in the table; the element has it afterwards, and it is one undo step.
  await mass.getByRole("textbox").fill("5.5");
  await page.getByTestId("button-toolbar-graph").click();
  await page.locator(".react-flow__node", { hasText: "Courier" }).dblclick();
  await expect(page.getByTestId("input-attr-value-0")).toHaveValue("5.5");
  await page.getByTestId("button-cancel-attributes").click();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await page.locator(".react-flow__node", { hasText: "Courier" }).dblclick();
  await expect(page.getByTestId("input-attr-value-0")).toHaveValue("4.2");
});

test("a metamodel that builds on another lists its types to specialize, without dropdowns", async ({ page, request }) => {
  const base = await createProjectWithViews(request, {
    name: "Base vocabulary",
    projectType: "metamodel",
    views: [
      {
        name: "Types",
        nodes: [
          { id: "vehicle", type: "partdef", position: { x: 0, y: 0 }, data: { label: "Vehicle", type: "Object", attributes: [] } },
          // Kinds the old palette left out when specializing.
          { id: "alarm", type: "eventdef", position: { x: 300, y: 0 }, data: { label: "Alarm", type: "Event", attributes: [] } },
        ],
        edges: [],
      },
    ],
  });
  const { project: baseProject } = await base.json();
  const derived = await createProjectWithViews(request, {
    name: "Drone vocabulary",
    projectType: "metamodel",
    referencedMetamodels: [baseProject.id],
    views: [{ name: "Types", nodes: [], edges: [] }],
  });
  const { project, firstViewId } = await derived.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);

  // Built-in kinds and the base metamodel's types are both there, in groups.
  await expect(page.getByTestId("button-create-sidebar-partdef")).toBeVisible();
  const group = page.getByTestId(`palette-group-${baseProject.id}`);
  await expect(group).toContainText("Specialize a type of Base vocabulary");
  await expect(group).toContainText("Vehicle");
  await expect(group).toContainText("Alarm");
  // The palette has no dropdowns (the header's "Build on metamodels" chooser is not the palette, #100).
  await expect(page.locator('[data-sidebar="sidebar"]').getByRole("combobox")).toHaveCount(0);
  await expect(page.getByTestId("button-metamodel-selector")).toHaveText(/1 Metamodel selected/);

  // Search narrows both groups; clicking a type creates one that specializes it.
  await page.getByTestId("input-palette-search").fill("alarm");
  await expect(page.getByTestId("button-create-sidebar-partdef")).toHaveCount(0);
  await group.getByText("Alarm").click();
  await expect(page.locator(".react-flow__node")).toHaveCount(1);
});

test("auto-save is off by default; switched on, changes save by themselves and quietly", async ({ page, request }) => {
  const created = await createProjectWithViews(request, {
    name: "Auto-save",
    projectType: "instance",
    views: [
      {
        name: "Main",
        nodes: [
          { id: "a", type: "part", position: { x: 0, y: 0 }, data: { label: "Pump", type: "Object", attributes: [] } },
          { id: "b", type: "part", position: { x: 0, y: 0 }, data: { label: "Valve", type: "Object", attributes: [] } },
        ],
        edges: [],
      },
    ],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  const status = page.getByTestId("diagram-save-status");
  const positions = async () =>
    (await (await request.get(`/api/views/${firstViewId}/flow`)).json()).nodes.map(
      (node: { position: { x: number; y: number } }) => `${node.position.x},${node.position.y}`,
    );

  // Off by default: a change stays unsaved until the user saves.
  await autoLayout(page);
  await expect(status).toHaveText("Unsaved changes");
  await page.waitForTimeout(2500);
  await expect(status).toHaveText("Unsaved changes");
  expect(new Set(await positions()).size).toBe(1);

  // Switched on, the pending change is saved without a click and without a "Saved" toast.
  await page.getByTestId("button-toolbar-settings").click();
  await page.getByTestId("toggle-auto-save").click();
  await page.keyboard.press("Escape");
  await expect(status).toHaveText("All changes saved");
  await expect(page.getByText("Your diagram has been saved successfully.")).toHaveCount(0);
  expect(new Set(await positions()).size).toBe(2);

  // The setting is remembered.
  await page.reload();
  await page.getByTestId("button-toolbar-settings").click();
  await expect(page.getByTestId("toggle-auto-save")).toHaveAttribute("data-state", "checked");
});
