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
