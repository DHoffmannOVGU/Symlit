import { expect, test } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";

// The element panel's Type list offers the built-in kinds in the catalog's order, shows the kind of an
// untyped element (also under an old name such as Requirement), and stores the kind chosen.

test("the Type list shows and sets an untyped element's built-in kind", async ({ page, request }) => {
  const created = await createProjectWithViews(request, {
    name: "Kinds in the panel",
    projectType: "instance",
    views: [{
      name: "Needs",
      nodes: [{ id: "quiet", type: "part", position: { x: 80, y: 80 }, data: { label: "Quiet ride", type: "Requirement", attributes: [] } }],
      edges: [],
    }],
  });
  const { project, firstViewId } = await created.json();

  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await page.locator(".react-flow__node", { hasText: "Quiet ride" }).dblclick();
  const typeSelect = page.getByTestId("select-node-type");
  await expect(typeSelect).toContainText("Need (Default)");

  await typeSelect.click();
  const kinds = page.getByRole("option").filter({ hasText: "(Default)" });
  await expect(kinds).toHaveText([
    "Object (Default)",
    "Behavior (Default)",
    "Concern (Default)",
    "Performer (Default)",
    "Need (Default)",
    "Event (Default)",
    "Capability (Default)",
    "Measure (Default)",
  ]);
  await page.getByRole("option", { name: "Behavior (Default)" }).click();
  await expect(typeSelect).toContainText("Behavior (Default)");

  await page.getByTestId("button-save-attributes").click();
  await page.getByTestId("button-save-diagram-header").click();
  await expect(page.getByTestId("button-save-diagram-header")).toBeDisabled();
  const flow = await (await request.get(`/api/views/${firstViewId}/flow`)).json();
  expect(flow.nodes[0].data.type).toBe("Behavior");
  expect(flow.nodes[0].data.typeId).toBeUndefined();
});
