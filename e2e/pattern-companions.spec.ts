import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

// Companions (docs/decisions/patterns.md, K1 to K7): a metamodel type names
// patterns its elements bring along, such as a PLC's security requirements.
// They are added on demand into a concern diagram; shared elements exist once
// per model.

let counter = 0;

async function setup(request: APIRequestContext, withCompanion: boolean) {
  const suffix = `${Date.now()}-${++counter}`;
  const metamodel = await (
    await request.post("/api/projects", { data: { name: `ICS ${suffix}`, projectType: "metamodel" } })
  ).json();
  const types = await (await request.post(`/api/projects/${metamodel.id}/views`, { data: { name: "Types" } })).json();
  const raw = { plc: `plc-${suffix}`, need: `need-${suffix}` };
  const typeId = (id: string) => `mm:${metamodel.id}:${id}`;
  const typeNodes = (companions: unknown[]) => [
    { id: raw.plc, type: "partdef", position: { x: 0, y: 0 }, data: { label: "PLC", ...(companions.length ? { companions } : {}) } },
    { id: raw.need, type: "requirementdef", position: { x: 300, y: 0 }, data: { label: "Requirement" } },
  ];
  await request.post(`/api/views/${types.id}/sync`, { data: { nodes: typeNodes([]), edges: [] } });
  const created = await request.post(`/api/projects/${metamodel.id}/patterns`, {
    data: {
      name: "ICS requirements",
      nodes: [
        { nodeId: "plc", type: "part", position: { x: 0, y: 0 }, data: { label: "Controller", type: "PLC", typeId: typeId(raw.plc), slot: { label: "PLC" } } },
        { nodeId: "sr", type: "part", position: { x: 300, y: 0 }, data: { label: "SR 1.1 Identification", type: "Requirement", typeId: typeId(raw.need), shared: true } },
      ],
      edges: [{ source: "sr", target: "plc", edgeType: "association", data: { label: "applies to" } }],
    },
  });
  expect(created.status()).toBe(201);
  const pattern = (await (await request.get(`/api/projects/${metamodel.id}/patterns`)).json()).find(
    (candidate: { name: string }) => candidate.name === "ICS requirements",
  );
  if (withCompanion) {
    await request.post(`/api/views/${types.id}/sync`, {
      data: { nodes: typeNodes([{ patternId: pattern.id, diagram: "Security" }]), edges: [] },
    });
  }
  const project = await (await request.post("/api/projects", { data: { name: `Plant ${suffix}`, projectType: "instance" } })).json();
  await request.patch(`/api/projects/${project.id}`, { data: { referencedMetamodels: [metamodel.id] } });
  const view = await (await request.post(`/api/projects/${project.id}/views`, { data: { name: "Line" } })).json();
  await request.post(`/api/views/${view.id}/sync`, {
    data: {
      nodes: [{ id: `plc1-${suffix}`, type: "part", position: { x: 0, y: 0 }, data: { label: "PLC 1", type: "PLC", typeId: typeId(raw.plc) } }],
      edges: [],
    },
  });
  return { metamodel, types, project, view, pattern, raw };
}

const element = (page: Page, label: string) => page.locator(".react-flow__node", { hasText: label });

async function openPanel(page: Page, label: string) {
  await expect(async () => {
    await element(page, label).first().dblclick();
    await expect(page.getByTestId("node-attribute-panel")).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10_000 });
}

test("a PLC brings its security requirements into the Security diagram", async ({ page, request }) => {
  const { project, view, pattern } = await setup(request, true);
  await page.goto(`/project/${project.id}/view/${view.id}`);
  await expect(element(page, "PLC 1")).toBeVisible();
  await openPanel(page, "PLC 1");
  const add = page.getByTestId(`button-add-companion-${pattern.id}`);
  await expect(add).toContainText("into the Security diagram");
  await add.click();
  await expect(page.getByText("In the Security diagram: 1 new element.", { exact: true })).toBeVisible();
  await page.getByTestId("button-open-companion-diagram").click();
  await expect(page).not.toHaveURL(new RegExp(`/view/${view.id}$`));
  await expect(element(page, "SR 1.1 Identification")).toBeVisible();
  await expect(element(page, "PLC 1")).toBeVisible();
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
});

test("a metamodel type names the pattern its elements bring along", async ({ page, request }) => {
  const { metamodel, types, pattern, raw } = await setup(request, false);
  await page.goto(`/project/${metamodel.id}/view/${types.id}`);
  await expect(element(page, "PLC")).toHaveCount(1);
  await openPanel(page, "PLC");
  await page.getByTestId("select-type-companion").selectOption({ label: "ICS requirements" });
  await page.getByTestId("input-type-companion-diagram").fill("Security");
  await page.getByTestId("button-add-type-companion").click();
  await expect(page.getByTestId("type-companion")).toContainText("ICS requirements → Security");
  await page.getByTestId("button-save-attributes").click();
  await page.getByTestId("button-save-diagram-header").click();
  await expect(page.getByTestId("diagram-save-status")).toContainText("All changes saved");
  const flow = await (await request.get(`/api/views/${types.id}/flow`)).json();
  const plc = flow.nodes.find((node: { id: string }) => node.id === raw.plc);
  expect(plc.data.companions).toEqual([{ patternId: pattern.id, diagram: "Security" }]);
});
