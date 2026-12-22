import { expect, test } from "@playwright/test";

// A balance space over time (shared/balance-spaces.ts): a tank that fills at 6 m³/h and drains by half of
// what it holds an hour. Given a time span and a curve in the dialog, it shows what it holds over the span.

const node = (id: string, label: string, x: number, attributes: object[]) => ({
  id,
  type: "class",
  position: { x, y: 200 },
  data: { label, attributes: attributes.map((attribute, index) => ({ id: `${id}-${index}`, visibility: "public", value: "", ...attribute })) },
});
const edge = (id: string, source: string, target: string) => ({ id, source, target, type: "custom", data: { label: "flows to", edgeType: "association" } });

const file = {
  export: { version: 1, kind: "instance-model" },
  project: {
    id: 1,
    name: "Tank",
    description: "",
    projectType: "instance",
    referencedMetamodels: [],
    metamodelSetup: null,
    balanceSpaces: [{ id: "tankspace", name: "Tank", members: ["tank"], quantities: [{ attribute: "flow", conserved: true, held: "water" }] }],
  },
  views: [
    {
      id: 1,
      name: "Tank",
      description: "",
      modelRules: [],
      nodes: [
        node("feed", "Feed", 0, [{ name: "flow", type: "number", value: "6", unit: "m³/h" }]),
        node("tank", "Tank", 300, [{ name: "water", type: "stock", unit: "m³", formula: 'starts at 0 changes by sum([flow] of incoming "flows to") - 0.5 * [water] per h' }]),
        node("drain", "Drain", 600, [{ name: "flow", type: "related", unit: "m³/h", formula: '0.5 * sum([water] of incoming "flows to")' }]),
      ],
      edges: [edge("in", "feed", "tank"), edge("out", "tank", "drain")],
    },
  ],
  patterns: [],
  referencedMetamodels: [],
};

test("a balance space gets a time span and a curve, and shows what its stock holds over it", async ({ page, request }) => {
  const { project } = await (await request.post("/api/projects/import", { data: file })).json();
  const [view] = await (await request.get(`/api/projects/${project.id}/views`)).json();
  await page.goto(`/project/${project.id}/view/${view.id}`);

  await page.getByText("Balance spaces", { exact: true }).click();
  const dialog = page.getByTestId("dialog-balance-spaces");
  // At rest: as much drains as comes in.
  await expect(dialog.getByTestId("balance-quantity-line")).toContainText("6");
  await expect(dialog.getByTestId("balance-curves")).toHaveCount(0);

  await dialog.getByTestId("button-balance-space-edit").click();
  await dialog.getByTestId("radio-balance-over-time").check();
  await dialog.getByTestId("input-balance-time-span").fill("4");
  await dialog.getByTestId("input-balance-time-step").fill("1");
  await dialog.getByTestId("select-balance-curve-element").selectOption({ label: "Tank" });
  await dialog.getByTestId("select-balance-curve-attribute").selectOption({ label: "water" });
  await expect(dialog.getByTestId("balance-chart")).toHaveCount(1);

  await dialog.getByTestId("button-balance-curves-table").click();
  // 12 (1 − e^(−t/2)): 4.72 m³ after an hour, 10.38 m³ at the end.
  const rows = dialog.getByTestId("balance-curves-table").locator("tbody tr");
  await expect(rows.filter({ has: page.getByRole("cell", { name: "1", exact: true }) })).toContainText("4.721");
  await expect(rows.last()).toContainText("10.37");

  await dialog.getByTestId("button-balance-space-save").click();
  await expect(dialog.getByTestId("balance-space-editor")).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("balance-space-label-tankspace")).toContainText("over 4 h");
});
