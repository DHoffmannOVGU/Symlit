import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";
import { autoLayout } from "./support/auto-layout";

// Interfaces (#217): elements that fold into the part that has them. Relationships
// run from interface to interface and are drawn at the parts while those are folded.

const HAS = "has";
const type = (id: string, label: string, kind: "partdef" | "interfacedef", x: number, y: number) => ({
  id,
  type: kind,
  position: { x, y },
  data: { label, type: kind === "partdef" ? "Object" : "Interface", attributes: [] },
});
const relation = (id: string, source: string, target: string, label: string, edgeType: string, multiplicity?: string) => ({
  id,
  source,
  target,
  edgeType,
  data: { label, edgeType, ...(multiplicity ? { multiplicity } : {}) },
});

/** The metamodel, and the id of each of its types by its name. */
async function createMetamodel(request: APIRequestContext) {
  const created = await createProjectWithViews(request, {
    name: "Bus charging",
    projectType: "metamodel",
    views: [
      {
        name: "Types",
        nodes: [
          type("charger", "Charger", "partdef", 0, 0),
          type("bus", "Bus", "partdef", 900, 0),
          type("control", "Load management", "partdef", 900, 300),
          type("cable", "Charging cable", "interfacedef", 300, 0),
          type("socket", "Charging socket", "interfacedef", 600, 0),
          type("port", "Network port", "interfacedef", 0, 300),
          type("switch", "LAN switch", "interfacedef", 600, 300),
        ],
        edges: [
          relation("h1", "charger", "cable", HAS, "composition", "1"),
          relation("h2", "bus", "socket", HAS, "composition", "1"),
          relation("h3", "charger", "port", HAS, "composition", "1"),
          relation("h4", "control", "switch", HAS, "composition", "1"),
          relation("c", "cable", "socket", "charges", "association", "0..1 : 0..1"),
          relation("m", "switch", "port", "controls", "association", "1 : 0..24"),
        ],
      },
    ],
  });
  const { project, firstViewId } = await created.json();
  const flow = await (await request.get(`/api/views/${firstViewId}/flow`)).json();
  const typeIds = new Map<string, string>(flow.nodes.map((node: { id: string; data: { label: string } }) => [node.data.label, `mm:${project.id}:${node.id}`]));
  return { id: project.id as number, typeIds };
}

