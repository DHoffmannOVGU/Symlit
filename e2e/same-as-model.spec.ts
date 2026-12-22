import { expect, test } from "@playwright/test";
import { card, confirmSuggestion, connect, saveDiagram } from "./support/tutorial";

// Full-stack: in a model, an element of a type that is Same as another fits
// that type's relationships (#381), and its rules read it by the attributes
// that are the same (#382). The editor and the server's validate agree.

test("an element of a Same as type gets the type's relationships and is checked by its rules", async ({ page, request }) => {
  const key = Math.random().toString(36).slice(2, 8);
  const attribute = (id: string, name: string, value = "") => ({ id: `${id}-${key}`, name, type: "number", unit: "", value });
  const node = (id: string, type: string, x: number, data: Record<string, unknown>) => ({ id: `${id}-${key}`, type, position: { x, y: 0 }, data });
  const rule = (id: string, name: string, expression: string) => ({
    id: `${id}-${key}`,
    name,
    enabled: true,
    targetType: `node:Material-${key}`,
    expression,
    outcome: { kind: "issue", severity: "error" },
  });
  const edge = (id: string, source: string, target: string, data: Record<string, unknown>) => ({
    id: `${id}-${key}`,
    source: `${source}-${key}`,
    target: `${target}-${key}`,
    edgeType: data.edgeType,
    data,
  });
  const imported = await request.post("/api/projects/import", {
    data: {
      export: { version: 1 },
      project: { id: 1, name: `Plant ${key}`, projectType: "instance", referencedMetamodels: [2] },
      views: [
        {
          id: 11,
          name: "Main",
          nodes: [
            node("oil", "part", 0, { label: "Oil", type: "Substance", typeId: `mm:2:Substance-${key}`, attributes: [attribute("rho", "specific weight", "900")] }),
            node("t1", "part", 420, { label: "T1", type: "Tank", typeId: `mm:2:Tank-${key}`, attributes: [] }),
          ],
          edges: [],
        },
      ],
      referencedMetamodels: [
        {
          project: { id: 2, name: `Materials ${key}`, projectType: "metamodel" },
          views: [
            {
              id: 21,
              name: "Types",
              modelRules: [rule("light", "Lighter than water", "[density] < 1000"), rule("hazard", "No hazard class", "[hazard class] is not set")],
              nodes: [
                node("Material", "partdef", 0, { label: "Material", attributes: [attribute("density", "density"), attribute("hazard", "hazard class")] }),
                node("Substance", "partdef", 0, { label: "Substance", attributes: [attribute("rho", "specific weight")] }),
                node("Tank", "partdef", 420, { label: "Tank", attributes: [] }),
              ],
              edges: [
                edge("stored", "Material", "Tank", { edgeType: "association", label: "stored in" }),
                edge("same", "Material", "Substance", {
                  edgeType: "equivalence",
                  correspondences: [{ sourceAttributeId: `density-${key}`, targetAttributeId: `rho-${key}`, match: "same" }],
                }),
              ],
            },
          ],
        },
      ],
    },
  });
  expect(imported.ok(), await imported.text()).toBeTruthy();
  const { project } = await imported.json();
  const [view] = await (await request.get(`/api/projects/${project.id}/views`)).json();

  await page.goto(`/project/${project.id}/view/${view.id}`);
  await expect(card(page, "Oil")).toBeVisible();
  await connect(page, "Oil", "right", "T1", "left");
  await confirmSuggestion(page);
  await expect(page.getByText("stored in", { exact: true })).toBeVisible();
  await saveDiagram(page);

  await page.getByTestId("button-toolbar-validate").click();
  const issues = page.getByTestId("validation-results");
  await expect(issues).toContainText("Lighter than water: Oil matches this condition.");
  await expect(issues).toContainText('No hazard class: could not be checked for Oil: it reads "hazard class" of Oil (Substance has no attribute said to be the same).');
  await expect(issues).not.toContainText("No hazard class: Oil matches");

  const answer = await request.post(`/api/projects/${project.id}/validate`);
  const messages = ((await answer.json()).issues as Array<{ message: string }>).map((issue) => issue.message);
  expect(messages.filter((message) => message.includes("matches this condition"))).toHaveLength(1);
  expect(messages.filter((message) => message.includes("could not be checked"))).toHaveLength(1);
  expect(messages).toHaveLength(2);
});
