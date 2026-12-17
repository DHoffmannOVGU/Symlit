import { expect, test, type Page } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";
import { card, openRelationship, saveDiagram, saveRelationship } from "./support/tutorial";

// The relationship panel: how a relationship looks (colour, line style, arrow
// heads, path type, thickness, animation), its Delete button, and its details
// (multiplicity, description, variability, role names, the attributes its
// metamodel relationship defines). Each change is checked on the drawn line and
// in what was saved, and again after a reload.

type SavedEdge = { id: string; source: string; target: string; edgeType: string; data: Record<string, unknown> };

const line = (page: Page) => page.locator(".react-flow__edge .react-flow__edge-path").first();

async function pickOption(page: Page, trigger: string, option: string) {
  await page.getByTestId(trigger).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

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

test("how a relationship looks is set in its panel, drawn, saved and kept after a reload", async ({ page, request }) => {
  const created = await createProjectWithViews(request, {
    name: "Relationship style",
    projectType: "instance",
    views: [
      {
        name: "Main",
        // Not level with each other, so a stepped path differs from a straight one.
        nodes: [
          { id: "pump", type: "part", position: { x: 0, y: 0 }, data: { label: "Pump", type: "Object", attributes: [] } },
          { id: "tank", type: "part", position: { x: 500, y: 300 }, data: { label: "Tank", type: "Object", attributes: [] } },
        ],
        edges: [
          {
            id: "feeds",
            source: "pump",
            target: "tank",
            edgeType: "association",
            sourceHandle: "right",
            targetHandle: "left",
            data: { edgeType: "association", label: "feeds" },
          },
        ],
      },
    ],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await expect(card(page, "Pump")).toBeVisible();

  const before = await drawn(page);
  // The defaults: a straight, solid line, an arrow head at the end only, not animated.
  expect(before.d).toMatch(/^M[^A-Z]*L[^A-Z]*$/);
  expect(before.dash).toBe("");
  expect(before.markerStart).toBeNull();
  expect(before.markerEnd).not.toBeNull();
  expect(before.animated).toBe(0);

  await openRelationship(page);
  const panel = page.getByTestId("edge-attribute-panel");
  await panel.getByRole("tab", { name: "Styling" }).click();
  // Thicker by three steps (2 px to 5 px), with the keyboard on the slider.
  await panel.getByTestId("slider-edge-stroke-width").getByRole("slider").focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
  await expect(panel.getByText("5px")).toBeVisible();
  await pickOption(page, "select-edge-style", "Dashed");
  await pickOption(page, "select-edge-source-arrow", "Arrow (Open)");
  await pickOption(page, "select-edge-target-arrow", "None");
  await pickOption(page, "select-edge-path-type", "Smooth Step");
  await panel.getByTestId("checkbox-edge-animated").check();
  await panel.getByTestId("button-edge-color-destructive").click();
  await saveRelationship(page);

  const expectStyled = async () => {
    await expect.poll(async () => (await drawn(page)).dash).toBe("5, 5");
    const after = await drawn(page);
    expect(after.stroke).toBe("rgb(239, 68, 68)");
    expect(after.strokeWidth).toBe("5");
    expect(after.markerStart).not.toBeNull();
    expect(after.markerEnd).toBeNull();
    // A stepped path has corners: more than one straight piece.
    expect(after.d).not.toMatch(/^M[^A-Z]*L[^A-Z]*$/);
    expect(after.animated).toBe(1);
  };
  await expectStyled();

  await saveDiagram(page);
  const saved: SavedEdge = (await (await request.get(`/api/views/${firstViewId}/flow`)).json()).edges[0];
  expect(saved.data).toMatchObject({
    strokeColor: "#ef4444",
    strokeWidth: 5,
    lineStyle: "dashed",
    sourceArrow: "arrow",
    targetArrow: "none",
    pathType: "smoothstep",
    animated: true,
    label: "feeds",
  });

  // Drawn the same after a reload, from what was saved.
  await page.reload();
  await expect(card(page, "Pump")).toBeVisible();
  await expectStyled();
  // The panel shows the saved choices.
  await openRelationship(page);
  await panel.getByRole("tab", { name: "Styling" }).click();
  await expect(panel.getByTestId("select-edge-style")).toHaveText("Dashed");
  await expect(panel.getByTestId("select-edge-path-type")).toHaveText("Smooth Step");
  await expect(panel.getByTestId("checkbox-edge-animated")).toBeChecked();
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