async function openModel(page: Page, request: APIRequestContext, build: (typeId: (name: string) => string) => Pick<Parameters<typeof createProjectWithViews>[1]["views"][number], "nodes" | "edges">) {
  const metamodel = await createMetamodel(request);
  const created = await createProjectWithViews(request, {
    name: "Charging bay",
    projectType: "instance",
    referencedMetamodels: [metamodel.id],
    views: [{ name: "Bay", ...build((name) => metamodel.typeIds.get(name)!) }],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  return { projectId: project.id as number, viewId: firstViewId as number };
}

/** A charger, a bus and a load management with their interfaces, nothing connected. */
const bay = (typeId: (name: string) => string) => {
  const element = (id: string, of: string, label: string, x: number, y: number) => ({
    id,
    type: "part",
    position: { x, y },
    data: { label, type: of, typeId: typeId(of), attributes: [] },
  });
  const has = (source: string, target: string) => ({ id: `${source}-${target}`, source, target, edgeType: "composition", data: { label: HAS, edgeType: "composition" } });
  return {
    nodes: [
      element("C2", "Charger", "Charger 2", 0, 0),
      element("C2cable", "Charging cable", "Charging cable", 0, 0),
      element("C2port", "Network port", "Network port", 0, 0),
      element("B2", "Bus", "Bus 1902", 700, 0),
      element("B2socket", "Charging socket", "Charging socket", 700, 0),
      element("LM", "Load management", "Load management", 700, 350),
      element("LMswitch", "LAN switch", "LAN switch", 700, 350),
    ],
    edges: [has("C2", "C2cable"), has("C2", "C2port"), has("B2", "B2socket"), has("LM", "LMswitch")],
  };
};

const card = (page: Page, label: string) => page.locator(".react-flow__node").filter({ has: page.getByText(label, { exact: true }) });
const cards = (page: Page) => page.locator(".react-flow__node");
const lines = (page: Page) => page.locator(".react-flow__edge");
const list = (page: Page) => page.getByTestId("interface-list");

async function drag(page: Page, from: string, to: string, whileOver?: () => Promise<void>) {
  await card(page, from).hover();
  const start = (await card(page, from).locator(".react-flow__handle-right").first().boundingBox())!;
  const end = (await card(page, to).boundingBox())!;
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x - 40, end.y + end.height / 2, { steps: 8 });
  await whileOver?.();
  await page.mouse.move(end.x + 20, end.y + end.height / 2, { steps: 5 });
  await page.mouse.up();
}

test("interfaces are folded into their part, unfold next to it and fold again", async ({ page, request }) => {
  await openModel(page, request, bay);
  await expect(cards(page)).toHaveCount(3);
  await expect(lines(page)).toHaveCount(0);
  // The network port must be connected; the cable need not be.
  await expect(card(page, "Charger 2").getByTestId("element-open-interfaces")).toHaveText("1 open");
  await expect(card(page, "Bus 1902").getByTestId("element-open-interfaces")).toHaveCount(0);

  await card(page, "Charger 2").click();
  await expect(list(page)).toContainText("Interfaces of Charger 2");
  await expect(list(page).getByTestId("interface-list-item")).toHaveCount(2);
  await page.getByTestId("button-unfold-interfaces").click();
  await expect(cards(page)).toHaveCount(5);
  await expect(lines(page)).toHaveCount(2);
  await expect(card(page, "Network port").getByTestId("element-open-interfaces")).toHaveText("open");

  // They do not cover each other.
  const boxes = await Promise.all(["Charger 2", "Charging cable", "Network port", "Bus 1902"].map((label) => card(page, label).boundingBox()));
  for (const [index, a] of boxes.entries())
    for (const b of boxes.slice(index + 1))
      expect(a!.x + a!.width <= b!.x || b!.x + b!.width <= a!.x || a!.y + a!.height <= b!.y || b!.y + b!.height <= a!.y).toBe(true);

  // It stays so, and is one undo step.
  await expect(page.getByText("All changes saved")).toBeVisible();
  await page.reload();
  await expect(cards(page)).toHaveCount(5);
  await page.getByTestId("button-fold-interfaces").click();
  await expect(cards(page)).toHaveCount(3);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(cards(page)).toHaveCount(5);
});

test("a line between two parts connects the interfaces that fit", async ({ page, request }) => {
  const { projectId, viewId } = await openModel(page, request, bay);
  await drag(page, "Charger 2", "Bus 1902", async () => {
    await expect(card(page, "Bus 1902").getByTestId("element-connection-fit")).toHaveText("Charging socket fits");
    await expect(card(page, "Load management").getByTestId("element-connection-fit")).toHaveText("LAN switch fits");
  });
  await expect(lines(page)).toHaveCount(1);
  await expect(page.locator(".react-flow__edgelabel-renderer")).toContainText("charges");
  await page.keyboard.press("Escape");
  await card(page, "Charger 2").click();
  await expect(list(page).getByTestId("interface-list-item").filter({ hasText: "Charging cable" })).toContainText("charges Bus 1902");

  // The cable is taken now.
  await page.locator(".react-flow__pane").click({ position: { x: 20, y: 400 } });
  await drag(page, "Charger 2", "Bus 1902");
  await expect(page.getByText("No interface is free", { exact: true })).toBeVisible();
  await expect(lines(page)).toHaveCount(1);

  await expect(page.getByText("All changes saved")).toBeVisible();
  const flow = await (await request.get(`/api/views/${viewId}/flow`)).json();
  const stored = flow.edges.find((edge: { data?: { label?: string } }) => edge.data?.label === "charges");
  const names = new Map(flow.nodes.map((node: { id: string; data: { label: string } }) => [node.id, node.data.label]));
  expect([names.get(stored.source), names.get(stored.target)]).toEqual(["Charging cable", "Charging socket"]);
  expect(projectId).toBeGreaterThan(0);
});

test("an open interface is named with its part, and connected from the list", async ({ page, request }) => {
  await openModel(page, request, bay);
  await page.getByRole("button", { name: "Validate" }).click();
  await expect(page.getByText('Interface "Network port" of Charger 2 is open')).toBeVisible();
  await page.getByText('Interface "Network port" of Charger 2 is open').click();

  const port = list(page).getByTestId("interface-list-item").filter({ hasText: "Network port" });
  await expect(port).toContainText("Fits Load management, LAN switch (24 of 24 free)");
  await port.getByTestId("button-connect-interface").click();
  await expect(lines(page)).toHaveCount(1);
  await expect(port).toContainText("controls ← Load management");
  await expect(page.getByTestId("element-open-interfaces")).toHaveCount(0);
});

test("a new part has its interfaces, goes with them, and the table leaves folded ones out", async ({ page, request }) => {
  const { viewId } = await openModel(page, request, () => ({ nodes: [], edges: [] }));
  await page.getByRole("button", { name: /^Charger/ }).first().click();
  await expect(cards(page)).toHaveCount(1);
  await expect(page.getByTestId("element-open-interfaces")).toHaveText("1 open");
  await cards(page).click();
  await expect(list(page).getByTestId("interface-list-item")).toHaveCount(2);

  await page.keyboard.press("ControlOrMeta+d");
  await expect(cards(page)).toHaveCount(2);
  await expect(page.getByTestId("element-open-interfaces")).toHaveCount(2);

  await page.getByRole("button", { name: "Table", exact: true }).click();
  await expect(page.getByText("2 of 2 elements")).toBeVisible();
  await expect(page.getByText("4 interfaces are folded into their elements.")).toBeVisible();
  await page.getByTestId("button-table-interfaces").click();
  await expect(page.getByText("6 of 6 elements")).toBeVisible();
  await page.getByRole("button", { name: "Diagram", exact: true }).click();

  // The copy is drawn over most of it.
  await cards(page).first().click({ position: { x: 12, y: 12 } });
  await page.keyboard.press("Delete");
  await expect(page.getByTestId("delete-confirm")).toContainText("The 2 interfaces folded into it are deleted too.");
  await page.getByTestId("delete-confirm").getByRole("button", { name: "Delete" }).click();
  await expect(cards(page)).toHaveCount(1);
  await expect(page.getByText("All changes saved")).toBeVisible();
  await expect.poll(async () => (await (await request.get(`/api/views/${viewId}/flow`)).json()).nodes.length).toBe(3);
});

test("Auto layout arranges what is drawn and keeps interfaces folded", async ({ page, request }) => {
  await openModel(page, request, bay);
  await card(page, "Charger 2").click();
  await page.getByTestId("button-unfold-interfaces").click();
  await expect(cards(page)).toHaveCount(5);
  await autoLayout(page);
  await expect(cards(page)).toHaveCount(5);
  await expect(card(page, "LAN switch")).toHaveCount(0);
});

test("a part's formula adds up what its interfaces are connected to, as the line is drawn", async ({ page, request }) => {
  const { projectId } = await openModel(page, request, (typeId) => {
    const { nodes, edges } = bay(typeId);
    const attributes: Record<string, unknown[]> = {
      C2: [{ id: "load", name: "load", type: "related", unit: "kWh", formula: 'sum([battery] of "charges")', value: "" }],
      B2: [{ id: "battery", name: "battery", type: "number", unit: "kWh", value: "350" }],
    };
    return { nodes: nodes.map((node) => ({ ...node, data: { ...node.data, attributes: attributes[node.id] ?? [] } })), edges };
  });
  await drag(page, "Charger 2", "Bus 1902");
  await expect(lines(page)).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Table", exact: true }).click();
  await expect(page.getByRole("row", { name: /Charger 2/ })).toContainText("350");
  await expect(page.getByText("All changes saved")).toBeVisible();

  // The server calculates the same for what leaves the editor.
  const graph = await (await request.get(`/api/projects/${projectId}/graph`)).json();
  const charger = graph.elements.find((element: { name: string }) => element.name === "Charger 2");
  expect(charger.attributes.find((attribute: { name: string }) => attribute.name === "load").value).toBe("350");
});
