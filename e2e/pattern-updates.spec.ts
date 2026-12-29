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
  // Which copy it is about (#586).
  await expect(dialog.getByTestId("pattern-copy-elements")).toHaveText("Robot A, Weld");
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

test("a copy adapted to another size takes over a different change of its pattern (#527)", async ({ page, request }) => {
  const suffix = `${Date.now()}-${++counter}`;
  const project = await (await request.post("/api/projects", { data: { name: `Press ${suffix}`, projectType: "instance" } })).json();
  const view = await (await request.post(`/api/projects/${project.id}/views`, { data: { name: "Press" } })).json();
  const attributes = [
    { id: "bore", name: "bore", type: "number", value: "63" },
    { id: "force", name: "needed force", type: "number", value: "2500" },
    { id: "both", name: "sum", type: "derived", formula: "[attr:bore] + [attr:force]", value: "2563" },
  ];
  await request.post(`/api/projects/${project.id}/patterns`, {
    data: { name: "Press unit", nodes: [{ nodeId: "unit", type: "part", position: { x: 0, y: 0 }, data: { label: "Press unit", type: "Object", attributes } }], edges: [] },
  });
  const [pattern] = await (await request.get(`/api/projects/${project.id}/patterns`)).json();
  const copy = await (await request.post(`/api/views/${view.id}/patterns/${pattern.id}/instantiate`, { data: { position: { x: 300, y: 200 } } })).json();
  copy.nodes[0].data.attributes[0].value = "80";
  copy.nodes[0].data.attributes[2].value = "2580";
  await request.post(`/api/views/${view.id}/sync`, { data: { nodes: copy.nodes, edges: [] } });
  const changePattern = async (values: string[]) => {
    const flow = await (await request.get(`/api/views/${pattern.id}/flow`)).json();
    values.forEach((value, index) => (flow.nodes[0].data.attributes[index].value = value));
    await request.post(`/api/views/${pattern.id}/sync`, { data: flow });
  };

  await changePattern(["63", "1000", "1063"]);
  await page.goto(`/project/${project.id}/view/${view.id}`);
  await page.getByTestId("button-toolbar-update-from-pattern").click();
  const dialog = page.getByTestId("pattern-update-dialog");
  await expect(dialog).toContainText("Changed in the pattern: needed force (2500 → 1000)");
  await expect(dialog.getByTestId("checkbox-pattern-change")).toHaveCount(1);
  await expect(dialog.getByTestId("checkbox-pattern-change")).toBeChecked();
  await page.getByTestId("button-apply-pattern-update").click();
  await page.getByTestId("button-save-diagram-header").click();
  await expect(page.getByTestId("diagram-save-status")).toContainText("All changes saved");
  const valuesSaved = async () =>
    (await (await request.get(`/api/views/${view.id}/flow`)).json()).nodes[0].data.attributes.map((a: { value: string }) => a.value);
  expect(await valuesSaved()).toEqual(["80", "1000", "1080"]);

  // Both changed the bore: listed by itself, unticked, beside what only the pattern changed.
  await changePattern(["100", "1200", "1300"]);
  await page.getByTestId("button-toolbar-update-from-pattern").click();
  const boxes = dialog.getByTestId("checkbox-pattern-change");
  await expect(boxes).toHaveCount(2);
  await expect(dialog).toContainText("bore (80 here, 100 in the pattern)");
  await boxes.nth(1).click();
  await page.getByTestId("button-apply-pattern-update").click();
  await page.getByTestId("button-save-diagram-header").click();
  await expect.poll(valuesSaved).toEqual(["100", "1200", "1300"]);
});
