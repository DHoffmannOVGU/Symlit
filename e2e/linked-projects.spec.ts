import { expect, test } from "@playwright/test";

// A model split into linked projects: diagrams move, shared elements are
// read-only outside their home, and formulas see both (docs/decisions/linked-projects.md).

test("a diagram is split off, and the two projects stay one model", async ({ page, request }) => {
  const project = await (await request.post("/api/projects", { data: { name: "Press line", projectType: "instance" } })).json();
  const view = async (name: string) => (await request.post(`/api/projects/${project.id}/views`, { data: { name } })).json();
  const mechanics = await view("Mechanics");
  const controls = await view("Controls");
  const id = (name: string) => `${name}-${project.id}`;
  const part = (name: string, label: string, y: number, attributes: object[]) => ({
    id: id(name), type: "part", position: { x: 100, y }, data: { label, type: "Part", attributes },
  });
  const mass = (value: string) => [{ id: `mass-${value}-${project.id}`, name: "mass", type: "number", value }];
  const contains = (name: string, target: string) => ({
    id: id(name), source: id("line"), target: id(target), edgeType: "composition", data: { label: "contains" },
  });
  const line = part("line", "Line", 60, [{ id: id("total"), name: "total", type: "related", formula: 'sum([mass] of "contains")', value: "" }]);
  const sync = async (viewId: number, nodes: object[], edges: object[]) =>
    expect((await request.post(`/api/views/${viewId}/sync`, { data: { nodes, edges } })).ok()).toBe(true);
  await sync(mechanics.id, [line, part("frame", "Frame", 300, mass("2"))], [contains("e1", "frame")]);
  await sync(controls.id, [line, part("cabinet", "Cabinet", 300, mass("5"))], [contains("e2", "cabinet")]);

  await page.goto(`/project/${project.id}/view/${controls.id}`);
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
  await page.getByTestId("button-split-project").click();
  const dialog = page.getByTestId("dialog-split-project");
  await dialog.getByTestId(`checkbox-split-view-${controls.id}`).click();
  await dialog.getByTestId("input-split-name").fill("Press line controls");
  await dialog.getByTestId("button-confirm-split").click();
  await expect(dialog).toBeHidden();

  // The open diagram went along, and the page followed it.
  await expect(page).toHaveURL(new RegExp(`/view/${controls.id}$`));
  await expect(page).not.toHaveURL(new RegExp(`/project/${project.id}/`));
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
  const [cabinet, shared] = [page.locator(`.react-flow__node[data-id="${id("cabinet")}"]`), page.locator(`.react-flow__node[data-id="${id("line")}"]`)];

  // The shared element is edited at home only.
  await shared.dblclick();
  await expect(page.getByText("Edited in another project", { exact: true })).toBeVisible();
  await shared.click();
  await expect(page.getByTitle('Edited in "Press line"')).toBeDisabled();
  await expect(page.getByTitle("Take off this diagram")).toBeEnabled();
  await cabinet.click();
  await expect(page.getByTitle("Edit", { exact: true })).toBeEnabled();

  // The other project is listed; its elements can be placed here, and count.
  await page.getByRole("tab", { name: "Diagrams" }).click();
  const linked = page.getByTestId(`linked-project-${project.id}`);
  await expect(linked).toContainText("Press line");
  await linked.getByTitle(/elements/i).first().click();
  await linked.getByText("Frame", { exact: true }).hover();
  await linked.getByTestId(`button-insert-node-${id("frame")}`).click();
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
  const target = Number(/project\/(\d+)/.exec(page.url())![1]);
  const graph = await (await request.get(`/api/projects/${target}/graph`)).json();
  const total = graph.elements.find((element: { id: string }) => element.id === id("line")).attributes[0].value;
  expect(total).toBe("7");

  // And a click on its diagram opens it there.
  await linked.getByRole("link", { name: "Mechanics" }).click();
  await page.getByRole("button", { name: "Save and leave" }).click();
  await expect(page).toHaveURL(`/project/${project.id}/view/${mechanics.id}`);
  await page.goto("/projects");
  await expect(page.getByTestId(`linked-with-${project.id}`)).toHaveText("Linked with Press line controls");
});
