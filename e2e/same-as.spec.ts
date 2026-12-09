import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { card, connect, openRelationship, saveDiagram, saveRelationship } from "./support/tutorial";

// Full-stack: two metamodels that grew up apart each define the same concept.
// One of them says so with a Same as relationship and pairs their attributes;
// the other concept's panel then lists it, from its own metamodel.

const openElement = async (page: Page, label: string) => {
  await expect(async () => {
    await card(page, label).first().dblclick({ position: { x: 16, y: 16 } });
    await expect(page.getByTestId("node-attribute-panel")).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10_000 });
};

test("a Same as relationship pairs attributes, and both concepts know of each other", async ({ page, request }) => {
  const id = randomUUID().slice(0, 8);
  const attribute = (key: string, name: string) => ({ id: `${key}-${id}`, name, type: "number", value: "", unit: "" });

  const lineageB = await (await request.post("/api/projects", { data: { name: `Skill metamodel ${id}`, projectType: "metamodel" } })).json();
  const viewB = await (await request.post(`/api/projects/${lineageB.id}/views`, { data: { name: "Skills" } })).json();
  const resource = {
    id: `resource-${id}`,
    type: "partdef",
    position: { x: 0, y: 0 },
    data: { label: "Resource", attributes: [attribute("r-power", "Power"), attribute("r-weight", "weight")] },
  };
  expect((await request.post(`/api/views/${viewB.id}/sync`, { data: { nodes: [resource], edges: [] } })).ok()).toBe(true);

  const lineageA = await (await request.post("/api/projects", { data: { name: `PPR metamodel ${id}`, projectType: "metamodel" } })).json();
  await request.patch(`/api/projects/${lineageA.id}`, { data: { referencedMetamodels: [lineageB.id] } });
  const viewA = await (await request.post(`/api/projects/${lineageA.id}/views`, { data: { name: "Mapping" } })).json();
  const machine = {
    id: `machine-${id}`,
    type: "partdef",
    position: { x: 0, y: 0 },
    data: { label: "Machine", attributes: [attribute("m-power", "power"), attribute("m-mass", "mass")] },
  };
  expect((await request.post(`/api/views/${viewA.id}/sync`, { data: { nodes: [machine], edges: [] } })).ok()).toBe(true);
  // B's Resource is shown in A's diagram, next to Machine.
  expect((await request.post(`/api/views/${viewA.id}/nodes/${resource.id}/insert`, { data: { position: { x: 420, y: 0 } } })).ok()).toBe(true);

  await page.goto(`/project/${lineageA.id}/view/${viewA.id}`);
  await expect(card(page, "Resource")).toBeVisible();
  await connect(page, "Machine", "right", "Resource", "left");
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);

  // Make it a Same as and pair the attributes.
  await openRelationship(page);
  await page.getByTestId("toggle-edge-type").getByRole("radio", { name: "equivalence" }).click();
  const editor = page.getByTestId("correspondence-editor");
  await expect(editor).toContainText("Machine");
  await expect(editor).toContainText("Resource");
  await editor.getByTestId("correspondence-match-names").click();
  await expect(editor.getByTestId("correspondence-row")).toHaveCount(1);
  await editor.getByTestId("correspondence-add").click();
  const second = editor.getByTestId("correspondence-row").nth(1);
  await expect(second.getByTestId("correspondence-source")).toContainText("mass");
  await expect(second.getByTestId("correspondence-target")).toContainText("weight");
  await second.getByTestId("correspondence-match").click();
  await page.getByRole("option", { name: "similar" }).click();
  await second.getByTestId("correspondence-note").fill("kg vs. t");
  await saveRelationship(page);

  await expect(page.locator(".react-flow__edgelabel-renderer")).toContainText("same as");
  await expect(page.getByTestId("edge-correspondence-count")).toContainText("2 attributes");

  // Machine's own panel lists it already (unsaved).
  await openElement(page, "Machine");
  const section = page.getByTestId("same-as-section");
  await expect(section).toContainText("Resource");
  await expect(section).toContainText(`in Skill metamodel ${id}`);
  await expect(section).toContainText("power = Power (same)");
  await expect(section).toContainText("mass ≈ weight (similar: kg vs. t)");
  await page.keyboard.press("Escape");
  await saveDiagram(page);

  // In B, which knows nothing of A, Resource lists Machine with the pairs from its side.
  await page.goto(`/project/${lineageB.id}/view/${viewB.id}`);
  await openElement(page, "Resource");
  const fromB = page.getByTestId("same-as-section");
  await expect(fromB).toContainText("Machine");
  await expect(fromB).toContainText(`in PPR metamodel ${id}`);
  await expect(fromB).toContainText(`Drawn in PPR metamodel ${id} / Mapping`);
  await expect(fromB).toContainText("Power = power (same)");
  await expect(fromB).toContainText("weight ≈ mass (similar: kg vs. t)");
});

