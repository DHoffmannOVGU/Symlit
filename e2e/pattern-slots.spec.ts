import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

// Slots (docs/decisions/patterns.md, S1 to S6): a pattern element marked as a
// slot can be taken by an element already in the diagram. Dropping a pattern
// onto an element binds it to the slot it fits (its type, or one it
// specializes); "Complete with pattern" does the same for a selected element.

let counter = 0;

/** A metamodel (Product, Cast part is a Product, Process, Tool), a model using it, and a "Screw joint" pattern. */
async function setup(request: APIRequestContext) {
  const suffix = `${Date.now()}-${++counter}`;
  const metamodel = await (
    await request.post("/api/projects", { data: { name: `Joining ${suffix}`, projectType: "metamodel" } })
  ).json();
  const types = await (await request.post(`/api/projects/${metamodel.id}/views`, { data: { name: "Types" } })).json();
  const raw = { product: `product-${suffix}`, cast: `cast-${suffix}`, process: `process-${suffix}`, tool: `tool-${suffix}` };
  await request.post(`/api/views/${types.id}/sync`, {
    data: {
      nodes: [
        { id: raw.product, type: "partdef", position: { x: 0, y: 0 }, data: { label: "Product" } },
        { id: raw.cast, type: "partdef", position: { x: 0, y: 200 }, data: { label: "Cast part" } },
        { id: raw.process, type: "actiondef", position: { x: 300, y: 0 }, data: { label: "Process" } },
        { id: raw.tool, type: "partdef", position: { x: 600, y: 0 }, data: { label: "Tool" } },
      ],
      edges: [
        { id: `gen-${suffix}`, source: raw.cast, target: raw.product, edgeType: "generalization", data: { edgeType: "generalization" } },
      ],
    },
  });
  const typeId = (id: string) => `mm:${metamodel.id}:${id}`;

  const project = await (await request.post("/api/projects", { data: { name: `Line ${suffix}`, projectType: "instance" } })).json();
  await request.patch(`/api/projects/${project.id}`, { data: { referencedMetamodels: [metamodel.id] } });
  const view = await (await request.post(`/api/projects/${project.id}/views`, { data: { name: "Station" } })).json();
  await request.post(`/api/views/${view.id}/sync`, {
    data: {
      nodes: [
        {
          id: `housing-${suffix}`,
          type: "part",
          position: { x: 0, y: 0 },
          data: {
            label: "Housing",
            type: "Cast part",
            typeId: typeId(raw.cast),
            attributes: [{ id: "material", name: "Material", type: "string", value: "" }],
          },
        },
        { id: `wrench-${suffix}`, type: "part", position: { x: 0, y: 300 }, data: { label: "Wrench", type: "Tool", typeId: typeId(raw.tool) } },
      ],
      edges: [],
    },
  });
  const created = await request.post(`/api/projects/${project.id}/patterns`, {
    data: {
      name: "Screw joint",
      nodes: [
        {
          nodeId: "in",
          type: "part",
          position: { x: -250, y: 0 },
          data: {
            label: "Part",
            type: "Product",
            typeId: typeId(raw.product),
            slot: { label: "Input product" },
            attributes: [{ id: "m", name: "Material", type: "string", value: "Steel" }],
          },
        },
        { nodeId: "step", type: "part", position: { x: 0, y: 0 }, data: { label: "Screwing {name}", type: "Process", typeId: typeId(raw.process) } },
        { nodeId: "tool", type: "part", position: { x: 250, y: 0 }, data: { label: "Screwdriver", type: "Tool", typeId: typeId(raw.tool), slot: {} } },
      ],
      edges: [
        { source: "in", target: "step", edgeType: "association", data: { label: "input" } },
        { source: "tool", target: "step", edgeType: "association", data: { label: "executes" } },
      ],
    },
  });
  expect(created.status()).toBe(201);
  const patterns = await (await request.get(`/api/projects/${project.id}/patterns`)).json();
  const pattern = patterns.find((candidate: { name: string }) => candidate.name === "Screw joint");
  return { metamodel, project, view, pattern };
}

const element = (page: Page, label: string) => page.locator(".react-flow__node", { hasText: label });

