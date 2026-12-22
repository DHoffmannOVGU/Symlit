import { expect, test } from "@playwright/test";

// The wand button lays out the open diagram through the server. The server keeps room for what a
// line shows, so it has to be told all of it: a quantity (#49) is an attribute of the relationship.

test("Magic layout is told a relationship's quantity and draws the line it answers", async ({ page, request }) => {
  const project = await (
    await request.post("/api/projects", { data: { name: "Magic layout", projectType: "metamodel" } })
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
  await page.getByTestId("button-toolbar-magic-layout").click();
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
