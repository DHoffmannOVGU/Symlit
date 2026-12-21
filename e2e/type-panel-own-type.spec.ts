import { expect, test } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";

// A type's panel in a metamodel offers the other types as its type, never the type itself.
// The diagram's list of types does not depend on what is selected (#260): the panel leaves
// the open type out of its own choices.

test("a type's Type list offers the other types but not the type itself", async ({ page, request }) => {
  const created = await createProjectWithViews(request, {
    name: "Own type",
    projectType: "metamodel",
    views: [{
      name: "Types",
      nodes: [
        { id: "pump", type: "partdef", position: { x: 80, y: 80 }, data: { label: "Pump", type: "Object", attributes: [] } },
        { id: "valve", type: "partdef", position: { x: 420, y: 80 }, data: { label: "Valve", type: "Object", attributes: [] } },
      ],
      edges: [],
    }],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);

  for (const [own, other] of [["Pump", "Valve"], ["Valve", "Pump"]]) {
    await page.locator(".react-flow__node", { hasText: own }).dblclick();
    const typeSelect = page.getByTestId("select-node-type");
    await typeSelect.click();
    await expect(page.getByRole("option", { name: other, exact: true })).toBeVisible();
    await expect(page.getByRole("option", { name: own, exact: true })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.getByTestId("button-cancel-attributes").click();
    await expect(page.getByTestId("select-node-type")).toHaveCount(0);
  }
});
