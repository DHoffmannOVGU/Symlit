import { expect, test } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";

// The variants desk (an experiment): the numbers a model's rules rest on are sliders, the rules
// follow, a position of the sliders is kept as a variant, and the model itself stays as it was.

test("a number moved on the desk turns a rule, is kept as a variant, and leaves the model alone", async ({ page, request }) => {
  const created = await createProjectWithViews(request, {
    name: "Cargo bike options",
    projectType: "instance",
    views: [
      {
        name: "Family bike",
        nodes: [
          {
            id: "bike",
            type: "part",
            position: { x: 80, y: 80 },
            data: {
              label: "Family bike",
              type: "Object",
              attributes: [
                { id: "payload", name: "payload", type: "number", unit: "kg", value: "45", range: { min: "0", max: "100" } },
                { id: "rider", name: "rider mass", type: "number", unit: "kg", value: "75", range: { min: "50", max: "120" } },
                { id: "notes", name: "paint", type: "number", unit: "kg", value: "1" },
                { id: "total", name: "total mass", type: "derived", unit: "kg", formula: "[payload] + [rider mass] + 37" },
              ],
            },
          },
        ],
        edges: [],
      },
    ],
  });
  const { project, firstViewId } = await created.json();
  const ruled = await request.patch(`/api/views/${firstViewId}`, {
    data: {
      modelRules: [
        { id: "heavy", name: "Above 200 kg", enabled: true, targetType: "all", expression: "[total mass] > 200", outcome: { kind: "issue", severity: "error" } },
      ],
    },
  });
  expect(ruled.ok()).toBeTruthy();

  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await page.getByTestId("button-open-variants").click();
  await expect(page).toHaveURL(new RegExp(`/project/${project.id}/variants$`));

  // Only the numbers the rule is calculated from are on the desk: not the paint.
  const numbers = page.getByTestId("variants-number");
  await expect(numbers).toHaveCount(2);
  await expect(page.getByTestId("variants-issues-0")).toHaveText(/no issue/);
  await expect(page.getByTestId("variants-check-row")).toContainText("157 kg");
  await expect(page.getByTestId("variants-check-row")).toContainText("43 to the limit of 200");

  // The map starts with its two numbers and shows where the rule starts to hold.
  await expect(page.getByTestId("variants-map")).toContainText("Above 200 kg");

  await numbers.filter({ hasText: "payload" }).getByRole("spinbutton").fill("95");
  await expect(page.getByTestId("variants-issues-1")).toHaveText(/1 issue/);
  await expect(page.getByTestId("variants-check-row")).toContainText("7 past the limit of 200");
  await expect(page.getByTestId("variants-result-row")).toContainText("207 kg");

  await page.getByTestId("variants-keep").click();
  await expect(page.getByTestId("variants-issues-2")).toHaveText(/1 issue/);
  await page.getByTestId("variants-reset").click();
  await expect(page.getByTestId("variants-issues-1")).toHaveText(/no issue/);
  await expect(page.getByTestId("variants-issues-2")).toHaveText(/1 issue/);

  // A click into the map takes the sliders there: the top right corner is past the limit.
  const plot = await page.getByTestId("variants-map-plot").boundingBox();
  await page.mouse.click(plot!.x + plot!.width * 0.95, plot!.y + plot!.height * 0.05);
  await expect(page.getByTestId("variants-issues-1")).toHaveText(/1 issue/);

  // The variant is kept in this browser; the model is as it was.
  await page.reload();
  await expect(page.getByTestId("variants-issues-2")).toHaveText(/1 issue/);
  const flow = await (await request.get(`/api/views/${firstViewId}/flow`)).json();
  expect(flow.nodes[0].data.attributes[0].value).toBe("45");
});

test("a metamodel has no variants desk", async ({ page, request }) => {
  const created = await createProjectWithViews(request, {
    name: "Bike types",
    projectType: "metamodel",
    views: [{ name: "Types", nodes: [{ id: "bike", type: "partdef", position: { x: 0, y: 0 }, data: { label: "Bike", type: "Object", attributes: [] } }], edges: [] }],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await expect(page.getByTestId("button-export-project")).toBeVisible();
  await expect(page.getByTestId("button-open-variants")).toHaveCount(0);
  await page.goto(`/project/${project.id}/variants`);
  await expect(page.getByTestId("variants-unavailable")).toContainText("works on a model");
});
