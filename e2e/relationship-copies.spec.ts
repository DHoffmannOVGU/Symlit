import { expect, test } from "@playwright/test";

// A relationship drawn in one diagram, between elements another diagram also
// shows, is marked there and can be shown as the same relationship (#130).

test("a hidden relationship is marked on its element and shown as a linked copy", async ({ page, request }) => {
  const project = await (await request.post("/api/projects", { data: { name: "Linked copies", projectType: "metamodel" } })).json();
  const first = await (await request.post(`/api/projects/${project.id}/views`, { data: { name: "Overview" } })).json();
  const second = await (await request.post(`/api/projects/${project.id}/views`, { data: { name: "Detail" } })).json();
  const nodes = [
    { id: `a-${project.id}`, type: "partdef", position: { x: 100, y: 100 }, data: { label: "Alpha", attributes: [] } },
    { id: `b-${project.id}`, type: "partdef", position: { x: 500, y: 300 }, data: { label: "Beta", attributes: [] } },
  ];
  const edge = {
    id: `ab-${project.id}`,
    source: nodes[0].id,
    target: nodes[1].id,
    edgeType: "association",
    sourceHandle: null,
    targetHandle: null,
    data: { label: "uses" },
  };
  expect((await request.post(`/api/views/${first.id}/sync`, { data: { nodes, edges: [edge] } })).ok()).toBe(true);
  expect((await request.post(`/api/views/${second.id}/sync`, { data: { nodes, edges: [] } })).ok()).toBe(true);

  await page.goto(`/project/${project.id}/view/${second.id}`);
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
  await expect(page.locator(".react-flow__edge")).toHaveCount(0);
  const badges = page.getByTestId("element-hidden-relationships");
  await expect(badges).toHaveCount(2);
  await expect(badges.first()).toHaveText("+1 hidden");

  await badges.first().click();
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
  await expect(badges).toHaveCount(0);
  await page.getByTestId("button-save-diagram-header").click();
  await expect(page.getByTestId("diagram-save-status").getByText("All changes saved")).toBeVisible();

  const stored = (await (await request.get(`/api/views/${second.id}/flow`)).json()).edges;
  expect(stored).toHaveLength(1);
  expect(stored[0].data.copyOf).toBe(edge.id);
  expect(stored[0].data.label).toBe("uses");
  const graph = await (await request.get(`/api/projects/${project.id}/graph`)).json();
  expect(graph.relationships).toHaveLength(1);
});
