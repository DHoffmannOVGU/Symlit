import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

// Options in patterns (docs/decisions/patterns.md, V1 to V6): a pattern's
// feature model is drawn in the pattern; elements carry conditions over its
// options; inserting asks which options to take and copies only those.

let counter = 0;

async function setup(request: APIRequestContext) {
  const suffix = `${Date.now()}-${++counter}`;
  const project = await (await request.post("/api/projects", { data: { name: `Joints ${suffix}`, projectType: "instance" } })).json();
  const view = await (await request.post(`/api/projects/${project.id}/views`, { data: { name: "Cell" } })).json();
  const option = (nodeId: string, label: string, link: string, x: number) => ({
    nodeId,
    type: "part",
    position: { x, y: -300 },
    data: { label, type: "Object", feature: { link } },
  });
  const content = (nodeId: string, label: string, x: number, presence?: string) => ({
    nodeId,
    type: "part",
    position: { x, y: 0 },
    data: { label, type: "Object", ...(presence ? { presence } : {}) },
  });
  const created = await request.post(`/api/projects/${project.id}/patterns`, {
    data: {
      name: "Joint",
      nodes: [
        option("o-screw", "Screwing", "alternative", 0),
        option("o-weld", "Welding", "alternative", 250),
        option("o-check", "Quality check", "optional", 500),
        option("o-manual", "Manual", "optional", 0),
        content("housing", "Housing", 0),
        content("screwing", "Screwing step", 250, "Screwing"),
        content("welding", "Welding step", 500, "Welding"),
        content("station", "Check station", 750, '"Quality check"'),
      ],
      edges: [
        { source: "o-screw", target: "o-manual", edgeType: "association", data: {} },
        { source: "o-manual", target: "o-check", edgeType: "association", data: { label: "excludes" } },
        { source: "housing", target: "welding", edgeType: "association", data: { label: "input" } },
      ],
    },
  });
  expect(created.status()).toBe(201);
  const pattern = (await (await request.get(`/api/projects/${project.id}/patterns`)).json()).find(
    (candidate: { name: string }) => candidate.name === "Joint",
  );
  return { project, view, pattern };
}

const element = (page: Page, label: string | RegExp) => page.locator(".react-flow__node", { hasText: label });

test("choose a pattern's options on insert; only the chosen branch is copied", async ({ page, request }) => {
  const { project, view, pattern } = await setup(request);
  await page.goto(`/project/${project.id}/view/${view.id}`);
  await page.getByRole("tab", { name: "Diagrams" }).click();
  await page.getByTestId(`button-insert-pattern-${pattern.id}`).click();

  const dialog = page.getByTestId("pattern-insert-dialog");
  await expect(dialog.getByTestId("pattern-options")).toBeVisible();
  // Starts with the first alternative.
  await expect(page.getByTestId("checkbox-option-Screwing")).toBeChecked();

  // Manual screwing excludes the quality check: refused before inserting.
  await page.getByTestId("checkbox-option-Manual").click();
  await page.getByTestId("checkbox-option-Quality check").click();
  await expect(page.getByTestId("pattern-option-problems")).toContainText('"Manual" excludes "Quality check"');
  await expect(page.getByTestId("button-insert-named-pattern")).toBeDisabled();

  // Welding replaces Screwing (and its Manual).
  await page.getByTestId("checkbox-option-Welding").click();
  await expect(page.getByTestId("checkbox-option-Screwing")).not.toBeChecked();
  await expect(page.getByTestId("checkbox-option-Manual")).not.toBeChecked();
  await expect(page.getByTestId("pattern-option-problems")).toHaveCount(0);
  await page.getByTestId("button-insert-named-pattern").click();
  await expect(dialog).toBeHidden();

  await expect(element(page, "Housing")).toBeVisible();
  await expect(element(page, "Welding step")).toBeVisible();
  await expect(element(page, "Check station")).toBeVisible();
  await expect(element(page, "Screwing step")).toHaveCount(0);
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
});

test("ticking an option below an alternative that is not chosen switches to that alternative", async ({ page, request }) => {
  const { project, view, pattern } = await setup(request);
  await page.goto(`/project/${project.id}/view/${view.id}`);
  await page.getByRole("tab", { name: "Diagrams" }).click();
  await page.getByTestId(`button-insert-pattern-${pattern.id}`).click();
  await page.getByTestId("checkbox-option-Welding").click();
  await expect(page.getByTestId("checkbox-option-Screwing")).not.toBeChecked();

  // Manual refines Screwing, so Screwing takes Welding's place.
  await page.getByTestId("checkbox-option-Manual").click();
  await expect(page.getByTestId("checkbox-option-Screwing")).toBeChecked();
  await expect(page.getByTestId("checkbox-option-Welding")).not.toBeChecked();
  await expect(page.getByTestId("pattern-option-problems")).toHaveCount(0);
  await expect(page.getByTestId("button-insert-named-pattern")).toBeEnabled();
});

