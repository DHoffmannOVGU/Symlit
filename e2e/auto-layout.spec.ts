import { expect, test } from "@playwright/test";
import { autoLayout } from "./support/auto-layout";

// Auto layout lays out the open diagram through the server. The server keeps room for what a
// line shows, so it has to be told all of it: a quantity (#49) is an attribute of the relationship.

test("Auto layout is told a relationship's quantity and draws the line it answers", async ({ page, request }) => {
  const project = await (
    await request.post("/api/projects", { data: { name: "Auto layout", projectType: "metamodel" } })
  ).json();
  const view = await (await request.post(`/api/projects/${project.id}/views`, { data: { name: "Types" } })).json();
  const id = (name: string) => `${name}-${project.id}`;
  await request.post(`/api/views/${view.id}/sync`, {
    data: {
      nodes: ["farm", "turbine"].map((name, index) => ({
        id: id(name),
        type: "partdef",
        position: { x: index * 400, y: index * 90 },
        data: { label: name, attributes: [] },
      })),
      edges: [
        {
          id: id("has"),
          source: id("farm"),
          target: id("turbine"),
          edgeType: "composition",
          data: {
            label: "consists of",
            edgeType: "composition",
            attributes: [{ id: "q", name: "quantity", type: "number", value: "165", unit: "", description: "" }],
          },
        },
      ],
    },
  });
  await page.goto(`/project/${project.id}/view/${view.id}`);
  await expect(page.getByTestId("edge-quantity")).toHaveText("×165");

  const layoutRequest = page.waitForRequest((sent) => sent.url().endsWith(`/api/views/${view.id}/layout`));
  await autoLayout(page);
  const sent = await layoutRequest;
  const [edge] = sent.postDataJSON().preview.edges;
  expect(edge.data).toMatchObject({
    edgeType: "composition",
    label: "consists of",
    attributes: [{ name: "quantity", value: "165" }],
  });

  // The answer is drawn, and saved with the diagram.
  const answer = (await (await sent.response())!.json()).edges[0];
  await page.keyboard.press("ControlOrMeta+s");
  await expect
    .poll(async () => {
      const [saved] = (await (await request.get(`/api/views/${view.id}/flow`)).json()).edges;
      return { sourceHandle: saved.sourceHandle, targetHandle: saved.targetHandle, route: saved.data.route };
    })
    .toEqual({ sourceHandle: answer.sourceHandle, targetHandle: answer.targetHandle, route: answer.route });
  await expect(page.getByTestId("edge-quantity")).toHaveText("×165");
});

test("there is one layout button, it shows that it works, and a failure leaves the diagram alone", async ({ page, request }) => {
  const project = await (
    await request.post("/api/projects", { data: { name: "One layout button", projectType: "metamodel" } })
  ).json();
  const view = await (await request.post(`/api/projects/${project.id}/views`, { data: { name: "Types" } })).json();
  const id = (index: number) => `type-${index}-${project.id}`;
  // A chain drawn from left to right: its elements used to end up in one long row.
  await request.post(`/api/views/${view.id}/sync`, {
    data: {
      nodes: [0, 1, 2, 3, 4, 5, 6].map((index) => ({
        id: id(index),
        type: "partdef",
        position: { x: index * 260, y: (index % 3) * 160 },
        data: { label: `Type ${index}`, attributes: [] },
      })),
      edges: [1, 2, 3, 4, 5, 6].map((index) => ({
        id: `edge-${index}-${project.id}`,
        source: id(Math.floor((index - 1) / 2)),
        target: id(index),
        edgeType: "association",
        sourceHandle: "right",
        targetHandle: "left",
      })),
    },
  });
  await page.goto(`/project/${project.id}/view/${view.id}`);
  const cards = page.locator(".react-flow__node");
  await expect(cards).toHaveCount(7);
  await expect(page.getByRole("button", { name: /layout/i })).toHaveCount(1);
  const places = () => cards.evaluateAll((all) => all.map((card) => (card as HTMLElement).style.transform));
  const before = await places();
  const button = page.getByTestId("button-toolbar-auto-layout");

  // The server does not answer: the button is busy until then, and the diagram stays as it is.
  let fail = () => {};
  const held = new Promise<void>((resolve) => (fail = resolve));
  await page.route("**/api/views/*/layout", async (route) => {
    await held;
    await route.abort();
  });
  await button.click();
  await expect(button).toHaveAttribute("aria-busy", "true");
  fail();
  await expect(page.getByText("Auto layout did not work", { exact: true })).toBeVisible();
  await expect(button).not.toHaveAttribute("aria-busy", "true");
  expect(await places()).toEqual(before);
  await expect(page.getByTestId("diagram-save-status")).toHaveText("All changes saved");

  await page.unroute("**/api/views/*/layout");
  await autoLayout(page);
  const rows = (await places()).map((place) => place.match(/, (-?[\d.]+)px\)/)![1]);
  expect(new Set(rows).size).toBeGreaterThan(1);
});
