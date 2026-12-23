import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

// Full-stack: Validate waits for the metamodel (#438), a subtype's formula can
// read what it inherits (#358), the table sorts by a column (#332), and a date
// with a time of day is shown (#420).

const attribute = (id: string, type: string, value: string, more = {}) => ({ id, name: id, type, unit: "", value, ...more });
const node = (id: string, type: string, x: number, data: Record<string, unknown>) => ({ id, type, position: { x, y: 0 }, data: { label: id, ...data } });

const importModel = async (request: APIRequestContext) => {
  const key = Math.random().toString(36).slice(2, 8);
  const team = (name: string, x: number, points: string, kickoff: string) =>
    node(`${name}-${key}`, "part", x, {
      label: name,
      type: "Team",
      typeId: `mm:2:Team-${key}`,
      attributes: [attribute("points", "number", points), attribute("kickoff", "date", kickoff)],
    });
  const response = await request.post("/api/projects/import", {
    data: {
      export: { version: 1 },
      project: { id: 1, name: `League ${key}`, projectType: "instance", referencedMetamodels: [2] },
      views: [
        {
          id: 11,
          name: "Table",
          nodes: [team("Romania", 0, "4", "2024-06-17T15:00"), team("Austria", 300, "10", "2024-06-17"), team("Ukraine", 600, "", "")],
          edges: [],
        },
      ],
      referencedMetamodels: [
        {
          project: { id: 2, name: `Football ${key}`, projectType: "metamodel" },
          views: [
            {
              id: 21,
              name: "Types",
              nodes: [
                node(`Team-${key}`, "partdef", 0, { label: "Team", attributes: [attribute("points", "number", "3"), attribute("kickoff", "date", "")] }),
                node(`Host-${key}`, "partdef", 300, {
                  label: "Host",
                  typeId: `Team-${key}`,
                  attributes: [attribute("bonus", "derived", "", { formula: "[points] * 2" })],
                }),
              ],
              edges: [],
            },
          ],
        },
      ],
    },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  const { project } = await response.json();
  const projects = (await (await request.get("/api/projects")).json()) as Array<{ id: number; name: string }>;
  const types = projects.find((candidate) => candidate.name.startsWith(`Football ${key}`))!;
  const viewOf = async (id: number) => ((await (await request.get(`/api/projects/${id}/views`)).json()) as Array<{ id: number }>)[0].id;
  return { projectId: project.id as number, viewId: await viewOf(project.id), typesId: types.id, typesViewId: await viewOf(types.id) };
};

const openElement = async (page: Page, label: string) => {
  await expect(async () => {
    await page.locator(".react-flow__node", { hasText: label }).first().dblclick({ position: { x: 16, y: 16 } });
    await expect(page.getByTestId("node-attribute-panel")).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10_000 });
};

test("Validate pressed before the metamodel is loaded waits for it", async ({ page, request }) => {
  const { projectId, viewId, typesViewId } = await importModel(request);
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(`**/api/views/${typesViewId}/flow`, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(`/project/${projectId}/view/${viewId}`);
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
  await page.getByTestId("button-toolbar-validate").click();
  await expect(page.getByText("Loading the metamodel…", { exact: true })).toBeVisible();
  await expect(page.getByTestId("validation-results")).toHaveCount(0);
  release();
  await expect(page.getByText("No issues in this diagram", { exact: true })).toBeVisible();
});

test("Validate says so when the metamodel cannot be loaded", async ({ page, request }) => {
  const { projectId, viewId, typesViewId } = await importModel(request);
  await page.route(`**/api/views/${typesViewId}/flow`, (route) => route.fulfill({ status: 500, json: { message: "down" } }));
  await page.goto(`/project/${projectId}/view/${viewId}`);
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
  await page.getByTestId("button-toolbar-validate").click();
  await expect(page.getByText("The model was not checked", { exact: true })).toBeVisible();
  await expect(page.getByTestId("validation-results")).toHaveCount(0);
});

test("a subtype's formula reads an inherited attribute, and the type can be saved", async ({ page, request }) => {
  const { typesId, typesViewId } = await importModel(request);
  await page.goto(`/project/${typesId}/view/${typesViewId}`);
  await openElement(page, "Host");
  // Calculated from Team's default, 3 points.
  await expect(page.getByTestId("attribute-summary-0")).toContainText("6");
  await expect(page.getByText("Fix invalid derived formulas before saving this node.")).toHaveCount(0);
  await page.getByTestId("button-attr-edit-0").click();
  const formula = page.getByTestId("attribute-editor-dialog").locator("textarea").nth(1);
  await expect(formula).toHaveValue("[points] * 2");
  await formula.fill("[points] * 5");
  await page.getByTestId("button-attribute-done").click();
  await expect(page.getByTestId("attribute-summary-0")).toContainText("15");
  await page.getByTestId("button-save-attributes").click();
  await page.keyboard.press("ControlOrMeta+s");
  await expect
    .poll(async () => {
      const flow = await (await request.get(`/api/views/${typesViewId}/flow`)).json();
      const host = flow.nodes.find((candidate: { data: { label: string } }) => candidate.data.label === "Host");
      // By name or by id, it names Team's points.
      return /\* 5$/.test(host.data.attributes[0].formula) && host.data.attributes.length;
    })
    .toBe(1);
});

test("the table sorts by a column, and keeps the order while a value is typed", async ({ page, request }) => {
  const { projectId, viewId } = await importModel(request);
  await page.goto(`/project/${projectId}/view/${viewId}`);
  await page.getByTestId("button-toolbar-table").click();
  const names = () => page.getByTestId("table-element-row").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-element-name")));
  await expect.poll(names).toEqual(["Romania", "Austria", "Ukraine"]);
  const heading = page.getByTestId("table-attribute-column-points");
  await heading.getByRole("button").click();
  await expect.poll(names).toEqual(["Romania", "Austria", "Ukraine"]);
  await expect(heading).toHaveAttribute("aria-sort", "ascending");
  await heading.getByRole("button").click();
  await expect.poll(names).toEqual(["Austria", "Romania", "Ukraine"]);

  const points = page.getByTestId("table-element-row").nth(1).getByLabel("points");
  await points.fill("40");
  await expect(points).toHaveValue("40");
  await expect.poll(names).toEqual(["Austria", "Romania", "Ukraine"]);
  await heading.getByRole("button").click();
  await expect(heading).not.toHaveAttribute("aria-sort", /./);
  await expect.poll(names).toEqual(["Romania", "Austria", "Ukraine"]);
});

test("a date with a time of day is shown and can be edited", async ({ page, request }) => {
  const { projectId, viewId } = await importModel(request);
  await page.goto(`/project/${projectId}/view/${viewId}`);
  await openElement(page, "Romania");
  const kickoff = page.getByTestId("input-attr-value-1");
  await expect(kickoff).toHaveAttribute("type", "datetime-local");
  await expect(kickoff).toHaveValue("2024-06-17T15:00");
  await kickoff.fill("2024-06-17T18:30");
  await expect(kickoff).toHaveValue("2024-06-17T18:30");
  await page.getByTestId("button-save-attributes").click();
  await openElement(page, "Austria");
  await expect(page.getByTestId("input-attr-value-1")).toHaveAttribute("type", "date");
});
