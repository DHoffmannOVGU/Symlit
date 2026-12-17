import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

// Pattern editing in the interface: marking an element as shared or as an
// option in the element panel, detaching a copy from its pattern, and finding
// and configuring a pattern in the sidebar. The effect of each is checked
// where it matters: what an insert copies, what was saved, what is offered.

type FlowNode = { id: string; data: Record<string, unknown> & { label: string } };

async function setup(request: APIRequestContext, patternNodes: Array<{ nodeId: string; label: string; x: number }>) {
  const suffix = randomUUID().slice(0, 8);
  const project = await (await request.post("/api/projects", { data: { name: `Patterns ${suffix}`, projectType: "instance" } })).json();
  const view = await (await request.post(`/api/projects/${project.id}/views`, { data: { name: "Cell" } })).json();
  const created = await request.post(`/api/projects/${project.id}/patterns`, {
    data: {
      name: "Station",
      nodes: patternNodes.map(({ nodeId, label, x }) => ({ nodeId, type: "part", position: { x, y: 0 }, data: { label, type: "Object" } })),
      edges:
        patternNodes.length > 1
          ? [{ source: patternNodes[0].nodeId, target: patternNodes[1].nodeId, edgeType: "association", data: { label: "meets" } }]
          : [],
    },
  });
  expect(created.status()).toBe(201);
  const pattern = (await (await request.get(`/api/projects/${project.id}/patterns`)).json()).find(
    (candidate: { name: string }) => candidate.name === "Station",
  );
  return { project, view, pattern };
}

const element = (page: Page, label: string) => page.locator(".react-flow__node", { hasText: label });

async function openElement(page: Page, label: string) {
  await expect(async () => {
    await element(page, label).first().dblclick();
    await expect(page.getByTestId("node-attribute-panel")).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10_000 });
}

async function save(page: Page) {
  await page.getByTestId("button-save-diagram-header").click();
  await expect(page.getByTestId("diagram-save-status")).toHaveText("All changes saved");
}

async function insertPattern(page: Page, patternId: number) {
  await page.getByRole("tab", { name: "Diagrams" }).click();
  await page.getByTestId(`button-insert-pattern-${patternId}`).click();
  const dialog = page.getByTestId("pattern-insert-dialog");
  // Some patterns ask for a name or options first.
  if (await dialog.isVisible({ timeout: 1000 }).catch(() => false)) {
    await page.getByTestId("button-insert-named-pattern").click();
    await expect(dialog).toBeHidden();
  }
}

test("an element marked Shared in a pattern is copied by the first insert and linked to by later ones", async ({ page, request }) => {
  const { project, view, pattern } = await setup(request, [
    { nodeId: "robot", label: "Robot", x: 0 },
    { nodeId: "standard", label: "ISO 10218", x: 300 },
  ]);

  // In the pattern, the standard becomes shared.
  await page.goto(`/project/${project.id}/view/${pattern.id}`);
  await expect(element(page, "ISO 10218")).toBeVisible();
  await expect(page.getByTestId("element-shared-badge")).toHaveCount(0);
  await openElement(page, "ISO 10218");
  await page.getByTestId("checkbox-pattern-shared").click();
  await page.getByTestId("button-save-attributes").click();
  await expect(element(page, "ISO 10218").getByTestId("element-shared-badge")).toBeVisible();
  await expect(page.getByTestId("element-shared-badge")).toHaveCount(1);
  await save(page);
  const patternFlow = await (await request.get(`/api/views/${pattern.id}/flow`)).json();
  const byLabel = (label: string) => patternFlow.nodes.find((node: FlowNode) => node.data.label === label);
  expect(byLabel("ISO 10218").data.shared).toBe(true);
  expect(byLabel("Robot").data.shared).toBeUndefined();

  // Inserted twice in the model, the first not saved yet: two robots, one standard, both robots meet it.
  await page.goto(`/project/${project.id}/view/${view.id}`);
  await insertPattern(page, pattern.id);
  await expect(element(page, "Robot")).toHaveCount(1);
  await insertPattern(page, pattern.id);
  await expect(element(page, "Robot")).toHaveCount(2);
  await save(page);

  const model = await (await request.get(`/api/views/${view.id}/flow`)).json();
  const robots = model.nodes.filter((node: FlowNode) => node.data.label === "Robot");
  const standards = model.nodes.filter((node: FlowNode) => node.data.label === "ISO 10218");
  expect(robots).toHaveLength(2);
  expect(standards).toHaveLength(1);
  const meets = model.edges.filter((edge: { data: { label?: string } }) => edge.data.label === "meets");
  expect(meets.map((edge: { source: string }) => edge.source).sort()).toEqual(robots.map((robot: FlowNode) => robot.id).sort());
  for (const edge of meets) expect(edge.target).toBe(standards[0].id);

  // In another diagram of the same model (the server knows the saved standard), an insert links to it too.
  const other = await (await request.post(`/api/projects/${project.id}/views`, { data: { name: "Cell 2" } })).json();
  await page.goto(`/project/${project.id}/view/${other.id}`);
  await insertPattern(page, pattern.id);
  await expect(element(page, "Robot")).toHaveCount(1);
  await save(page);
  const second = await (await request.get(`/api/views/${other.id}/flow`)).json();
  const secondStandards = second.nodes.filter((node: FlowNode) => node.data.label === "ISO 10218");
  expect(secondStandards.map((node: FlowNode) => node.id)).toEqual([standards[0].id]);
  const secondRobot = second.nodes.find((node: FlowNode) => node.data.label === "Robot");
  expect(second.edges).toEqual([expect.objectContaining({ source: secondRobot.id, target: standards[0].id })]);
});

