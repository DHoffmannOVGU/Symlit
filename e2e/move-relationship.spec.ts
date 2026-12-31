import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { card, waitForStillCanvas } from "./support/tutorial";

// An end of a relationship is dragged to another element, and takes the relationship along (#658).

/** A bike parked at the library; a harbour station and a hall beside it. The metamodel lets a bike be parked at stations and stored in halls. */
async function bikes(page: Page, request: APIRequestContext) {
  const id = randomUUID().slice(0, 8);
  const create = async (name: string, projectType: string, metamodels: number[], nodes: object[], edges: object[]) => {
    const project = await (await request.post("/api/projects", { data: { name: `${name} ${id}`, projectType } })).json();
    if (metamodels.length > 0) await request.patch(`/api/projects/${project.id}`, { data: { referencedMetamodels: metamodels } });
    const view = await (await request.post(`/api/projects/${project.id}/views`, { data: { name: "Main" } })).json();
    const saved = await request.post(`/api/views/${view.id}/sync`, { data: { nodes, edges } });
    expect(saved.ok(), await saved.text()).toBe(true);
    return { project, view };
  };
  const type = (name: string, x: number) => ({ id: `${name}-${id}`, type: "partdef", position: { x, y: 0 }, data: { label: name, type: "Object", attributes: [] } });
  const relation = (name: string, target: string) => ({
    id: `${name}-${id}`, source: `Bike-${id}`, target: `${target}-${id}`, edgeType: "association", sourceHandle: "right", targetHandle: "left", data: { edgeType: "association", label: name },
  });
  const { project: metamodel } = await create("Bike sharing", "metamodel", [], [type("Bike", 0), type("Station", 400), type("Hall", 800)], [relation("parkedAt", "Station"), relation("storedIn", "Hall")]);
  const element = (name: string, of: string, x: number, y: number) => ({
    id: `${name}-${id}`, type: "part", position: { x, y }, data: { label: name, type: of, typeId: `mm:${metamodel.id}:${of}-${id}`, attributes: [] },
  });
  const model = await create(
    "Town",
    "instance",
    [metamodel.id],
    [element("B-104", "Bike", 0, 200), element("Library", "Station", 450, 0), element("Harbour", "Station", 450, 200), element("Depot", "Hall", 450, 400)],
    [
      {
        id: `parked-${id}`, source: `B-104-${id}`, target: `Library-${id}`, edgeType: "association", sourceHandle: "right", targetHandle: "left",
        data: { edgeType: "association", label: "parkedAt", relationId: `mm:${metamodel.id}:parkedAt-${id}`, attributes: [{ id: "dock", name: "dock", type: "number", value: "4" }] },
      },
    ],
  );
  await page.goto(`/project/${model.project.id}/view/${model.view.id}`);
  await expect(card(page, "Library")).toBeVisible();
  await waitForStillCanvas(page);
  const saved = async () => {
    await page.getByTestId("button-save-diagram-header").click();
    await expect(page.getByTestId("button-save-diagram-header")).toBeDisabled();
    const { edges } = await (await request.get(`/api/views/${model.view.id}/flow`)).json();
    expect(edges).toHaveLength(1);
    return { to: edges[0].target.replace(`-${id}`, ""), from: edges[0].source.replace(`-${id}`, ""), data: edges[0].data, sides: [edges[0].sourceHandle, edges[0].targetHandle] };
  };
  return { saved };
}

/** Selects the one relationship, beside its label. */
async function selectLine(page: Page) {
  const point = await page.locator(".react-flow__edge .react-flow__edge-path").evaluate((path) => {
    const line = path as SVGPathElement;
    const at = line.getPointAtLength(line.getTotalLength() / 5);
    const matrix = line.getScreenCTM()!;
    return { x: at.x * matrix.a + matrix.e, y: at.y * matrix.d + matrix.f };
  });
  await page.mouse.click(point.x, point.y);
  await expect(page.locator(".edge-anchor-handle")).toHaveCount(2);
}

/** Drags the end that is at the relationship's target, a little inside the card's left edge. */
async function dragEnd(page: Page, over: string[]) {
  const handle = (await page.locator(".edge-anchor-handle").nth(1).boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  for (const name of over) {
    const box = (await card(page, name).boundingBox())!;
    await page.mouse.move(box.x + 6, box.y + box.height / 2, { steps: 8 });
  }
}

const toast = (page: Page) => page.getByRole("region", { name: /notifications/i });

test("a relationship's end dropped on another element attaches to it, with its values, as one undo step", async ({ page, request }) => {
  const { saved } = await bikes(page, request);
  const line = page.locator(".react-flow__edge");
  await selectLine(page);
  await dragEnd(page, ["Harbour"]);
  await page.mouse.up();
  await expect(line).toHaveAttribute("aria-label", "Relationship parkedAt from B-104 to Harbour");
  await expect(toast(page)).toContainText('"parkedAt" now leads from B-104 to Harbour');
  const moved = await saved();
  expect(moved).toMatchObject({ from: "B-104", to: "Harbour", sides: ["right", "left"] });
  expect(moved.data.attributes[0].value).toBe("4");
  expect(moved.data.relationId).toContain("parkedAt");

  await page.keyboard.press("ControlOrMeta+z");
  await expect(line).toHaveAttribute("aria-label", "Relationship parkedAt from B-104 to Library");
  // The question before deleting says which one it is.
  await selectLine(page);
  await page.keyboard.press("Delete");
  await expect(page.getByTestId("delete-confirm")).toContainText("This deletes the relationship parkedAt from B-104 to Library.");
});

test("on its way an end passes over elements; let go beside them it stays, and on another type it is what the metamodel has there", async ({ page, request }) => {
  const { saved } = await bikes(page, request);
  const line = page.locator(".react-flow__edge");
  await selectLine(page);
  await dragEnd(page, ["Harbour"]);
  const box = (await card(page, "Harbour").boundingBox())!;
  await expect(line).toHaveAttribute("aria-label", "Relationship parkedAt from B-104 to Harbour");
  await page.mouse.move(box.x - 90, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect(line).toHaveAttribute("aria-label", "Relationship parkedAt from B-104 to Library");

  await selectLine(page);
  await dragEnd(page, ["Harbour", "Depot"]);
  await page.mouse.up();
  await expect(line).toHaveAttribute("aria-label", "Relationship storedIn from B-104 to Depot");
  await expect(toast(page)).toContainText('The metamodel has "storedIn" between Bike and Hall.');
  expect(await saved()).toMatchObject({ to: "Depot", data: { label: "storedIn" } });
});
