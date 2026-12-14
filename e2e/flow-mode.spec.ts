import { expect, test } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";

// A diagram marked as a flow diagram in its settings gets flow mode and flow
// checks. Flow mode plays a model's behaviour: it follows flows between
// Behaviors (here with a passenger handed over as an object flow), takes each
// Behavior's duration, and fades relationships between Objects (#62, part).

const duration = (value: string) => ({ id: "duration", name: "duration", type: "number", value, unit: "min" });

test("flow mode plays a journey with an object flow and durations", async ({ page, request }) => {
  const metamodel = await createProjectWithViews(request, {
    name: "Metro behaviour types",
    projectType: "metamodel",
    views: [
      {
        name: "Types",
        nodes: [
          { id: "step", type: "actiondef", position: { x: 0, y: 0 }, data: { label: "Journey step", type: "Behavior", attributes: [duration("")] } },
          { id: "thing", type: "partdef", position: { x: 300, y: 0 }, data: { label: "Thing", type: "Object", attributes: [] } },
        ],
        edges: [],
      },
    ],
  });
  const { project: meta, firstViewId: metaViewId } = await metamodel.json();
  const types = (await (await request.get(`/api/views/${metaViewId}/flow`)).json()).nodes as Array<{ id: string; data: { label: string } }>;
  const typeId = (label: string) => `mm:${meta.id}:${types.find((type) => type.data.label === label)!.id}`;
  const step = (id: string, minutes: string, x: number, y = 100) => ({
    id,
    type: "part",
    position: { x, y },
    data: { label: id, type: "Journey step", typeId: typeId("Journey step"), attributes: [duration(minutes)] },
  });
  const thing = (id: string, x: number, y: number) => ({
    id,
    type: "part",
    position: { x, y },
    data: { label: id, type: "Thing", typeId: typeId("Thing"), attributes: [] },
  });
  const link = (id: string, source: string, target: string, label: string) => ({
    id,
    source,
    target,
    edgeType: "association",
    data: { label, edgeType: "association" },
  });

  const model = await createProjectWithViews(request, {
    name: "Metro journey",
    projectType: "instance",
    referencedMetamodels: [meta.id],
    views: [
      {
        name: "Journey",
        nodes: [
          step("Ride M3", "7.5", 0),
          thing("Passenger", 320, 100),
          step("Ride M4", "4", 640),
          thing("Line M3", 0, 400),
          thing("Osterport", 320, 400),
          step("Buy ticket", "", 640, 400),
        ],
        edges: [
          link("r-p", "Ride M3", "Passenger", "carries"),
          link("p-r", "Passenger", "Ride M4", "carries"),
          link("l-s", "Line M3", "Osterport", "serves"),
        ],
      },
    ],
  });
  const { project, firstViewId } = await model.json();

  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await expect(page.locator(".react-flow__node")).toHaveCount(6);
  // An ordinary diagram has no flow mode.
  await expect(page.getByTestId("button-flow-mode")).toHaveCount(0);

  // Marked as a flow diagram in its settings.
  await page.getByRole("tab", { name: "Diagrams" }).click();
  await page.getByTestId(`button-configure-view-${firstViewId}`).click({ force: true });
  await page.getByTestId("switch-view-flow").click();
  await page.getByTestId("button-save-view-changes").click();
  await expect(page.getByTestId("button-flow-mode")).toBeVisible();

  // Validate checks it as a flow: the step that no flow reaches is reported.
  await page.getByTestId("button-toolbar-validate").click();
  await expect(page.getByText('"Buy ticket" is not part of the flow', { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Close validation issues" }).click();

  await page.getByTestId("button-flow-mode").click();
  await expect(page.getByRole("button", { name: "Mark Start", exact: true })).toBeVisible();

  // Objects off the flow and the relationship between them fade.
  await expect(page.locator(".react-flow__node.flow-dim")).toHaveCount(3);
  await expect(page.locator(".react-flow__edge.flow-dim")).toHaveCount(1);

  await page.locator(".react-flow__node", { hasText: "Ride M3" }).click();
  await page.getByRole("button", { name: "Mark Start", exact: true }).click();
  await page.locator(".react-flow__node", { hasText: "Ride M4" }).click();
  await page.getByRole("button", { name: "Mark End", exact: true }).click();

  const forward = page.getByRole("button", { name: "Step Forward", exact: true });
  await forward.click();
  await expect(page.getByTestId("flow-current-time")).toHaveText("0");
  await forward.click();
  await expect(page.getByTestId("flow-current-time")).toHaveText("7.5");
  await expect(page.locator(".react-flow__node", { hasText: "Ride M4" }).getByTestId("element-flow-time")).toHaveText("t = 7.5");
  await forward.click();
  await expect(page.getByTestId("flow-current-time")).toHaveText("11.5");
  await expect(page.getByTestId("flow-end-time")).toContainText("11.5");
  await expect(page.getByTestId("flow-status-card")).toContainText("Flow completed");
  await expect(forward).toBeDisabled();

  await page.getByTestId("button-toolbar-build-mode").click();
  await expect(page.getByTestId("button-flow-mode")).toBeVisible();
  await expect(page.locator(".react-flow__node.flow-dim")).toHaveCount(0);
});
