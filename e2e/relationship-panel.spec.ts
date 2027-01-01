import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";
import { card, openRelationship, saveDiagram, saveRelationship } from "./support/tutorial";

// The relationship panel: how a relationship looks (colour, thickness, and what
// it holds from before that is no longer offered), its Delete button, its
// details in a metamodel (multiplicity, description, variability, role names),
// and in a model which of the metamodel's relationships it is. Each change is checked on the drawn line and
// in what was saved, and again after a reload.

type SavedEdge = { id: string; source: string; target: string; edgeType: string; data: Record<string, unknown> };

const line = (page: Page) => page.locator(".react-flow__edge .react-flow__edge-path").first();

async function pickOption(page: Page, trigger: string, option: string) {
  await page.getByTestId(trigger).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

const RED = "rgb(239, 68, 68)";

/** What the drawn line looks like. */
const drawn = (page: Page) =>
  line(page).evaluate((path) => {
    const style = (path as SVGPathElement).style;
    return {
      stroke: style.stroke,
      strokeWidth: style.strokeWidth,
      dash: style.strokeDasharray,
      markerStart: path.getAttribute("marker-start"),
      markerEnd: path.getAttribute("marker-end"),
      d: path.getAttribute("d") ?? "",
      animated: path.closest(".react-flow__edge")!.querySelectorAll(".animate-edge-flow").length,
    };
  });

/** A model without a metamodel: one line from Pump to Tank. */
async function pumpAndTank(page: Page, request: APIRequestContext, data: Record<string, unknown>) {
  const created = await createProjectWithViews(request, {
    name: "Relationship style",
    projectType: "instance",
    views: [
      {
        name: "Main",
        nodes: [
          { id: "pump", type: "part", position: { x: 0, y: 0 }, data: { label: "Pump", type: "Object", attributes: [] } },
          { id: "tank", type: "part", position: { x: 500, y: 0 }, data: { label: "Tank", type: "Object", attributes: [] } },
        ],
        edges: [
          { id: "feeds", source: "pump", target: "tank", edgeType: "association", sourceHandle: "right", targetHandle: "left", data: { edgeType: "association", label: "feeds", ...data } },
        ],
      },
    ],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await expect(card(page, "Pump")).toBeVisible();
  const saved = async (): Promise<SavedEdge> => (await (await request.get(`/api/views/${firstViewId}/flow`)).json()).edges[0];
  return { saved };
}

test("colour and thickness are set in the panel, drawn, saved, kept after a reload and taken back", async ({ page, request }) => {
  const { saved } = await pumpAndTank(page, request, {});
  const before = await drawn(page);
  const panel = page.getByTestId("edge-attribute-panel");

  // A label alone leaves the line as it was (#519).
  await openRelationship(page);
  await expect(panel.getByRole("tab")).toHaveText(["Content", "Styling"]);
  await panel.getByTestId("input-edge-label").fill("fills");
  await saveRelationship(page);
  await page.locator(".react-flow__pane").click({ position: { x: 5, y: 300 } });
  await expect.poll(async () => (await drawn(page)).stroke).toBe(before.stroke);

  await openRelationship(page);
  await panel.getByRole("tab", { name: "Styling" }).click();
  // Thicker by three steps (2 px to 5 px), with the keyboard on the slider.
  await panel.getByTestId("slider-edge-stroke-width").getByRole("slider").focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
  await expect(panel.getByTestId("text-edge-width")).toHaveText("5px");
  await panel.getByTestId("button-edge-color-destructive").click();
  await saveRelationship(page);
  const expectStyled = async () => {
    await expect.poll(async () => (await drawn(page)).stroke).toBe(RED);
    expect((await drawn(page)).strokeWidth).toBe("5");
  };
  await expectStyled();
  await saveDiagram(page);
  expect((await saved()).data).toMatchObject({ strokeColor: "#ef4444", strokeWidth: 5, label: "fills" });
  await page.reload();
  await expect(card(page, "Pump")).toBeVisible();
  await expectStyled();

  await openRelationship(page);
  await panel.getByRole("tab", { name: "Styling" }).click();
  await panel.getByTestId("button-edge-color-default").click();
  await panel.getByTestId("button-edge-width-default").click();
  await saveRelationship(page);
  await saveDiagram(page);
  const { data } = await saved();
  expect(data.strokeColor).toBeUndefined();
  expect(data.strokeWidth).toBeUndefined();
});

test("a line keeps the settings that are no longer offered until they are removed", async ({ page, request }) => {
  const { saved } = await pumpAndTank(page, request, { lineStyle: "dashed", sourceArrow: "arrow", animated: true, multiplicity: "1..*" });
  await expect.poll(async () => (await drawn(page)).dash).toBe("5, 5");
  expect((await drawn(page)).animated).toBe(1);
  const panel = page.getByTestId("edge-attribute-panel");
  const notice = panel.getByTestId("relationship-retired-settings");

  // Another edit leaves them alone.
  await openRelationship(page);
  await expect(notice).toContainText("multiplicity 1..*, dashed line, other arrow heads, animated");
  await panel.getByTestId("input-edge-description").fill("Through the main pipe");
  await saveRelationship(page);
  await saveDiagram(page);
  expect((await saved()).data).toMatchObject({ lineStyle: "dashed", sourceArrow: "arrow", animated: true, multiplicity: "1..*" });

  await openRelationship(page);
  await panel.getByTestId("button-drop-retired-settings").click();
  await expect(notice).toHaveCount(0);
  await saveRelationship(page);
  await expect.poll(async () => (await drawn(page)).dash).toBe("");
  const after = await drawn(page);
  expect(after.markerStart).toBeNull();
  expect(after.markerEnd).not.toBeNull();
  expect(after.animated).toBe(0);
  await saveDiagram(page);
  const { data } = await saved();
  expect(data).toMatchObject({ lineStyle: "solid", sourceArrow: "none", description: "Through the main pipe" });
  expect(data.multiplicity).toBeUndefined();
});

test("in a model, the panel chooses among the metamodel's relationships, and the line looks as that one does", async ({ page, request }) => {
  const type = (id: string, label: string, x: number) => ({ id, type: "partdef", position: { x, y: 0 }, data: { label, type: "Object" } });
  const metamodel = await createProjectWithViews(request, {
    name: "Pipes",
    projectType: "metamodel",
    views: [
      {
        name: "Types",
        nodes: [type("pump", "Pump", 0), type("tank", "Tank", 500)],
        edges: [
          { id: "fills", source: "pump", target: "tank", edgeType: "association", sourceHandle: "right", targetHandle: "left", data: { edgeType: "association", label: "fills", strokeColor: "#ef4444", strokeWidth: 4 } },
          {
            id: "drains",
            source: "pump",
            target: "tank",
            edgeType: "dependency",
            sourceHandle: "bottom",
            targetHandle: "bottom",
            data: { edgeType: "dependency", label: "drains", attributes: [{ id: "rate", name: "rate", type: "number", value: "7", unit: "L/s" }] },
          },
        ],
      },
    ],
  });
  const { project: meta, firstViewId: metaViewId } = await metamodel.json();
  const types = await (await request.get(`/api/views/${metaViewId}/flow`)).json();
  const typeId = (label: string) => `mm:${meta.id}:${types.nodes.find((node: { data: { label: string } }) => node.data.label === label).id}`;
  const relationId = (label: string) => types.edges.find((edge: SavedEdge) => edge.data.label === label).id;
  const element = (id: string, label: string, of: string, x: number) => ({ id, type: "part", position: { x, y: 0 }, data: { label, type: of, typeId: typeId(of), attributes: [] } });
  const model = await createProjectWithViews(request, {
    name: "Plant",
    projectType: "instance",
    referencedMetamodels: [meta.id],
    views: [
      {
        name: "Plant",
        nodes: [element("p1", "P1", "Pump", 0), element("t1", "T1", "Tank", 500)],
        edges: [
          // Grey and 2 px as every Apply stored them before: nobody's choice.
          { id: "line", source: "p1", target: "t1", edgeType: "association", sourceHandle: "right", targetHandle: "left", data: { edgeType: "association", label: "fills", relationId: relationId("fills"), strokeColor: "#94a3b8", strokeWidth: 2 } },
        ],
      },
    ],
  });
  const { project, firstViewId } = await model.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await expect(card(page, "P1")).toBeVisible();
  await expect.poll(async () => (await drawn(page)).stroke).toBe(RED);
  expect((await drawn(page)).strokeWidth).toBe("4");
  // Drawn only: opening the model changes nothing in it.
  await expect(page.getByTestId("diagram-save-status")).toHaveText("All changes saved");

  await openRelationship(page);
  const panel = page.getByTestId("edge-attribute-panel");
  await expect(panel.getByTestId("select-edge-relation")).toHaveText("fills");
  await expect(panel.getByTestId("toggle-edge-type")).toHaveCount(0);
  await expect(panel.getByRole("tab")).toHaveText(["Content", "Styling"]);

  // A name the metamodel does not have is none of its relationships; one it has is that relationship.
  await panel.getByTestId("input-edge-label").fill("empties");
  await expect(panel.getByTestId("text-edge-relation")).toContainText("none of the relationships");
  await panel.getByTestId("input-edge-label").fill("drains");
  await expect(panel.getByTestId("select-edge-relation")).toHaveText("drains");
  await panel.getByTestId("input-edge-label").fill("fills");

  await pickOption(page, "select-edge-relation", "drains");
  await expect(panel.getByTestId("input-edge-label")).toHaveValue("drains");
  await saveRelationship(page);
  await expect.poll(async () => (await drawn(page)).dash).toBe("5, 5");
  expect((await drawn(page)).stroke).not.toBe(RED);
  await expect(page.getByTitle("Edit relationship", { exact: true })).toBeVisible();
  await expect(page.getByTitle("Switch the kind of relationship")).toHaveCount(0);

  await saveDiagram(page);
  const saved: SavedEdge = (await (await request.get(`/api/views/${firstViewId}/flow`)).json()).edges[0];
  expect(saved.edgeType).toBe("dependency");
  expect(saved.data).toMatchObject({ label: "drains", relationId: relationId("drains"), attributes: [{ name: "rate", value: "7", unit: "L/s" }] });
  expect(saved.data.strokeColor).toBeUndefined();

  await page.getByTestId("button-toolbar-validate").click();
  await expect(page.getByText("No issues in this diagram").first()).toBeVisible();
  // In the table its kind is shown, not chosen.
  await page.getByTestId("button-toolbar-table").click();
  await expect(page.getByTestId("relationship-kind-fixed")).toHaveText("Dependency");
});

test("Delete in the relationship panel removes the relationship and keeps its elements", async ({ page, request }) => {
  const created = await createProjectWithViews(request, {
    name: "Relationship delete",
    projectType: "instance",
    views: [
      {
        name: "Main",
        nodes: [
          { id: "pump", type: "part", position: { x: 0, y: 0 }, data: { label: "Pump", type: "Object", attributes: [] } },
          { id: "tank", type: "part", position: { x: 500, y: 0 }, data: { label: "Tank", type: "Object", attributes: [] } },
          { id: "valve", type: "part", position: { x: 500, y: 300 }, data: { label: "Valve", type: "Object", attributes: [] } },
        ],
        edges: [
          { id: "feeds", source: "pump", target: "tank", edgeType: "association", sourceHandle: "right", targetHandle: "left", data: { edgeType: "association", label: "feeds" } },
          { id: "controls", source: "valve", target: "pump", edgeType: "association", sourceHandle: "left", targetHandle: "bottom", data: { edgeType: "association", label: "controls" } },
        ],
      },
    ],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await expect(page.locator(".react-flow__edge")).toHaveCount(2);

  // The "feeds" line.
  const index = await page
    .locator(".react-flow__edge")
    .evaluateAll((edges) => edges.findIndex((edge) => edge.getAttribute("data-id")?.startsWith("feeds")));
  await openRelationship(page, index);
  const panel = page.getByTestId("edge-attribute-panel");
  await expect(panel.getByTestId("input-edge-label")).toHaveValue("feeds");
  await panel.getByTestId("button-delete-edge").click();
  // It asks first, naming the relationship; Cancel keeps it.
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("feeds");
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator(".react-flow__edge")).toHaveCount(2);
  await panel.getByTestId("button-delete-edge").click();
  await confirm.getByRole("button", { name: "Delete" }).click();

  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
  await saveDiagram(page);
  const flow = await (await request.get(`/api/views/${firstViewId}/flow`)).json();
  expect(flow.edges.map((edge: SavedEdge) => edge.data.label)).toEqual(["controls"]);
  expect(flow.nodes).toHaveLength(3);
});

test("multiplicity, description, variability and role names are saved; the multiplicity shows on the line", async ({ page, request }) => {
  const created = await createProjectWithViews(request, {
    name: "Relationship details",
    projectType: "metamodel",
    views: [
      {
        name: "Types",
        nodes: [
          { id: "car", type: "partdef", position: { x: 0, y: 0 }, data: { label: "Car", type: "Object", attributes: [] } },
          { id: "wheel", type: "partdef", position: { x: 500, y: 0 }, data: { label: "Wheel", type: "Object", attributes: [] } },
        ],
        edges: [
          { id: "has", source: "car", target: "wheel", edgeType: "composition", sourceHandle: "right", targetHandle: "left", data: { edgeType: "composition", label: "has" } },
        ],
      },
    ],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await expect(card(page, "Car")).toBeVisible();
  const labelOnLine = page.locator(".react-flow__edgelabel-renderer");
  await expect(labelOnLine).not.toContainText("3..4");

  await openRelationship(page);
  const panel = page.getByTestId("edge-attribute-panel");
  await panel.getByTestId("input-edge-description").fill("A car is built with its wheels");
  await panel.getByRole("tab", { name: "Multiplicity" }).click();
  await panel.getByTestId("input-edge-multiplicity").fill("3..4");
  await panel.getByTestId("input-edge-source-role").fill("car");
  await panel.getByTestId("input-edge-target-role").fill("wheels");
  await panel.getByTestId("toggle-edge-variability").getByRole("radio", { name: "Mandatory" }).click();
  await saveRelationship(page);
  await expect(labelOnLine).toContainText("3..4");
  await saveDiagram(page);

  const edge = async (): Promise<SavedEdge> => (await (await request.get(`/api/views/${firstViewId}/flow`)).json()).edges[0];
  expect((await edge()).data).toMatchObject({
    description: "A car is built with its wheels",
    multiplicity: "3..4",
    sourceRole: "car",
    targetRole: "wheels",
    variability: "mandatory",
  });

  // Variability belongs to a whole and its parts: it goes when the relationship becomes an association.
  await openRelationship(page);
  await panel.getByRole("tab", { name: "Multiplicity" }).click();
  await expect(panel.getByTestId("toggle-edge-variability").getByRole("radio", { name: "Mandatory" })).toHaveAttribute("data-state", "on");
  await panel.getByRole("tab", { name: "Content" }).click();
  await panel.getByTestId("toggle-edge-type").getByRole("radio", { name: /association/i }).click();
  await panel.getByRole("tab", { name: "Multiplicity" }).click();
  await expect(panel.getByTestId("toggle-edge-variability")).toHaveCount(0);
  await saveRelationship(page);
  await saveDiagram(page);
  const association = await edge();
  expect(association.edgeType).toBe("association");
  expect(association.data.variability).toBeUndefined();
  expect(association.data.multiplicity).toBe("3..4");

  // Emptied fields are removed, not saved as empty text.
  await openRelationship(page);
  await panel.getByTestId("input-edge-description").fill("   ");
  await panel.getByRole("tab", { name: "Multiplicity" }).click();
  await panel.getByTestId("input-edge-multiplicity").fill("  ");
  await saveRelationship(page);
  await expect(labelOnLine).not.toContainText("3..4");
  await saveDiagram(page);
  const emptied = await edge();
  expect(emptied.data.description).toBeUndefined();
  expect(emptied.data.multiplicity).toBeUndefined();
});

test("a model relationship lacking attributes its metamodel relationship defines offers to add them", async ({ page, request }) => {
  const metamodel = await createProjectWithViews(request, {
    name: "Pipes",
    projectType: "metamodel",
    views: [
      {
        name: "Types",
        nodes: [
          { id: "pump", type: "partdef", position: { x: 0, y: 0 }, data: { label: "Pump", type: "Object" } },
          { id: "tank", type: "partdef", position: { x: 500, y: 0 }, data: { label: "Tank", type: "Object" } },
        ],
        edges: [
          {
            id: "pipe",
            source: "pump",
            target: "tank",
            edgeType: "association",
            sourceHandle: "right",
            targetHandle: "left",
            data: {
              edgeType: "association",
              label: "pipe to",
              attributes: [
                { id: "length", name: "length", type: "number", value: "10", unit: "m" },
                { id: "diameter", name: "diameter", type: "number", value: "50", unit: "mm" },
              ],
            },
          },
        ],
      },
    ],
  });
  const { project: meta, firstViewId: metaViewId } = await metamodel.json();
  const types = await (await request.get(`/api/views/${metaViewId}/flow`)).json();
  const typeId = (label: string) => `mm:${meta.id}:${types.nodes.find((node: { data: { label: string } }) => node.data.label === label).id}`;
  const relationId = types.edges[0].id;

  const model = await createProjectWithViews(request, {
    name: "Plant",
    projectType: "instance",
    referencedMetamodels: [meta.id],
    views: [
      {
        name: "Plant",
        nodes: [
          { id: "p1", type: "part", position: { x: 0, y: 0 }, data: { label: "P1", type: "Pump", typeId: typeId("Pump"), attributes: [] } },
          { id: "t1", type: "part", position: { x: 500, y: 0 }, data: { label: "T1", type: "Tank", typeId: typeId("Tank"), attributes: [] } },
        ],
        // Drawn before the metamodel relationship had attributes: it has the length (by name) but no diameter.
        edges: [
          {
            id: "p1-t1",
            source: "p1",
            target: "t1",
            edgeType: "association",
            sourceHandle: "right",
            targetHandle: "left",
            data: {
              edgeType: "association",
              label: "pipe to",
              relationId,
              attributes: [{ id: "own-length", name: "Length", type: "number", value: "42", unit: "m" }],
            },
          },
        ],
      },
    ],
  });
  const { project, firstViewId } = await model.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await expect(card(page, "P1")).toBeVisible();

  await openRelationship(page);
  const panel = page.getByTestId("edge-attribute-panel");
  const notice = panel.getByTestId("attributes-missing-from-relation");
  // Only the one it lacks: "Length" counts as length.
  await expect(notice).toContainText('"pipe to" defines an attribute this relationship does not have: diameter.');
  await notice.getByTestId("button-add-missing-relation-attributes").click();
  await expect(notice).toHaveCount(0);
  await saveRelationship(page);
  await saveDiagram(page);

  const saved: SavedEdge = (await (await request.get(`/api/views/${firstViewId}/flow`)).json()).edges[0];
  const attributes = saved.data.attributes as Array<{ name: string; value: string; unit: string }>;
  expect(attributes.map((attr) => [attr.name, attr.value, attr.unit])).toEqual([
    // Its own value is kept; the added one comes with the metamodel's default.
    ["Length", "42", "m"],
    ["diameter", "50", "mm"],
  ]);

  // With nothing missing, no offer.
  await openRelationship(page);
  await expect(panel.getByTestId("attributes-missing-from-relation")).toHaveCount(0);
});

test("a metamodel gives a relationship its line, ends and no name; models draw it so and show the name on pointing at it", async ({ page, request }) => {
  const type = (id: string, label: string, x: number) => ({ id, type: "partdef", position: { x, y: 0 }, data: { label, type: "Object" } });
  const ends = { sourceHandle: "right", targetHandle: "left", edgeType: "association" };
  const metamodel = await createProjectWithViews(request, {
    name: "Messages",
    projectType: "metamodel",
    views: [{ name: "Types", nodes: [type("a", "Pool", 0), type("b", "Partner", 500)], edges: [{ id: "m", source: "a", target: "b", ...ends, data: { edgeType: "association", label: "message" } }] }],
  });
  const { project: meta, firstViewId: metaViewId } = await metamodel.json();
  const flowOf = async (viewId: number) => (await request.get(`/api/views/${viewId}/flow`)).json();
  await page.goto(`/project/${meta.id}/view/${metaViewId}`);
  await expect(card(page, "Pool")).toBeVisible();
  await openRelationship(page);
  const panel = page.getByTestId("edge-attribute-panel");
  await panel.getByRole("tab", { name: "Styling" }).click();
  await expect(panel.getByTestId("choice-line-target-arrow-filled")).toHaveAttribute("data-state", "on");
  await panel.getByTestId("choice-line-style-dashed").click();
  await panel.getByTestId("choice-line-source-circle").click();
  await panel.getByTestId("choice-line-target-triangle").click();
  await panel.getByTestId("switch-line-name").click();
  await saveRelationship(page);
  const notation = { dash: "5, 5", markerStart: "url(#circle-marker)", markerEnd: "url(#generalization-triangle-marker)" };
  await expect.poll(() => drawn(page)).toMatchObject(notation);
  const name = page.locator(".react-flow__edgelabel-renderer").getByText("message", { exact: true });
  await expect(name, "the metamodel itself names it").toBeVisible();
  await saveDiagram(page);

  const types = await flowOf(metaViewId);
  expect(types.edges[0].data.notation).toEqual({ line: "dashed", source: "circle", target: "triangle", hideName: true });
  const typeId = (label: string) => `mm:${meta.id}:${types.nodes.find((node: { data: { label: string } }) => node.data.label === label).id}`;
  const element = (id: string, of: string, x: number) => ({ id, type: "part", position: { x, y: 0 }, data: { label: id, type: of, typeId: typeId(of), attributes: [] } });
  const model = await createProjectWithViews(request, {
    name: "Order",
    projectType: "instance",
    referencedMetamodels: [meta.id],
    views: [
      {
        name: "Order",
        nodes: [element("Shop", "Pool", 0), element("Supplier", "Partner", 500)],
        edges: [{ id: "line", source: "Shop", target: "Supplier", ...ends, data: { edgeType: "association", label: "message", relationId: types.edges[0].id } }],
      },
    ],
  });
  const { project, firstViewId } = await model.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await expect(card(page, "Shop")).toBeVisible();
  await expect.poll(() => drawn(page)).toMatchObject(notation);
  await expect(name).toHaveCount(0);
  await expect(page.getByTestId("diagram-save-status")).toHaveText("All changes saved");
  const middle = (await line(page).boundingBox())!;
  await page.mouse.move(middle.x + middle.width / 2, middle.y + middle.height / 2);
  await expect(name).toBeVisible();
  await page.mouse.move(middle.x + middle.width / 2, middle.y + 200);
  await expect(name).toHaveCount(0);

  // The model's panel offers none of it, and applying there stores none of it.
  await openRelationship(page);
  await expect(panel).toBeVisible();
  await expect(panel.getByTestId("input-edge-label")).toHaveValue("message");
  await panel.getByRole("tab", { name: "Styling" }).click();
  await expect(panel.getByTestId("line-notation")).toHaveCount(0);
  await panel.getByRole("button", { name: "Success" }).click();
  await saveRelationship(page);
  await saveDiagram(page);
  const saved: SavedEdge = (await flowOf(firstViewId)).edges[0];
  expect(saved.data.strokeColor).toBe("#22c55e");
  expect(saved.data.notation).toBeUndefined();
  expect(saved.data.nameHidden).toBeUndefined();
});