test("an element marked Option in a pattern becomes one of its options, with the link chosen", async ({ page, request }) => {
  const { project, view, pattern } = await setup(request, [
    { nodeId: "robot", label: "Robot", x: 0 },
    { nodeId: "welding", label: "Welding", x: 300 },
    { nodeId: "gluing", label: "Gluing", x: 600 },
  ]);
  await page.goto(`/project/${project.id}/view/${pattern.id}`);
  await expect(element(page, "Welding")).toBeVisible();

  for (const label of ["Welding", "Gluing"]) {
    await openElement(page, label);
    await page.getByTestId("checkbox-pattern-option").click();
    // An option is never copied, so it cannot be shared too.
    await expect(page.getByTestId("checkbox-pattern-shared")).toHaveCount(0);
    await page.getByTestId("select-pattern-option-link").selectOption("alternative");
    await page.getByTestId("button-save-attributes").click();
    await expect(element(page, label).getByTestId("element-option-badge")).toBeVisible();
  }
  await expect(page.getByTestId("element-option-badge")).toHaveCount(2);
  await save(page);

  const flow = await (await request.get(`/api/views/${pattern.id}/flow`)).json();
  const feature = (label: string) => flow.nodes.find((node: FlowNode) => node.data.label === label).data.feature;
  expect(feature("Welding")).toMatchObject({ link: "alternative" });
  expect(feature("Gluing")).toMatchObject({ link: "alternative" });
  expect(feature("Robot")).toBeUndefined();
  const saved = (await (await request.get(`/api/projects/${project.id}/patterns`)).json()).find(
    (candidate: { id: number }) => candidate.id === pattern.id,
  );
  expect(saved.featureModel.features.map((option: { name: string }) => option.name).sort()).toEqual(["Gluing", "Welding"]);

  // On insert, the two alternatives are offered and only the robot is copied.
  await page.goto(`/project/${project.id}/view/${view.id}`);
  await page.getByRole("tab", { name: "Diagrams" }).click();
  await page.getByTestId(`button-insert-pattern-${pattern.id}`).click();
  await expect(page.getByTestId("checkbox-option-Welding")).toBeChecked();
  await page.getByTestId("checkbox-option-Gluing").click();
  await expect(page.getByTestId("checkbox-option-Welding")).not.toBeChecked();
  await page.getByTestId("button-insert-named-pattern").click();
  await expect(element(page, "Robot")).toBeVisible();
  await expect(page.locator(".react-flow__node")).toHaveCount(1);

  // Unticking Option makes it an ordinary element again.
  await page.goto(`/project/${project.id}/view/${pattern.id}`);
  await openElement(page, "Gluing");
  await page.getByTestId("checkbox-pattern-option").click();
  await page.getByTestId("button-save-attributes").click();
  await expect(page.getByTestId("element-option-badge")).toHaveCount(1);
  await save(page);
  const after = await (await request.get(`/api/views/${pattern.id}/flow`)).json();
  expect(after.nodes.find((node: FlowNode) => node.data.label === "Gluing").data.feature).toBeUndefined();
});

