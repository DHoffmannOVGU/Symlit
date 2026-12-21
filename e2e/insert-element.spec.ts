import { expect, test } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";

// Placing an element of another diagram into the open one, from the sidebar's element list:
// it appears where it was placed, selected alone, and stays in the other diagram too.

test("an element from another diagram is placed here and selected alone", async ({ page, request }) => {
  const created = await createProjectWithViews(request, {
    name: "Plant types",
    projectType: "metamodel",
    views: [
      {
        name: "Structure",
        nodes: [
          { id: "pump", type: "partdef", position: { x: 80, y: 80 }, data: { label: "Pump", type: "Object", attributes: [] } },
          { id: "valve", type: "partdef", position: { x: 400, y: 80 }, data: { label: "Valve", type: "Object", attributes: [] } },
        ],
        edges: [],
      },
      {
        name: "Behaviour",
        nodes: [{ id: "flow", type: "actiondef", position: { x: 80, y: 80 }, data: { label: "Move water", type: "Behavior", attributes: [] } }],
        edges: [],
      },
    ],
  });
  const { project, firstViewId } = await created.json();
  const views = await (await request.get(`/api/projects/${project.id}/views`)).json();
  const behaviour = views.find((view: { name: string }) => view.name === "Behaviour");
  const flowId = (await (await request.get(`/api/views/${behaviour.id}/flow`)).json()).nodes[0].id;

  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  const cards = page.locator(".react-flow__node");
  await expect(cards).toHaveCount(2);
  await cards.filter({ hasText: "Pump" }).click();
  await expect(cards.filter({ hasText: "Pump" })).toHaveClass(/selected/);

  await page.getByRole("tab", { name: "Diagrams" }).click();
  await page.getByTestId(`button-toggle-view-elements-${behaviour.id}`).click();
  await page.getByTestId(`button-insert-node-${flowId}`).click();

  const placed = cards.filter({ hasText: "Move water" });
  await expect(placed).toHaveCount(1);
  await expect(placed).toHaveClass(/selected/);
  await expect(page.locator(".react-flow__node.selected")).toHaveCount(1);
  // Placing it is stored right away.
  const stored = await (await request.get(`/api/views/${firstViewId}/flow`)).json();
  expect(stored.nodes.map((node: { id: string }) => node.id)).toContain(flowId);
});