test("a Same as pairs relationships: outgoing first, then incoming, and says what does not line up", async ({ page, request }) => {
  const id = randomUUID().slice(0, 8);
  const type = (key: string, label: string, x: number, y = 0) => ({ id: `${key}-${id}`, type: "partdef", position: { x, y }, data: { label } });
  const relation = (key: string, source: string, target: string, label: string, edgeType = "association") => ({
    id: `${key}-${id}`,
    source: `${source}-${id}`,
    target: `${target}-${id}`,
    edgeType,
    data: { edgeType, label },
  });

  // Skills: Resource uses Equipment, Resource executes Skill, Resource is located in Hall.
  const skills = await (await request.post("/api/projects", { data: { name: `Skills ${id}`, projectType: "metamodel" } })).json();
  const skillsView = await (await request.post(`/api/projects/${skills.id}/views`, { data: { name: "Skills" } })).json();
  expect(
    (
      await request.post(`/api/views/${skillsView.id}/sync`, {
        data: {
          nodes: [type("resource", "Resource", 0), type("equipment", "Equipment", 300), type("skill", "Skill", 600), type("hall", "Hall", 900)],
          edges: [
            relation("b-uses", "resource", "equipment", "uses"),
            relation("b-exec", "resource", "skill", "executes"),
            relation("b-hall", "resource", "hall", "located in"),
          ],
        },
      })
    ).ok(),
  ).toBe(true);

  // PPR: Machine uses Tool, Process runs on Machine, Machine located in Site. Tool = Equipment and Process = Skill already.
  const ppr = await (await request.post("/api/projects", { data: { name: `PPR ${id}`, projectType: "metamodel" } })).json();
  await request.patch(`/api/projects/${ppr.id}`, { data: { referencedMetamodels: [skills.id] } });
  const pprView = await (await request.post(`/api/projects/${ppr.id}/views`, { data: { name: "Mapping" } })).json();
  const own = [type("machine", "Machine", 0, 0), type("tool", "Tool", 0, 250), type("process", "Process", 0, 500), type("site", "Site", 0, 750)];
  expect((await request.post(`/api/views/${pprView.id}/sync`, { data: { nodes: own, edges: [] } })).ok()).toBe(true);
  for (const [key, y] of [["resource", 0], ["equipment", 250], ["skill", 500]] as const) {
    expect((await request.post(`/api/views/${pprView.id}/nodes/${key}-${id}/insert`, { data: { position: { x: 520, y } } })).ok()).toBe(true);
  }
  const placed = await (await request.get(`/api/views/${pprView.id}/flow`)).json();
  expect(
    (
      await request.post(`/api/views/${pprView.id}/sync`, {
        data: {
          baseRevision: placed.revision,
          nodes: placed.nodes.map((node: { id: string; type: string; position: unknown; data: unknown }) => ({ id: node.id, type: node.type, position: node.position, data: node.data })),
          edges: [
            { ...relation("a-uses", "machine", "tool", "uses"), sourceHandle: "bottom", targetHandle: "top" },
            { ...relation("a-runs", "process", "machine", "runs on"), sourceHandle: "left", targetHandle: "left" },
            { ...relation("a-site", "machine", "site", "located in"), sourceHandle: "left", targetHandle: "left" },
            relation("same-tool", "tool", "equipment", "", "equivalence"),
            relation("same-process", "process", "skill", "", "equivalence"),
          ],
        },
      })
    ).ok(),
  ).toBe(true);

  await page.goto(`/project/${ppr.id}/view/${pprView.id}`);
  await expect(card(page, "Resource")).toBeVisible();
  await connect(page, "Machine", "right", "Resource", "left");
  await expect(page.locator(".react-flow__edge")).toHaveCount(6);
  await openRelationship(page);
  await page.getByTestId("toggle-edge-type").getByRole("radio", { name: "equivalence" }).click();

  // Resource's relationships are defined in the other metamodel and are still offered here.
  const editor = page.getByTestId("relation-correspondence-editor");
  await editor.getByTestId("relation-correspondence-suggest").click();
  const rows = editor.getByTestId("relation-correspondence-row");
  await expect(rows).toHaveCount(3);
  // 1. Outgoing with outgoing, other ends the same concept: fully the same.
  await expect(rows.nth(0).getByTestId("relation-correspondence-source")).toContainText("uses → Tool");
  await expect(rows.nth(0).getByTestId("relation-correspondence-target")).toContainText("uses → Equipment");
  await expect(rows.nth(0).getByTestId("relation-correspondence-match")).toContainText("same");
  await expect(rows.nth(0).getByTestId("relation-correspondence-issues")).toHaveCount(0);
  // 2. An inverse: "runs on" arrives at Machine, "executes" leaves Resource.
  await expect(rows.nth(1).getByTestId("relation-correspondence-source")).toContainText("runs on ← Process");
  await expect(rows.nth(1).getByTestId("relation-correspondence-target")).toContainText("executes → Skill");
  await expect(rows.nth(1).getByTestId("relation-correspondence-match")).toContainText("similar");
  await expect(rows.nth(1).getByTestId("relation-correspondence-issues")).toContainText("opposite direction");
  // 3. The same name, but Site and Hall are not said to be the same.
  await expect(rows.nth(2).getByTestId("relation-correspondence-source")).toContainText("located in → Site");
  await expect(rows.nth(2).getByTestId("relation-correspondence-issues")).toContainText("Draw a Same as between Site and Hall");
  await saveRelationship(page);
  await expect(page.getByTestId("edge-relation-correspondence-count")).toContainText("3 relationships");
  await saveDiagram(page);

  // Resource, in its own metamodel, lists the pairs from its side.
  await page.goto(`/project/${skills.id}/view/${skillsView.id}`);
  await openElement(page, "Resource");
  const pairs = page.getByTestId("same-as-relation-correspondences");
  await expect(pairs).toContainText("uses → Equipment = uses → Tool (same)");
  await expect(pairs).toContainText("executes → Skill ≈ runs on ← Process (similar: different name, opposite direction)");
});
