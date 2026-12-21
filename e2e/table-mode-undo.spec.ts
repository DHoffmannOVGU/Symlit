import { expect, test } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";

// Text typed into a name or description in the table is one undo step, like an attribute value:
// undo gives back the text from before the field was focused, not the text minus one letter.

test("a name and a description typed in the table are one undo step each", async ({ page, request }) => {
  const created = await createProjectWithViews(request, {
    name: "Table undo",
    projectType: "instance",
    views: [
      {
        name: "Main",
        nodes: [
          { id: "pump", type: "part", position: { x: 0, y: 0 }, data: { label: "Pump", type: "Object", attributes: [] } },
          { id: "tank", type: "part", position: { x: 400, y: 0 }, data: { label: "Tank", type: "Object", attributes: [] } },
        ],
        edges: [
          {
            id: "e",
            source: "pump",
            target: "tank",
            edgeType: "association",
            sourceHandle: "right",
            targetHandle: "left",
            data: { edgeType: "association", label: "fills" },
          },
        ],
      },
    ],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
  await page.getByTestId("button-toolbar-table").click();

  const pumpRow = page.locator('[data-testid="table-element-row"][data-element-name^="Pump"]');
  const name = pumpRow.locator("input").first();
  await name.click();
  await name.press("End");
  await page.keyboard.type(" P1");
  await expect(name).toHaveValue("Pump P1");
  const description = pumpRow.locator("input").nth(1);
  await description.click();
  await page.keyboard.type("Main");
  await expect(description).toHaveValue("Main");
  const relationshipRow = page.getByTestId("canvas-table-mode").locator("table").nth(1).locator("tbody tr").first();
  const relationship = relationshipRow.locator("input").first();
  await relationship.click();
  await relationship.press("End");
  await page.keyboard.type(" up");
  await expect(relationship).toHaveValue("fills up");

  // Back on the canvas, one undo step restores the whole relationship label, and leaves the rest.
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await page.getByTestId("button-toolbar-graph").click();
  await undo.click();
  await page.getByTestId("button-toolbar-table").click();
  await expect(relationship).toHaveValue("fills");
  await expect(name).toHaveValue("Pump P1");
  await expect(description).toHaveValue("Main");

  // Two more restore the description and the name; then nothing is left to undo.
  await page.getByTestId("button-toolbar-graph").click();
  await undo.click();
  await undo.click();
  await expect(undo).toBeDisabled();
  await page.getByTestId("button-toolbar-table").click();
  await expect(pumpRow.locator("input").first()).toHaveValue("Pump");
  await expect(pumpRow.locator("input").nth(1)).toHaveValue("");
});
