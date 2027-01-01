import { expect, test } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";

// Editing a row that the table's filter found: the row stays while it is typed in, although it
// may no longer match. It used to leave at the first letter, and the rest of the text was lost.

test("a row found by the filter stays while its text is changed, until the filter changes", async ({ page, request }) => {
  const element = (id: string, label: string, x: number) => ({
    id,
    type: "part",
    position: { x, y: 0 },
    data: {
      label,
      type: "Object",
      attributes: [
        { id: `${id}-room`, name: "room", type: "string", value: "cellar" },
        { id: `${id}-state`, name: "state", type: "list", options: ["open", "closed"], value: "open" },
      ],
    },
  });
  const created = await createProjectWithViews(request, {
    name: "Table filter",
    projectType: "instance",
    views: [
      {
        name: "Main",
        nodes: [element("pump", "Pump", 0), element("tank", "Tank", 400)],
        edges: [
          {
            id: "e",
            source: "pump",
            target: "tank",
            edgeType: "association",
            sourceHandle: "right",
            targetHandle: "left",
            data: { edgeType: "association", label: "fills" },
          },
        ],
      },
    ],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
  await page.getByTestId("button-toolbar-table").click();

  const rows = page.getByTestId("table-element-row");
  const filter = page.getByTestId("input-node-table-filter");
  await filter.fill("pump");
  await expect(rows).toHaveCount(1);
  const name = rows.first().locator("input").first();
  await name.click();
  await name.press("ControlOrMeta+a");
  await page.keyboard.type("Valve");
  await expect(name).toHaveValue("Valve");
  await expect(name).toBeFocused();

  // The filter typed anew looks at the values there are now.
  await filter.fill("");
  await expect(rows).toHaveCount(2);
  await filter.fill("pump");
  await expect(rows).toHaveCount(0);

  // An attribute's value, and a relationship's label.
  await filter.fill("cellar");
  await expect(rows).toHaveCount(2);
  const room = rows.first().getByLabel("room");
  await room.click();
  await room.press("ControlOrMeta+a");
  await page.keyboard.type("roof");
  await expect(room).toHaveValue("roof");

  // A value chosen from a list is one change: the row leaves if it no longer matches.
  await filter.fill("open");
  await expect(rows).toHaveCount(2);
  await rows.first().getByLabel("state").selectOption("closed");
  await expect(rows).toHaveCount(1);

  await page.getByTestId("input-edge-table-filter").fill("fills");
  const relationship = page.getByTestId("canvas-table-mode").locator("table").nth(1).locator("tbody tr").first().locator("input").first();
  await relationship.click();
  await relationship.press("ControlOrMeta+a");
  await page.keyboard.type("empties");
  await expect(relationship).toHaveValue("empties");
});

test("a row that no longer matches the filter says so, and is left out of the count and the sum (#670)", async ({ page, request }) => {
  const number = (id: string, name: string, value: number, unit: string) => ({ id, name, type: "number", value: String(value), unit });
  const tree = (id: string, state: string, cost: number, x: number) => ({
    id,
    type: "part",
    position: { x, y: 0 },
    data: { label: id.toUpperCase(), type: "Object", attributes: [{ id: `${id}-s`, name: "state", type: "string", value: state }, number(`${id}-c`, "cost", cost, "€")] },
  });
  const created = await createProjectWithViews(request, {
    name: "Trees",
    projectType: "instance",
    views: [{ name: "Main", nodes: [tree("t1", "urgent", 860, 0), tree("t2", "urgent", 1200, 300), tree("t3", "urgent", 620, 600), tree("t4", "fine", 90, 900)], edges: [] }],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await expect(page.locator(".react-flow__node")).toHaveCount(4);
  await page.getByTestId("button-toolbar-table").click();
  const rows = page.getByTestId("table-element-row");
  const totals = page.getByTestId("table-totals");
  const note = page.getByTestId("table-row-unmatched");
  await page.getByTestId("input-node-table-filter").fill("urgent");
  await expect(rows).toHaveCount(3);
  await expect(totals).toContainText("Sum of the 3 rows shown");
  await expect(page.getByTestId("table-total-cost")).toHaveText("2680 €");

  const state = rows.first().getByLabel("state");
  await state.fill("fine");
  await expect(state).toBeFocused();
  await expect(rows).toHaveCount(3);
  await expect(note).toHaveCount(1);
  await expect(rows.first()).toContainText("Does not match the filter");
  await expect(page.getByTestId("canvas-table-mode")).toContainText("2 of 4 elements");
  await expect(totals).toContainText("Sum of the 2 rows that match the filter");
  await expect(page.getByTestId("table-total-cost")).toHaveText("1820 €");

  // It matches again, and then everything is as before.
  await state.fill("urgent");
  await expect(note).toHaveCount(0);
  await expect(page.getByTestId("table-total-cost")).toHaveText("2680 €");
});
