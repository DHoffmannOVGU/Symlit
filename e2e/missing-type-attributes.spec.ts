import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

// An attribute a type got after its elements were made (#582): the table has a column for it,
// a value typed there adds it to the element, and one click adds it to all of them.

const number = (id: string, name: string, value = "", more = {}) => ({ id, name, type: "number", value, unit: "dB", ...more });

/** Two machines and a hall; then the type Machine gets a noise level and a formula that reads it. */
async function hall(request: APIRequestContext) {
  const id = randomUUID().slice(0, 8);
  const create = async (data: object) => {
    const project = await (await request.post("/api/projects", { data })).json();
    const view = await (await request.post(`/api/projects/${project.id}/views`, { data: { name: "Main" } })).json();
    const sync = async (nodes: object[]) => expect((await request.post(`/api/views/${view.id}/sync`, { data: { nodes, edges: [] } })).ok()).toBe(true);
    return { project, view, sync };
  };
  const types = (machine: object[]) => [
    { id: `machine-${id}`, type: "partdef", position: { x: 0, y: 0 }, data: { label: "Machine", type: "Object", attributes: machine } },
    { id: `hall-${id}`, type: "partdef", position: { x: 300, y: 0 }, data: { label: "Hall", type: "Object", attributes: [] } },
  ];
  const power = number(`power-${id}`, "power", "5");
  const metamodel = await create({ name: `Machines ${id}`, projectType: "metamodel" });
  await metamodel.sync(types([power]));
  const model = await create({ name: `Halls ${id}`, projectType: "instance" });
  await request.patch(`/api/projects/${model.project.id}`, { data: { referencedMetamodels: [metamodel.project.id] } });
  const element = (name: string, type: string, x: number, attributes: object[]) => ({
    id: `${name.toLowerCase()}-${id}`,
    type: "part",
    position: { x, y: 0 },
    data: { label: name, type, typeId: `mm:${metamodel.project.id}:${type.toLowerCase()}-${id}`, attributes },
  });
  const own = () => [{ ...power, inheritedFrom: { nodeId: `mm:${metamodel.project.id}:machine-${id}`, attrId: power.id } }];
  await model.sync([element("Lathe", "Machine", 0, own()), element("Mill", "Machine", 300, own()), element("North", "Hall", 600, [])]);
  await metamodel.sync(
    types([
      power,
      number(`noise-${id}`, "noise level"),
      { id: `half-${id}`, name: "half", type: "derived", value: "", unit: "dB", formula: `[attr:noise-${id}] / 2` },
    ]),
  );
  return { viewId: model.view.id as number, url: `/project/${model.project.id}/view/${model.view.id}` };
}

const row = (page: Page, name: string) => page.locator(`[data-testid="table-element-row"][data-element-name="${name}"]`);
const cell = (page: Page, name: string, attribute: string) => row(page, name).getByTestId(`table-attribute-${attribute}`);

async function openTable(page: Page, url: string) {
  await page.goto(url);
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
  await page.getByTestId("button-toolbar-table").click();
  await expect(page.getByTestId("table-attribute-column-noise level")).toBeVisible();
}

test("the table shows a type's new attribute, and a value typed there adds it", async ({ page, request }) => {
  const { url, viewId } = await hall(request);
  await openTable(page, url);
  // Where the attribute belongs there is a field, where it does not there is none.
  await expect(cell(page, "Lathe", "noise level").locator("input")).toHaveValue("");
  await expect(cell(page, "North", "noise level")).toHaveCount(0);
  await expect(page.getByTestId("table-add-to-all-noise level")).toHaveText("Add to 2");
  await expect(page.getByTestId("table-add-to-all-power")).toHaveCount(0);

  // The field keeps the focus while the first key adds the attribute, and Enter goes down the column.
  await cell(page, "Lathe", "noise level").locator("input").click();
  await page.keyboard.type("82,5");
  await page.keyboard.press("Enter");
  await expect(cell(page, "Mill", "noise level").locator("input")).toBeFocused();
  await expect(cell(page, "Lathe", "noise level").locator("input")).toHaveValue("82.5");
  await expect(page.getByTestId("table-add-to-all-noise level")).toHaveText("Add to 1");

  // One undo step takes the value and the attribute back.
  await page.getByTestId("table-attribute-column-noise level").click();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByTestId("table-add-to-all-noise level")).toHaveText("Add to 2");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(page.getByTestId("table-add-to-all-noise level")).toHaveText("Add to 1");

  // A formula cannot be typed in: the heading's button adds it, and it is calculated at once.
  await page.getByTestId("table-add-to-all-half").click();
  await expect(cell(page, "Lathe", "half")).toContainText("41.25");
  await expect(page.getByTestId("table-add-to-all-half")).toHaveCount(0);

  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByTestId("diagram-save-status")).toContainText("All changes saved");
  const { nodes } = await (await request.get(`/api/views/${viewId}/flow`)).json();
  const names = (label: string) => nodes.find((node: any) => node.data.label === label).data.attributes.map((attribute: any) => attribute.name);
  expect(names("Lathe")).toEqual(["power", "noise level", "half"]);
  expect(names("Mill")).toEqual(["power", "half"]);
  expect(names("North")).toEqual([]);
});

test("the element's panel adds it to all, and nothing moves under the pointer after Add", async ({ page, request }) => {
  const { url } = await hall(request);
  await page.goto(url);
  await page.locator(".react-flow__node", { hasText: "Lathe" }).dblclick();
  const panel = page.getByTestId("node-attribute-panel");
  await expect(panel.getByTestId("attributes-missing-from-type")).toContainText("noise level, half");
  const bin = panel.getByTestId("button-remove-attribute-0");
  const before = await bin.boundingBox();
  await panel.getByTestId("button-add-missing-to-all").click();
  await expect(panel.getByTestId("attributes-added-from-type")).toBeVisible();
  await expect(panel.getByTestId("attribute-name-1")).toHaveText("noise level");
  expect((await bin.boundingBox())!.y).toBeCloseTo(before!.y, 0);
  await panel.getByTestId("button-save-attributes").click();

  await page.getByTestId("button-toolbar-table").click();
  await expect(page.getByTestId("table-attribute-column-noise level")).toBeVisible();
  await expect(page.getByTestId("table-add-to-all-noise level")).toHaveCount(0);
  await expect(cell(page, "Mill", "noise level").locator("input")).toHaveValue("");
});