test("Detach makes a copy ordinary elements that are no longer offered its pattern's changes", async ({ page, request }) => {
  const { project, view, pattern } = await setup(request, [
    { nodeId: "robot", label: "Robot", x: 0 },
    { nodeId: "weld", label: "Weld", x: 300 },
  ]);
  const copy = await (
    await request.post(`/api/views/${view.id}/patterns/${pattern.id}/instantiate`, { data: { position: { x: 300, y: 200 } } })
  ).json();
  await request.post(`/api/views/${view.id}/sync`, { data: { nodes: copy.nodes, edges: copy.edges } });
  // The pattern changes afterwards.
  const patternFlow = await (await request.get(`/api/views/${pattern.id}/flow`)).json();
  patternFlow.nodes.find((node: FlowNode) => node.data.label === "Weld").data.label = "Spot weld";
  await request.post(`/api/views/${pattern.id}/sync`, {
    data: {
      nodes: patternFlow.nodes.map((node: Record<string, unknown>) => ({ id: node.id, type: node.type, position: node.position, data: node.data })),
      edges: patternFlow.edges,
    },
  });

  await page.goto(`/project/${project.id}/view/${view.id}`);
  await expect(element(page, "Weld")).toBeVisible();
  await page.getByTestId("button-toolbar-update-from-pattern").click();
  const dialog = page.getByTestId("pattern-update-dialog");
  await expect(dialog.getByTestId("pattern-change-label")).toHaveText(["Spot weld"]);
  await dialog.getByTestId("button-detach-pattern-copy").click();
  // Nothing left to review: the dialog has no copy and nothing changed on the canvas.
  await expect(dialog.locator('[data-testid^="pattern-update-insertion-"]')).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(element(page, "Weld")).toBeVisible();
  await expect(element(page, "Spot weld")).toHaveCount(0);
  await save(page);

  // The saved elements and relationship no longer say which pattern they came from.
  const saved = await (await request.get(`/api/views/${view.id}/flow`)).json();
  expect(saved.nodes).toHaveLength(2);
  for (const item of [...saved.nodes, ...saved.edges]) expect(item.data.pattern).toBeUndefined();
  // And the pattern's changes are not offered any more.
  await page.reload();
  await expect(element(page, "Weld")).toBeVisible();
  // (The diagram has no copies left, so the toolbar offers no update.)
  await expect(page.getByTestId("button-toolbar-validate")).toBeVisible();
  await expect(page.getByTestId("button-toolbar-update-from-pattern")).toHaveCount(0);
});

test("the sidebar finds a pattern by name or element, and its settings rename it", async ({ page, request }) => {
  const { project, view, pattern } = await setup(request, [{ nodeId: "robot", label: "Robot", x: 0 }]);
  // The search box shows from six patterns on.
  for (const [name, label] of [["Conveyor", "Belt"], ["Gripper", "Jaw"], ["Fence", "Panel"], ["Lamp", "Bulb"], ["Press", "Ram"]]) {
    const made = await request.post(`/api/projects/${project.id}/patterns`, {
      data: { name, nodes: [{ nodeId: "n", type: "part", position: { x: 0, y: 0 }, data: { label, type: "Object" } }], edges: [] },
    });
    expect(made.status()).toBe(201);
  }

  await page.goto(`/project/${project.id}/view/${view.id}`);
  await page.getByRole("tab", { name: "Diagrams" }).click();
  const items = page.locator('[data-testid^="pattern-item-"]');
  await expect(items).toHaveCount(6);
  const find = page.getByTestId("input-find-pattern");
  await find.fill("grip");
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText("Gripper");
  // An element's name finds its pattern too, in any case.
  await find.fill("ROBOT");
  await expect(items).toHaveCount(1);
  await expect(page.getByTestId(`pattern-item-${pattern.id}`)).toBeVisible();
  await find.fill("nothing like it");
  await expect(items).toHaveCount(0);
  await find.fill("");
  await expect(items).toHaveCount(6);

  // Its settings rename it.
  await page.getByTestId(`pattern-item-${pattern.id}`).hover();
  await page.getByTestId(`button-configure-pattern-${pattern.id}`).click();
  await expect(page.getByTestId("input-view-name")).toHaveValue("Station");
  await page.getByTestId("input-view-name").fill("Welding station");
  await page.getByTestId("button-save-view-changes").click();
  await expect(page.getByTestId("input-view-name")).toBeHidden();
  await expect(page.getByTestId(`pattern-item-${pattern.id}`)).toContainText("Welding station");
  const saved = (await (await request.get(`/api/projects/${project.id}/patterns`)).json()).find(
    (candidate: { id: number }) => candidate.id === pattern.id,
  );
  expect(saved.name).toBe("Welding station");
});
