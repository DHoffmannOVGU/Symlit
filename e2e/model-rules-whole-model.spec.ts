import { expect, test, type Page } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";

// A rule written in one diagram of a model applies in its other diagrams, and
// moved to the metamodel it applies in another project (#530).

const attribute = (name: string, value: string) => ({ id: name, name, type: "number", value, unit: "" });
const panel = (page: Page) => page.getByTestId("model-rules-panel");

test("a rule applies to all diagrams of its model, and in other projects once moved to the metamodel", async ({ page, request }) => {
  test.setTimeout(120_000);
  const metamodel = await createProjectWithViews(request, {
    name: "Drone types to share",
    projectType: "metamodel",
    views: [{ name: "Types", nodes: [{ id: "Drone", type: "partdef", position: { x: 0, y: 80 }, data: { label: "Drone", type: "Object", attributes: [attribute("range", "")] } }], edges: [] }],
  });
  const { project: meta, firstViewId: metaViewId } = await metamodel.json();
  const drone = (await (await request.get(`/api/views/${metaViewId}/flow`)).json()).nodes[0].id;
  const diagram = (name: string, id: string, range: string) => ({
    name,
    nodes: [{ id, type: "part", position: { x: 0, y: 200 }, data: { label: id, type: "Drone", typeId: `mm:${meta.id}:${drone}`, attributes: [attribute("range", range)] } }],
    edges: [],
  });
  const model = async (name: string, views: ReturnType<typeof diagram>[]) =>
    (await createProjectWithViews(request, { name, projectType: "instance", referencedMetamodels: [meta.id], views })).json();
  const fleet = await model("Coast fleet", [diagram("North", "N1", "12"), diagram("South", "S1", "9")]);
  const other = await model("Mountain fleet", [diagram("Peaks", "P1", "3")]);
  const [, south] = await (await request.get(`/api/projects/${fleet.project.id}/views`)).json();

  await page.goto(`/project/${fleet.project.id}/view/${fleet.firstViewId}`);
  await page.getByTestId("button-model-rules").click();
  await page.getByTestId("button-add-rule").click();
  const rule = panel(page).getByTestId("model-rule").last();
  await rule.getByLabel("Rule name").fill("Short range");
  await rule.getByTestId("rule-text").fill("for Drone where [range] < 15");
  await rule.getByPlaceholder("e.g. Heavy").fill("Short hop");
  await page.getByTestId("button-save-rules").click();
  await expect(page.getByText("1 rule for all diagrams of this model.").first()).toBeVisible();

  // The other diagram has the rule too.
  await page.goto(`/project/${fleet.project.id}/view/${south.id}`);
  await expect(page.locator(".react-flow__node", { hasText: "S1" }).first()).toContainText("Short hop");
  await page.getByTestId("button-model-rules").click();
  await expect(rule.getByTestId("rule-text")).toHaveValue("for Drone where [range] < 15");

  // Moved with a change that is not saved yet: the change goes along.
  await rule.getByPlaceholder("e.g. Heavy").fill("Hop");
  await rule.getByTestId("button-move-rule").click();
  const dialog = page.getByTestId("dialog-move-rule");
  await expect(dialog.getByTestId("move-rule-destination")).toContainText("1 other model: Mountain fleet.");
  await dialog.getByTestId("button-confirm-move-rule").click();
  await expect(dialog).toHaveCount(0);
  await expect(panel(page).getByTestId("inherited-model-rules")).toContainText("for Drone where [range] < 15");
  await expect(panel(page).getByTestId("model-rule")).toHaveCount(0);
  await expect(page.locator(".react-flow__node", { hasText: "S1" }).first()).toContainText("Hop");

  await page.goto(`/project/${other.project.id}/view/${other.firstViewId}`);
  await expect(page.locator(".react-flow__node", { hasText: "P1" }).first()).toContainText("Hop");
});