test("drop a pattern onto an element: it takes the slot it fits, the other slot is chosen, empty values are filled", async ({ page, request }) => {
  const { project, view, pattern } = await setup(request);
  await page.goto(`/project/${project.id}/view/${view.id}`);
  await page.getByRole("tab", { name: "Diagrams" }).click();
  await expect(element(page, "Housing")).toBeVisible();

  // Housing is a Cast part, which specializes Product: it fits "Input product".
  await page.getByTestId(`pattern-item-${pattern.id}`).dragTo(element(page, "Housing"));
  const dialog = page.getByTestId("pattern-insert-dialog");
  await expect(dialog).toBeVisible();
  await page.getByTestId("input-pattern-copy-name").fill("Housing");
  await expect(page.getByTestId("select-slot-Input product")).toHaveValue(/housing-/);
  // The other slot offers the Tool already in the diagram.
  await page.getByTestId("select-slot-Screwdriver").selectOption({ label: "Wrench" });
  await page.getByTestId("button-insert-named-pattern").click();
  await expect(dialog).toBeHidden();

  // Only Screwing is new; its relationships end at Housing and Wrench.
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
  await expect(element(page, "Screwing Housing")).toBeVisible();
  await expect(page.locator(".react-flow__edge")).toHaveCount(2);

  await page.getByTestId("button-save-diagram-header").click();
  await expect(page.getByTestId("diagram-save-status")).toContainText("All changes saved");
  const saved = await (await request.get(`/api/views/${view.id}/flow`)).json();
  const housing = saved.nodes.find((node: { data: { label: string } }) => node.data.label === "Housing");
  const wrench = saved.nodes.find((node: { data: { label: string } }) => node.data.label === "Wrench");
  expect(saved.edges.map((edge: { source: string }) => edge.source).sort()).toEqual([housing.id, wrench.id].sort());
  // Housing's empty Material was filled from the slot.
  expect(housing.data.attributes[0].value).toBe("Steel");

  // One undo step takes the whole insert back.
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
  await expect(page.locator(".react-flow__edge")).toHaveCount(0);
});

test("complete a selected element with a pattern that has a slot it fits", async ({ page, request }) => {
  const { project, view } = await setup(request);
  await page.goto(`/project/${project.id}/view/${view.id}`);
  await element(page, "Wrench").click();
  await page.getByTestId("button-toolbar-complete-with-pattern").click();
  await page.getByTestId("select-pattern-to-complete").selectOption({ label: "Screw joint" });
  await expect(page.getByTestId("select-slot-Screwdriver")).toHaveValue(/wrench-/);
  await page.getByTestId("input-pattern-copy-name").fill("Cover");
  await page.getByTestId("button-insert-named-pattern").click();
  // Wrench stays; Screwing and a new input product are added.
  await expect(page.locator(".react-flow__node")).toHaveCount(4);
  await expect(element(page, "Screwing Cover")).toBeVisible();
  await expect(element(page, "Wrench")).toHaveCount(1);
});

test("mark an element of a pattern as a slot", async ({ page, request }) => {
  const { project, pattern } = await setup(request);
  await page.goto(`/project/${project.id}/view/${pattern.id}`);
  await expect(page.getByTestId("element-slot-badge")).toHaveCount(2);
  await expect(element(page, "Screwing {name}")).toBeVisible();
  await expect(async () => {
    await element(page, "Screwing {name}").first().dblclick();
    await expect(page.getByTestId("node-attribute-panel")).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10_000 });
  await page.getByTestId("checkbox-pattern-slot").click();
  await page.getByTestId("input-pattern-slot-label").fill("Joining step");
  await page.getByTestId("button-save-attributes").click();
  await expect(page.getByTestId("element-slot-badge")).toHaveCount(3);
  await expect(page.getByText("Slot: Joining step")).toBeVisible();
  await page.getByTestId("button-save-diagram-header").click();
  await expect(page.getByTestId("diagram-save-status")).toContainText("All changes saved");
  const patterns = await (await request.get(`/api/projects/${project.id}/patterns`)).json();
  const saved = patterns.find((candidate: { id: number }) => candidate.id === pattern.id);
  expect(saved.slots.map((slot: { label: string }) => slot.label).sort()).toEqual(["Input product", "Joining step", "Screwdriver"]);
});
