import { expect, test, type APIRequestContext } from "@playwright/test";

// Update from pattern (docs/decisions/patterns.md, U1 to U7): copies follow
// changes made to their pattern only when the modeller reviews and applies
// them; declined changes are not offered again.

let counter = 0;

/** A model with a "Station" pattern inserted and saved once, then the pattern changed. */
async function setup(request: APIRequestContext) {
  const suffix = `${Date.now()}-${++counter}`;
  const project = await (await request.post("/api/projects", { data: { name: `Cell ${suffix}`, projectType: "instance" } })).json();
  const view = await (await request.post(`/api/projects/${project.id}/views`, { data: { name: "Cell" } })).json();
  const created = await request.post(`/api/projects/${project.id}/patterns`, {
    data: {
      name: "Station",
      nodes: [
        { nodeId: "robot", type: "part", position: { x: -150, y: 0 }, data: { label: "Robot {name}", type: "Object" } },
        { nodeId: "weld", type: "part", position: { x: 150, y: 0 }, data: { label: "Weld", type: "Object" } },
      ],
      edges: [{ source: "robot", target: "weld", edgeType: "association", data: { label: "performs" } }],
    },
  });
  expect(created.status()).toBe(201);
  const pattern = (await (await request.get(`/api/projects/${project.id}/patterns`)).json()).find(
    (candidate: { name: string }) => candidate.name === "Station",
  );
  const copy = await (
    await request.post(`/api/views/${view.id}/patterns/${pattern.id}/instantiate`, { data: { position: { x: 300, y: 200 }, name: "A" } })
  ).json();
  await request.post(`/api/views/${view.id}/sync`, { data: { nodes: copy.nodes, edges: copy.edges } });

  // The pattern changes: Weld is renamed, a Seam is added after it.
  const flow = await (await request.get(`/api/views/${pattern.id}/flow`)).json();
  const weld = flow.nodes.find((node: { data: { label: string } }) => node.data.label === "Weld");
  weld.data.label = "Spot weld";
  await request.post(`/api/views/${pattern.id}/sync`, {
    data: {
      nodes: [
        ...flow.nodes.map((node: Record<string, unknown>) => ({ id: node.id, type: node.type, position: node.position, data: node.data })),
        { id: `seam-${suffix}`, type: "part", position: { x: 450, y: 0 }, data: { label: "Seam {name}", type: "Object" } },
      ],
      edges: [
        ...flow.edges,
        { id: `produces-${suffix}`, source: weld.id, target: `seam-${suffix}`, edgeType: "association", data: { label: "produces" } },
      ],
    },
  });
  return { project, view, pattern };
}

const element = (page: import("@playwright/test").Page, label: string) => page.locator(".react-flow__node", { hasText: label });

test("review what changed in a pattern and apply it to its copy", async ({ page, request }) => {
  const { project, view } = await setup(request);
  await page.goto(`/project/${project.id}/view/${view.id}`);
  await expect(element(page, "Robot A")).toBeVisible();

  await page.getByTestId("button-toolbar-update-from-pattern").click();
  const dialog = page.getByTestId("pattern-update-dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId("pattern-change-label")).toHaveText([
    "Spot weld",
    "Seam A",
    "Weld → Seam A (produces)",
  ]);
  // Decline the rename, take the new element and its relationship.
  await dialog.getByTestId("checkbox-pattern-change").first().click();
  await page.getByTestId("button-apply-pattern-update").click();
  await expect(dialog).toBeHidden();

  await expect(element(page, "Seam A")).toBeVisible();
  await expect(element(page, "Weld")).toHaveCount(1);
  await expect(element(page, "Spot weld")).toHaveCount(0);
  await expect(page.locator(".react-flow__edge")).toHaveCount(2);

  // Declined changes are not offered again.
  await page.getByTestId("button-toolbar-update-from-pattern").click();
  await expect(page.getByText("The copies match their patterns.", { exact: true })).toBeVisible();
  await expect(dialog).toBeHidden();

  await page.getByTestId("button-save-diagram-header").click();
  await expect(page.getByTestId("diagram-save-status")).toContainText("All changes saved");
  const saved = await (await request.get(`/api/views/${view.id}/flow`)).json();
  expect(saved.nodes).toHaveLength(3);
  expect(saved.edges).toHaveLength(2);
});

test("an element new in the pattern does not cover one that stands in its place (#516)", async ({ page, request }) => {
  const { project, view } = await setup(request);
  // Where the pattern has its Seam beside this copy, the modeller has put a camera.
  const flow = await (await request.get(`/api/views/${view.id}/flow`)).json();
  const at = (label: string) => flow.nodes.find((node: { data: { label: string } }) => node.data.label === label).position;
  const camera = { x: at("Weld").x + 300, y: at("Weld").y };
  await request.post(`/api/views/${view.id}/sync`, {
    data: {
      nodes: [...flow.nodes, { id: `camera-${view.id}`, type: "part", position: camera, data: { label: "Camera", type: "Object" } }],
      edges: flow.edges,
    },
  });
  await page.goto(`/project/${project.id}/view/${view.id}`);
  await expect(element(page, "Camera")).toBeVisible();
  await page.getByTestId("button-toolbar-update-from-pattern").click();
  await page.getByTestId("button-apply-pattern-update").click();
  await expect(element(page, "Seam A")).toBeVisible();
  const [a, b] = [(await element(page, "Seam A").boundingBox())!, (await element(page, "Camera").boundingBox())!];
  expect(a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height).toBe(false);
});
