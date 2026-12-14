import { expect, test } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";
import { card, openEditor } from "./support/tutorial";

// Full-stack: formulas work out the unit of their result, and the editor and
// Validate say where units do not fit (#56).

test("a formula's unit is calculated, and a missing conversion is reported", async ({ page, request }) => {
  const attributes = [
    { id: "power", name: "power", type: "number", value: "2", unit: "kW" },
    { id: "hours", name: "hours", type: "number", value: "3", unit: "h" },
    { id: "energy", name: "energy", type: "derived", formula: "[power] * [hours]", value: "6", unit: "" },
    { id: "annual", name: "annual energy", type: "number", value: "5000", unit: "MWh" },
    { id: "gwh", name: "in GWh", type: "derived", formula: "[annual energy]", value: "5000", unit: "GWh" },
  ];
  const created = await createProjectWithViews(request, {
    name: "Units",
    projectType: "instance",
    views: [{ name: "Main", nodes: [{ id: "plant", type: "part", position: { x: 0, y: 0 }, data: { label: "Plant", type: "Plant", attributes } }], edges: [] }],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await expect(card(page, "Plant")).toBeVisible();

  await page.getByTestId("button-toolbar-validate").click();
  await expect(page.getByTestId("validation-results")).toContainText('Units: "in GWh" of Plant may be off');

  await openEditor(page, "Plant");
  const panel = page.getByTestId("node-attribute-panel");
  // No unit of its own: the one the formula works out is shown with the value.
  await expect(panel.getByTestId("attribute-summary-2")).toContainText("6 kW·h");
  await expect(panel.getByTestId("attribute-unit-warning-4")).toContainText("it gives MWh, but the attribute is in GWh: multiply by 0.001 to convert");
  await page.getByTestId("button-attr-open-4").click();
  await expect(page.getByTestId("formula-unit-warning-4")).toBeVisible();
});
