import { expect, test } from "@playwright/test";
import { openRelationship } from "./support/tutorial";

// A relationship's formula reads its two ends (#98): `source [x]` and `target [x]`.

const node = (id: string, label: string, x: number, attributes: object[]) => ({
  id,
  type: "part",
  position: { x, y: 200 },
  data: { label, attributes: attributes.map((attribute, index) => ({ id: `${id}-${index}`, visibility: "public", value: "", ...attribute })) },
});

const file = {
  export: { version: 1, kind: "instance-model" },
  project: { id: 1, name: "Splitter", description: "", projectType: "instance", referencedMetamodels: [], metamodelSetup: null },
  views: [
    {
      id: 1,
      name: "Splitter",
      description: "",
      modelRules: [],
      nodes: [
        node("split", "Split", 0, [{ name: "flow", type: "number", value: "200", unit: "kg/h" }]),
        node("purge", "Purge", 500, [{ name: "flow", type: "related", unit: "kg/h", formula: 'sum([along] of incoming "feeds")' }]),
      ],
      edges: [
        {
          id: "feeds",
          source: "split",
          target: "purge",
          type: "association",
          edgeType: "association",
          data: { label: "feeds", edgeType: "association", attributes: [{ id: "share", name: "share", type: "number", value: "0.1", visibility: "public" }, { id: "along", name: "along", type: "derived", value: "", formula: "[share] * source [flwo]", visibility: "public" }] },
        },
      ],
    },
  ],
  patterns: [],
  referencedMetamodels: [],
};

test("a relationship's formula reads the element it leaves, in its panel and in what is calculated from it", async ({ page, request }) => {
  const { project } = await (await request.post("/api/projects/import", { data: file })).json();
  const [view] = await (await request.get(`/api/projects/${project.id}/views`)).json();
  await page.goto(`/project/${project.id}/view/${view.id}`);

  // The misspelt name is reported.
  await page.getByTestId("button-toolbar-validate").click();
  await expect(page.getByTestId("validation-results")).toContainText('"along" of "feeds" from Split to Purge has an invalid formula');

  await openRelationship(page);
  const panel = page.getByTestId("edge-attribute-panel");
  await panel.getByTestId("button-attr-open-1").click();
  const formula = page.getByTestId("input-attr-formula-1");
  await expect(formula).toHaveValue("[share] * source [flwo]");
  await formula.fill("[share] * source [flow]");
  await page.getByTestId("button-attribute-done").click();
  await expect(panel.getByTestId("attribute-summary-1")).toContainText("20");
  await panel.getByTestId("button-save-edge").click();

  await page.getByTestId("button-toolbar-validate").click();
  await expect(page.getByTestId("validation-results")).not.toContainText("invalid formula");
  await page.getByTestId("button-save-diagram-header").click();
  await expect(page.getByTestId("button-save-diagram-header")).toBeDisabled();
  const graph = await (await request.get(`/api/projects/${project.id}/graph`)).json();
  expect(graph.elements.find((element: { name: string }) => element.name === "Purge").attributes[0].value).toBe("20");
});