test("in a pattern, mark an element as an option and give another a condition", async ({ page, request }) => {
  const { project, pattern } = await setup(request);
  await page.goto(`/project/${project.id}/view/${pattern.id}`);
  await expect(page.getByTestId("element-option-badge")).toHaveCount(4);
  await expect(page.getByTestId("element-presence-badge")).toHaveCount(3);

  const open = async (label: string) =>
    expect(async () => {
      await element(page, label).first().dblclick();
      await expect(page.getByTestId("node-attribute-panel")).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 10_000 });

  await open("Housing");
  await page.getByTestId("input-pattern-presence").fill("Welding and");
  await expect(page.getByText("The condition ends too early")).toBeVisible();
  await page.getByTestId("input-pattern-presence").fill("not Manual");
  await page.getByTestId("button-save-attributes").click();
  await expect(page.getByText("if not Manual")).toBeVisible();

  await page.getByTestId("button-save-diagram-header").click();
  await expect(page.getByTestId("diagram-save-status")).toContainText("All changes saved");
  const saved = (await (await request.get(`/api/projects/${project.id}/patterns`)).json()).find(
    (candidate: { id: number }) => candidate.id === pattern.id,
  );
  expect(saved.featureModel.features).toHaveLength(4);
  const flow = await (await request.get(`/api/views/${pattern.id}/flow`)).json();
  expect(flow.nodes.find((node: { data: { label: string } }) => node.data.label === "Housing").data.presence).toBe("not Manual");
});

test("a pattern asks for its blanks on each insert and fills them into names, values and counts (#379)", async ({ page, request }) => {
  const project = await (await request.post("/api/projects", { data: { name: `Tower ${Date.now()}`, projectType: "instance" } })).json();
  const view = await (await request.post(`/api/projects/${project.id}/views`, { data: { name: "Storeys" } })).json();
  const created = await request.post(`/api/projects/${project.id}/patterns`, {
    data: {
      name: "Storey",
      nodes: [
        {
          nodeId: "s",
          type: "part",
          position: { x: 0, y: 0 },
          data: { label: "Storey", type: "Object", attributes: [{ id: "h", name: "height", type: "number", value: "3", unit: "m" }] },
        },
        { nodeId: "a", type: "part", position: { x: 350, y: 0 }, data: { label: "Apartment {n}", type: "Object" } },
      ],
      edges: [{ source: "s", target: "a", edgeType: "association", data: {} }],
    },
  });
  expect(created.status()).toBe(201);
  const [pattern] = await (await request.get(`/api/projects/${project.id}/patterns`)).json();

  // Written in the pattern, as a person does.
  await page.goto(`/project/${project.id}/view/${pattern.id}`);
  const open = (label: string) =>
    expect(async () => {
      await element(page, label).first().dblclick();
      await expect(page.getByTestId("node-attribute-panel")).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 10_000 });
  await open("Storey");
  await page.getByTestId("input-node-label").fill("Storey {level}");
  await page.getByTestId("input-pattern-values-by-option").fill("[height] = {height}");
  await page.getByTestId("button-save-attributes").click();
  await expect(page.getByTestId("node-attribute-panel")).toBeHidden();
  await open("Apartment {n}");
  await page.getByTestId("input-pattern-repeat").fill("{apartments}");
  await page.getByTestId("button-save-attributes").click();
  await expect(page.getByTestId("element-repeat-badge")).toHaveText("× {apartments}");
  await page.getByTestId("button-save-diagram-header").click();
  await expect(page.getByTestId("diagram-save-status")).toContainText("All changes saved");

  await page.goto(`/project/${project.id}/view/${view.id}`);
  await page.getByRole("tab", { name: "Diagrams" }).click();
  await page.getByTestId(`button-insert-pattern-${pattern.id}`).click();
  const dialog = page.getByTestId("pattern-insert-dialog");
  await expect(dialog.getByLabel("level")).toBeFocused();
  await dialog.getByLabel("level").fill("18");
  // Both notations, as in every number field (#483).
  await dialog.getByLabel("height (m)").fill("3,5");
  await dialog.getByLabel("apartments (how many)").fill("a few");
  await expect(dialog.getByRole("alert")).toHaveText("A whole number from 0 to 500");
  await expect(dialog.getByRole("button", { name: "Insert" })).toBeDisabled();
  await dialog.getByLabel("apartments (how many)").fill("3");
  await dialog.getByRole("button", { name: "Insert" }).click();
  await expect(dialog).toBeHidden();

  await expect(element(page, "Storey 18")).toBeVisible();
  await expect(element(page, /Apartment \d/)).toHaveCount(3);
  await page.getByTestId("button-save-diagram-header").click();
  await expect(page.getByTestId("diagram-save-status")).toContainText("All changes saved");
  const flow = await (await request.get(`/api/views/${view.id}/flow`)).json();
  const storey = flow.nodes.find((node: { data: { label: string } }) => node.data.label === "Storey 18");
  expect(storey.data.attributes[0].value).toBe("3.5");
});
