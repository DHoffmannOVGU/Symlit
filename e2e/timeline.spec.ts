import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

// The modeling timeline along the bottom of a project: steps, the marker that
// looks back and restores, and the session and domain groups over the steps.

type Seeded = Awaited<ReturnType<typeof seed>>;

/**
 * A project with one diagram and a small history:
 * 1 created the diagram, 2 added Frame, 3 added Motor, 4 connected them, 5 added Jaw.
 */
async function seed(request: APIRequestContext, name: string) {
  const project = await (await request.post("/api/projects", { data: { name, projectType: "instance" } })).json();
  const view = await (await request.post(`/api/projects/${project.id}/views`, { data: { name: "Concept" } })).json();
  const id = (local: string) => `${local}-${project.id}`;
  const element = (local: string, label: string, x: number) => ({
    id: id(local),
    type: "part",
    position: { x, y: 100 },
    data: { label, type: "Object", attributes: [] },
  });
  const frame = element("frame", "Frame", 100);
  const motor = element("motor", "Motor", 450);
  const jaw = element("jaw", "Jaw", 800);
  const link = { id: id("fm"), source: frame.id, target: motor.id, edgeType: "association", sourceHandle: "right", targetHandle: "left" };
  const save = async (nodes: unknown[], edges: unknown[]) => {
    const response = await request.post(`/api/views/${view.id}/sync`, { data: { nodes, edges } });
    expect(response.ok(), await response.text()).toBe(true);
  };
  await save([frame, motor], [link]);
  await save([frame, motor, jaw], [link]);
  return { project, view, frame, motor, jaw, link, save, element };
}

const timelineOf = async (request: APIRequestContext, projectId: number) =>
  (await (await request.get(`/api/projects/${projectId}/timeline`)).json()) as {
    steps: Array<{ id: number; title: string; kind: string; sessionId: number; domainId: number | null }>;
    sessions: Array<{ id: number; name: string }>;
    domains: Array<{ id: number; name: string; color: string | null; endedAt: string | null }>;
  };

const storedLabels = async (request: APIRequestContext, viewId: number) =>
  ((await (await request.get(`/api/views/${viewId}/flow`)).json()).nodes as Array<{ data: { label: string } }>)
    .map((node) => node.data.label)
    .sort();

async function open(page: Page, seeded: Seeded) {
  await page.goto(`/project/${seeded.project.id}/view/${seeded.view.id}`);
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
  await expect(page.getByTestId("timeline-step")).toHaveCount(5);
}

const steps = (page: Page) => page.getByTestId("timeline-step");
const preview = (page: Page) => page.getByTestId("timeline-preview");
const editorToolbar = (page: Page) => page.getByTestId("button-toolbar-auto-layout");

test("the timeline lists the project's steps in order, in their session", async ({ page, request }) => {
  const seeded = await seed(request, "Timeline: steps");
  await open(page, seeded);

  await expect(page.getByTestId("timeline-step-count")).toHaveText("5 steps");
  await expect(page.getByTestId("timeline-status")).toContainText("Now");
  const kinds = await steps(page).evaluateAll((buttons) => buttons.map((button) => button.getAttribute("data-step-kind")));
  expect(kinds).toEqual(["diagram-created", "element-added", "element-added", "relationship-added", "element-added"]);
  await expect(steps(page).nth(1)).toHaveAttribute("aria-label", /^2\. Added "Frame" \(Concept\)/);
  await expect(page.getByTestId("timeline-session-group")).toHaveText("Session 1");
  await expect(page.getByTestId("timeline-domain-group")).toHaveCount(0);
  // In the present nothing is rolled back and there is nothing to restore.
  await expect(page.locator('[data-testid="timeline-step"][data-rolled-back="true"]')).toHaveCount(0);
  await expect(page.getByTestId("button-timeline-restore")).toHaveCount(0);
  await expect(page.getByTestId("button-timeline-forward")).toBeDisabled();
  await expect(preview(page)).toHaveCount(0);

  // Hovering a step says what it was.
  await steps(page).nth(3).hover();
  await expect(page.getByTestId("timeline-status")).toContainText('4. Connected "Frame" → "Motor"');
});

test("a saved change appears as a new step without reloading", async ({ page, request }) => {
  const seeded = await seed(request, "Timeline: live");
  await open(page, seeded);

  await page.getByTestId("button-toolbar-auto-layout").click();
  await page.getByTestId("button-save-diagram-header").click();
  await expect(steps(page)).toHaveCount(6);
  await expect(steps(page).last()).toHaveAttribute("data-step-kind", "layout");
  await expect(page.getByTestId("timeline-step-count")).toHaveText("6 steps");
});

test("moving the marker back shows the diagram as it was, read-only, and back to now returns to the editor", async ({ page, request }) => {
  const seeded = await seed(request, "Timeline: look back");
  await open(page, seeded);
  const revision = async () => (await (await request.get(`/api/views/${seeded.view.id}/flow`)).json()).revision as string;
  const revisionBefore = await revision();

  await steps(page).nth(1).click();
  await expect(preview(page)).toBeVisible();
  await expect(page.getByTestId("timeline-preview-banner")).toContainText('The model after step 2: Added "Frame".');
  await expect(preview(page).locator(".react-flow__node")).toHaveCount(1);
  await expect(preview(page).locator(".react-flow__node")).toContainText("Frame");
  await expect(preview(page).locator(".react-flow__edge")).toHaveCount(0);
  // The editor's tools are gone, the later steps are marked as rolled back.
  await expect(editorToolbar(page)).toHaveCount(0);
  await expect(page.locator('[data-testid="timeline-step"][data-rolled-back="true"]')).toHaveCount(3);
  await expect(page.getByTestId("timeline-rolled-back")).toHaveText("3 later steps hidden");
  await expect(steps(page).nth(1)).toHaveAttribute("aria-current", "step");

  // The earlier state cannot be edited: clicking, double-clicking and Delete change nothing.
  const node = preview(page).locator(".react-flow__node");
  const spot = (await node.boundingBox())!;
  const centre = [spot.x + spot.width / 2, spot.y + spot.height / 2] as const;
  await page.mouse.click(...centre);
  await expect(page.getByTestId("element-action-bar")).toHaveCount(0);
  await expect(node).not.toHaveClass(/selected/);
  await page.mouse.dblclick(...centre);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // Dragging does not move it.
  await page.mouse.move(...centre);
  await page.mouse.down();
  await page.mouse.move(centre[0] + 120, centre[1] + 80, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.press("Delete");
  await page.keyboard.press("F2");
  await expect(preview(page).locator(".react-flow__node")).toHaveCount(1);
  await expect(preview(page).locator("input")).toHaveCount(0);

  // One step on: the second element; then the relationship.
  await page.getByTestId("button-timeline-forward").click();
  await expect(preview(page).locator(".react-flow__node")).toHaveCount(2);
  await page.getByTestId("button-timeline-forward").click();
  await expect(preview(page).locator(".react-flow__edge")).toHaveCount(1);
  await expect(page.getByTestId("timeline-rolled-back")).toHaveText("1 later step hidden");

  await page.getByTestId("button-timeline-now").click();
  await expect(preview(page)).toHaveCount(0);
  await expect(editorToolbar(page)).toBeVisible();
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
  // Looking (and clicking and dragging while looking) changed nothing: not a name, not a position.
  expect(await revision()).toBe(revisionBefore);
  await expect(page.getByTestId("diagram-save-status")).toHaveText("All changes saved");
  expect(await storedLabels(request, seeded.view.id)).toEqual(["Frame", "Jaw", "Motor"]);
  expect((await timelineOf(request, seeded.project.id)).steps).toHaveLength(5);
});

test("stepping through the timeline keeps the diagram on screen: a new relationship is added, nothing reloads", async ({ page, request }) => {
  const seeded = await seed(request, "Timeline: no reload");
  await open(page, seeded);
  await steps(page).nth(2).click();
  await expect(preview(page).locator(".react-flow__node")).toHaveCount(2);
  // Tag the canvas and an element: after the step they must be the same ones, not rebuilt.
  await preview(page).locator(".react-flow").evaluate((canvas) => canvas.setAttribute("data-probe", "kept"));
  await preview(page).locator(".react-flow__node").first().evaluate((node) => node.setAttribute("data-probe", "kept"));
  // The loading text must never show while stepping.
  await page.evaluate(() => {
    const seen = { loading: false };
    (window as unknown as { __seen: typeof seen }).__seen = seen;
    new MutationObserver(() => {
      if (document.body.textContent?.includes("Loading the earlier state")) seen.loading = true;
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });

  await page.getByTestId("button-timeline-forward").click();
  await expect(preview(page).locator(".react-flow__edge")).toHaveCount(1);
  await expect(preview(page).locator('.react-flow[data-probe="kept"]')).toHaveCount(1);
  await expect(preview(page).locator('.react-flow__node[data-probe="kept"]')).toHaveCount(1);
  expect(await page.evaluate(() => (window as unknown as { __seen: { loading: boolean } }).__seen.loading)).toBe(false);
});

test("looking back, an element's values and the table show the state of then, calculated values included (#200)", async ({ page, request }) => {
  const seeded = await seed(request, "Timeline: values");
  const crane = (status: string, capacity: string) => ({
    ...seeded.element("crane", "RC 01", 100),
    position: { x: 100, y: 300 },
    data: {
      label: "RC 01",
      type: "Crane",
      attributes: [
        { id: "cap", name: "capacity", type: "number", value: capacity, unit: "t" },
        { id: "twin", name: "twin lift", type: "derived", value: "", unit: "t", formula: "[attr:cap] * 2" },
        { id: "status", name: "status", type: "string", value: status, unit: "" },
      ],
    },
  });
  await seeded.save([seeded.frame, seeded.motor, seeded.jaw, crane("in service", "40")], [seeded.link]);
  await seeded.save([seeded.frame, seeded.motor, seeded.jaw, crane("retired", "65")], [seeded.link]);
  await page.goto(`/project/${seeded.project.id}/view/${seeded.view.id}`);
  await expect(page.locator(".react-flow__node")).toHaveCount(4);
  const all = (await timelineOf(request, seeded.project.id)).steps;
  await steps(page).nth(all.length - 2).click();
  await expect(preview(page).locator(".react-flow__node")).toHaveCount(4);

  // Clicking the crane shows its values as they were, not as they are now.
  await preview(page).locator(".react-flow__node", { hasText: "RC 01" }).click();
  const details = page.getByTestId("timeline-element-details");
  await expect(details).toBeVisible();
  await expect(page.getByTestId("timeline-element-name")).toHaveText("RC 01");
  const values = page.getByTestId("timeline-element-value");
  await expect(values.filter({ hasText: "capacity" })).toContainText("40");
  await expect(values.filter({ hasText: "twin lift" })).toContainText("80");
  await expect(values.filter({ hasText: "status" })).toContainText("in service");
  await expect(details.locator("input, textarea")).toHaveCount(0);
  await page.getByTestId("button-timeline-element-close").click();
  await expect(details).toHaveCount(0);

  // The table lists every element; a row opens the element.
  await page.getByTestId("button-timeline-table").click();
  const table = page.getByTestId("timeline-values-table");
  await expect(table.getByTestId("timeline-values-row")).toHaveCount(4);
  await expect(table.getByTestId("timeline-values-row").filter({ hasText: "RC 01" })).toContainText("80 t");
  await table.getByTestId("timeline-values-row").filter({ hasText: "RC 01" }).click();
  await expect(table).toHaveCount(0);
  await expect(page.getByTestId("timeline-element-name")).toHaveText("RC 01");

  // Now: the newer values, and looking changed nothing.
  await page.getByTestId("button-timeline-now").click();
  await expect(preview(page)).toHaveCount(0);
  const stored = (await (await request.get(`/api/views/${seeded.view.id}/flow`)).json()).nodes as Array<{ data: { label: string; attributes?: Array<{ id: string; value: string }> } }>;
  expect(stored.find((node) => node.data.label === "RC 01")!.data.attributes!.find((attribute) => attribute.id === "status")!.value).toBe("retired");
});

test("the marker moves with the buttons and the keyboard, from before the first step to now", async ({ page, request }) => {
  const seeded = await seed(request, "Timeline: marker");
  await open(page, seeded);

  await page.getByTestId("button-timeline-first").click();
  await expect(page.getByTestId("timeline-status")).toHaveText("Before the first step");
  await expect(page.getByTestId("timeline-preview-missing")).toBeVisible();
  await expect(page.locator('[data-testid="timeline-step"][data-rolled-back="true"]')).toHaveCount(5);
  await expect(page.getByTestId("button-timeline-back")).toBeDisabled();

  await page.getByTestId("timeline-track").focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("timeline-status")).toContainText('1. Created the diagram "Concept"');
  await expect(preview(page).locator(".react-flow__node")).toHaveCount(0);
  await expect(page.getByTestId("timeline-preview-missing")).toHaveCount(0);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(preview(page).locator(".react-flow__node")).toHaveCount(2);
  await page.keyboard.press("ArrowLeft");
  await expect(preview(page).locator(".react-flow__node")).toHaveCount(1);
  await page.keyboard.press("Home");
  await expect(page.getByTestId("timeline-status")).toHaveText("Before the first step");
  await page.keyboard.press("End");
  await expect(preview(page)).toHaveCount(0);
  await expect(editorToolbar(page)).toBeVisible();

  // Arrow right at the last step before now ends in the present; Escape does from anywhere.
  await steps(page).nth(3).click();
  await page.getByTestId("timeline-track").focus();
  await page.keyboard.press("ArrowRight");
  await expect(preview(page)).toHaveCount(0);
  await steps(page).nth(0).click();
  await expect(preview(page)).toBeVisible();
  await page.getByTestId("timeline-track").focus();
  await page.keyboard.press("Escape");
  await expect(preview(page)).toHaveCount(0);
  // Clicking the newest step is the present, not a look back.
  await steps(page).last().click();
  await expect(preview(page)).toHaveCount(0);
});

test("restoring makes the earlier state current, adds a step, and can itself be undone", async ({ page, request }) => {
  const seeded = await seed(request, "Timeline: restore");
  await open(page, seeded);

  await steps(page).nth(2).click();
  await page.getByTestId("button-timeline-restore").click();
  const dialog = page.getByTestId("dialog-timeline-restore");
  await expect(dialog).toContainText('after step 3 (Added "Motor")');
  await expect(dialog).toContainText("The 2 steps after it are undone");

  // Cancelling leaves everything as it is.
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  expect(await storedLabels(request, seeded.view.id)).toEqual(["Frame", "Jaw", "Motor"]);

  await page.getByTestId("button-timeline-restore").click();
  await page.getByTestId("button-timeline-restore-confirm").click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("2 steps were undone. The restore is the newest step, so you can go back.", { exact: true })).toBeVisible();
  // Back in the editor, on the restored diagram.
  await expect(preview(page)).toHaveCount(0);
  await expect(editorToolbar(page)).toBeVisible();
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
  await expect(page.locator(".react-flow__edge")).toHaveCount(0);
  await expect(steps(page)).toHaveCount(6);
  await expect(steps(page).last()).toHaveAttribute("data-step-kind", "restore");
  await expect(page.getByTestId("diagram-save-status")).toHaveText("All changes saved");
  expect(await storedLabels(request, seeded.view.id)).toEqual(["Frame", "Motor"]);

  // The restored diagram can be edited and saved as usual.
  await page.getByTestId("button-toolbar-auto-layout").click();
  await page.getByTestId("button-save-diagram-header").click();
  await expect(page.getByTestId("dialog-save-conflict")).toHaveCount(0);
  await expect(page.getByTestId("diagram-save-status")).toHaveText("All changes saved");

  // Undoing the restore: restore to the step before it.
  await steps(page).nth(4).click();
  await expect(preview(page).locator(".react-flow__node")).toHaveCount(3);
  await page.getByTestId("button-timeline-restore").click();
  await page.getByTestId("button-timeline-restore-confirm").click();
  await expect(preview(page)).toHaveCount(0);
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
  expect(await storedLabels(request, seeded.view.id)).toEqual(["Frame", "Jaw", "Motor"]);
});

test("unsaved changes have to be saved before looking back", async ({ page, request }) => {
  const seeded = await seed(request, "Timeline: unsaved");
  await open(page, seeded);

  await page.getByTestId("button-toolbar-auto-layout").click();
  await expect(page.getByTestId("diagram-save-status")).toHaveText("Unsaved changes");
  await steps(page).nth(1).click();
  await expect(page.getByText("Save your changes first", { exact: true })).toBeVisible();
  await expect(preview(page)).toHaveCount(0);
  await expect(editorToolbar(page)).toBeVisible();
  await expect(page.getByTestId("diagram-save-status")).toHaveText("Unsaved changes");
  await page.getByTestId("button-timeline-back").click();
  await expect(preview(page)).toHaveCount(0);

  await page.getByTestId("button-save-diagram-header").click();
  await expect(page.getByTestId("diagram-save-status")).toHaveText("All changes saved");
  await steps(page).nth(1).click();
  await expect(preview(page)).toBeVisible();
});

test("a diagram that did not exist yet says so, and a step's diagram can be opened from the timeline", async ({ page, request }) => {
  const seeded = await seed(request, "Timeline: two diagrams");
  const second = await (await request.post(`/api/projects/${seeded.project.id}/views`, { data: { name: "Detail" } })).json();
  await request.post(`/api/views/${second.id}/sync`, { data: { nodes: [{ ...seeded.motor, position: { x: 50, y: 50 } }], edges: [] } });

  await page.goto(`/project/${seeded.project.id}/view/${second.id}`);
  await expect(page.locator(".react-flow__node")).toHaveCount(1);
  await expect(steps(page)).toHaveCount(7);

  // Step 2 happened in the first diagram, before this one existed.
  await steps(page).nth(1).click();
  await expect(page.getByTestId("timeline-preview-missing")).toHaveText("This diagram did not exist at this point of the timeline.");
  await page.getByTestId("button-timeline-open-diagram").click();
  await expect(page).toHaveURL(new RegExp(`/view/${seeded.view.id}$`));
  // Still looking back, now at the diagram the step was made in.
  await expect(preview(page).locator(".react-flow__node")).toHaveCount(1);
  await expect(preview(page).locator(".react-flow__node")).toContainText("Frame");
});

test("a deleted diagram is brought back from the project page", async ({ page, request }) => {
  const seeded = await seed(request, "Timeline: deleted diagram");
  expect((await request.delete(`/api/views/${seeded.view.id}`)).status()).toBe(204);

  await page.goto(`/project/${seeded.project.id}`);
  await expect(page.getByText("No diagrams yet")).toBeVisible();
  await expect(steps(page)).toHaveCount(6);
  await expect(steps(page).last()).toHaveAttribute("data-step-kind", "diagram-deleted");

  await steps(page).nth(4).click();
  await page.getByTestId("button-timeline-restore").click();
  await page.getByTestId("button-timeline-restore-confirm").click();
  await expect(page.getByTestId(`card-view-${seeded.view.id}`)).toBeVisible();
  await page.getByTestId(`card-view-${seeded.view.id}`).click();
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
});

test("restoring to before a diagram existed leaves the project page, not a broken editor", async ({ page, request }) => {
  const seeded = await seed(request, "Timeline: back to the start");
  await open(page, seeded);

  await page.getByTestId("timeline-start").click();
  await page.getByTestId("button-timeline-restore").click();
  await expect(page.getByTestId("dialog-timeline-restore")).toContainText("before the first step");
  await page.getByTestId("button-timeline-restore-confirm").click();
  await expect(page).toHaveURL(new RegExp(`/project/${seeded.project.id}$`));
  await expect(page.getByText("No diagrams yet")).toBeVisible();
  await expect(steps(page).last()).toHaveAttribute("data-step-kind", "restore");
});

test("domain phases: start, follow on, begin at an earlier step, rename, recolour, remove", async ({ page, request }) => {
  const seeded = await seed(request, "Timeline: domains");
  await open(page, seeded);
  const domains = page.getByTestId("timeline-domain-group");

  // The work so far was the concept: the phase begins at the first step.
  await page.getByTestId("timeline-start").click();
  await page.getByTestId("button-timeline-forward").click();
  await page.getByTestId("button-timeline-domain-from-step").click();
  await page.getByTestId("timeline-domain-suggestion").filter({ hasText: "Conceptual" }).click();
  await expect(page.getByTestId("input-timeline-domain-name")).toHaveValue("Conceptual");
  await page.getByTestId("button-timeline-domain-start").click();
  await expect(domains).toHaveText(["Conceptual"]);
  let timeline = await timelineOf(request, seeded.project.id);
  expect(timeline.steps.every((step) => step.domainId === timeline.domains[0].id)).toBe(true);
  expect(timeline.domains[0].color).toBe("#6366f1");

  // Back to now; the mechanical phase follows with its own name.
  await page.getByTestId("button-timeline-now").click();
  await expect(page.getByTestId("button-timeline-domain")).toHaveText("Conceptual");
  await page.getByTestId("button-timeline-domain").click();
  await expect(page.getByTestId("button-timeline-domain-start")).toBeDisabled();
  await page.getByTestId("input-timeline-domain-name").fill("Mechanical integration");
  await page.getByTestId("input-timeline-domain-name").press("Enter");
  await expect(page.getByTestId("popover-timeline-domain")).toBeHidden();
  await expect(page.getByTestId("button-timeline-domain")).toHaveText("Mechanical integration");
  // No step in it yet: the lane still shows the concept only.
  await expect(domains).toHaveText(["Conceptual"]);

  await page.getByTestId("button-toolbar-auto-layout").click();
  await page.getByTestId("button-save-diagram-header").click();
  await expect(domains).toHaveText(["Conceptual", "Mechanical integration"]);
  timeline = await timelineOf(request, seeded.project.id);
  expect(timeline.domains.map((domain) => [domain.name, domain.endedAt === null])).toEqual([
    ["Conceptual", false],
    ["Mechanical integration", true],
  ]);
  expect(timeline.steps.at(-1)!.domainId).toBe(timeline.domains[1].id);

  // Rename and recolour from the bar on the timeline.
  await domains.nth(1).click();
  const editor = page.getByTestId("popover-timeline-group");
  await expect(editor.getByTestId("button-timeline-group-save")).toBeDisabled();
  await editor.getByTestId("input-timeline-group-name").fill("Mechanical");
  await editor.locator('[data-testid="timeline-color"][data-color="#f59e0b"]').click();
  await editor.getByTestId("button-timeline-group-save").click();
  await expect(editor).toBeHidden();
  await expect(domains).toHaveText(["Conceptual", "Mechanical"]);
  timeline = await timelineOf(request, seeded.project.id);
  expect(timeline.domains[1]).toMatchObject({ name: "Mechanical", color: "#f59e0b" });

  // A blank name cannot be saved.
  await domains.nth(1).click();
  await editor.getByTestId("input-timeline-group-name").fill("   ");
  await expect(editor.getByTestId("button-timeline-group-save")).toBeDisabled();
  // Ending the phase: new steps belong to none.
  await editor.getByTestId("button-timeline-group-end").click();
  await expect(editor).toBeHidden();
  await expect(page.getByTestId("button-timeline-domain")).toHaveText("Phase");

  // Removing a phase keeps its steps.
  await domains.nth(0).click();
  await editor.getByTestId("button-timeline-group-remove").click();
  await expect(domains).toHaveText(["Mechanical"]);
  await expect(steps(page)).toHaveCount(6);
  timeline = await timelineOf(request, seeded.project.id);
  expect(timeline.steps.slice(0, 5).every((step) => step.domainId === null)).toBe(true);
});

test("sessions: a new one can be started and named, and renamed from the timeline", async ({ page, request }) => {
  const seeded = await seed(request, "Timeline: sessions");
  await open(page, seeded);
  const sessions = page.getByTestId("timeline-session-group");
  await expect(page.getByTestId("button-timeline-session")).toHaveText("Session 1");

  await page.getByTestId("button-timeline-session").click();
  await page.getByTestId("input-timeline-session-name").fill("Design review");
  await page.getByTestId("button-timeline-session-start").click();
  await expect(page.getByTestId("popover-timeline-session")).toBeHidden();
  await expect(page.getByTestId("button-timeline-session")).toHaveText("Design review");
  await expect(sessions).toHaveText(["Session 1"]);

  await page.getByTestId("button-toolbar-auto-layout").click();
  await page.getByTestId("button-save-diagram-header").click();
  await expect(sessions).toHaveCount(2);
  await expect(sessions.nth(1)).toHaveAttribute("title", "Session: Design review");

  await sessions.nth(0).click();
  const editor = page.getByTestId("popover-timeline-group");
  // A session has a name only: no colour, and it cannot be removed.
  await expect(editor.getByTestId("timeline-color")).toHaveCount(0);
  await expect(editor.getByTestId("button-timeline-group-remove")).toHaveCount(0);
  await editor.getByTestId("input-timeline-group-name").fill("Kick-off");
  await editor.getByTestId("input-timeline-group-name").press("Enter");
  await expect(sessions.nth(0)).toHaveText("Kick-off");
  // Typing in the editor did not move the marker.
  await expect(preview(page)).toHaveCount(0);

  // Without a name, the session is numbered.
  await page.getByTestId("button-timeline-session").click();
  await page.getByTestId("button-timeline-session-start").click();
  await expect(page.getByTestId("button-timeline-session")).toHaveText("Session 3");
  const timeline = await timelineOf(request, seeded.project.id);
  expect(timeline.sessions.map((session) => session.name)).toEqual(["Kick-off", "Design review", "Session 3"]);
});

test("the timeline can be hidden, and stays hidden after a reload", async ({ page, request }) => {
  const seeded = await seed(request, "Timeline: collapse");
  await open(page, seeded);
  const timeline = page.getByTestId("modeling-timeline");
  const canvasHeight = async () => (await page.getByTestId("diagram-canvas-region").boundingBox())!.height;
  const expanded = await canvasHeight();

  await page.getByTestId("button-timeline-toggle").click();
  await expect(timeline).toHaveAttribute("data-collapsed", "true");
  await expect(page.getByTestId("timeline-track")).toHaveCount(0);
  await expect(page.getByTestId("timeline-step-count")).toHaveText("5 steps");
  expect(await canvasHeight()).toBeGreaterThan(expanded);

  await page.reload();
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
  await expect(timeline).toHaveAttribute("data-collapsed", "true");
  await page.getByTestId("button-timeline-toggle").click();
  await expect(timeline).toHaveAttribute("data-collapsed", "false");
  await expect(steps(page)).toHaveCount(5);
});

test("the timeline does not cover the canvas or its panels", async ({ page, request }) => {
  const seeded = await seed(request, "Timeline: layout");
  await open(page, seeded);
  const box = async (testId: string) => (await page.getByTestId(testId).boundingBox())!;
  const timeline = await box("modeling-timeline");
  const canvas = await box("diagram-canvas-region");
  expect(canvas.y + canvas.height).toBeLessThanOrEqual(timeline.y + 1);
  expect(timeline.y + timeline.height).toBeLessThanOrEqual(page.viewportSize()!.height + 1);

  // The model rules panel opens above the timeline, not under it.
  await page.getByRole("button", { name: "Model rules" }).click();
  const rules = page.getByTestId("model-rules-panel");
  await expect(rules).toBeVisible();
  const rulesBox = (await rules.boundingBox())!;
  expect(rulesBox.y + rulesBox.height).toBeLessThanOrEqual(timeline.y + 1);

  // A phone-sized window: the track takes the full width under the controls.
  await page.setViewportSize({ width: 390, height: 780 });
  // Measured once the layout has followed the new size (it settles a frame or two later).
  await expect.poll(async () => (await box("timeline-track")).width).toBeGreaterThan(300);
  await expect(steps(page).last()).toBeVisible();
});

test("a pattern has no timeline", async ({ page, request }) => {
  const seeded = await seed(request, "Timeline: pattern");
  const created = await request.post(`/api/projects/${seeded.project.id}/patterns`, {
    data: {
      name: "Drive unit",
      nodes: [{ nodeId: "p1", type: "part", position: { x: 0, y: 0 }, data: { label: "Pattern part", type: "Object" } }],
      edges: [],
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const [pattern] = await (await request.get(`/api/projects/${seeded.project.id}/patterns`)).json();

  await page.goto(`/project/${seeded.project.id}/view/${pattern.id}`);
  await expect(page.locator(".react-flow__node")).toHaveCount(1);
  await expect(page.getByTestId("modeling-timeline")).toHaveCount(0);
  // Saving the pattern added nothing to the project's timeline.
  expect((await timelineOf(request, seeded.project.id)).steps).toHaveLength(5);
});

test("a timeline that cannot be loaded says so and can be tried again", async ({ page, request }) => {
  const seeded = await seed(request, "Timeline: load error");
  let fail = true;
  await page.route("**/api/projects/*/timeline", (route) =>
    fail ? route.fulfill({ status: 500, json: { message: "Internal Server Error" } }) : route.continue(),
  );
  await page.goto(`/project/${seeded.project.id}/view/${seeded.view.id}`);
  // The editor works without the timeline.
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
  await expect(page.getByTestId("timeline-error")).toContainText("The timeline could not be loaded.", { timeout: 15_000 });
  await expect(steps(page)).toHaveCount(0);

  fail = false;
  await page.getByTestId("timeline-error").getByRole("button", { name: "Try again" }).click();
  await expect(steps(page)).toHaveCount(5);
});

test("a restore the server refuses changes nothing and says why", async ({ page, request }) => {
  const seeded = await seed(request, "Timeline: refused restore");
  await open(page, seeded);
  await page.route("**/api/projects/*/timeline/steps/*/restore", (route) =>
    route.fulfill({ status: 409, json: { message: "The model already is as it was at this step." } }),
  );

  await steps(page).nth(2).click();
  await page.getByTestId("button-timeline-restore").click();
  await page.getByTestId("button-timeline-restore-confirm").click();
  await expect(page.getByText("Could not restore", { exact: true })).toBeVisible();
  await expect(page.getByText("The model already is as it was at this step.", { exact: true })).toBeVisible();
  await expect(page.getByTestId("dialog-timeline-restore")).toBeHidden();
  // Still looking back at the same step; nothing was restored.
  await expect(preview(page)).toBeVisible();
  await expect(steps(page)).toHaveCount(5);
  expect(await storedLabels(request, seeded.view.id)).toEqual(["Frame", "Jaw", "Motor"]);
});

test("an earlier state that cannot be loaded leaves a way back to now", async ({ page, request }) => {
  const seeded = await seed(request, "Timeline: preview error");
  await open(page, seeded);
  await page.route("**/api/projects/*/timeline/steps/*/views/*/flow", (route) =>
    route.fulfill({ status: 500, json: { message: "Internal Server Error" } }),
  );

  await steps(page).nth(1).click();
  await expect(page.getByTestId("timeline-preview-error")).toBeVisible({ timeout: 15_000 });
  await page.getByTestId("button-timeline-now").click();
  await expect(preview(page)).toHaveCount(0);
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
});

test("a group change the server refuses is reported and the timeline stays as it was", async ({ page, request }) => {
  const seeded = await seed(request, "Timeline: refused group change");
  await open(page, seeded);
  await page.route("**/api/projects/*/timeline/domains", (route) =>
    route.fulfill({ status: 404, json: { message: "Step not found" } }),
  );

  await page.getByTestId("button-timeline-domain").click();
  await page.getByTestId("timeline-domain-suggestion").filter({ hasText: "Software" }).click();
  await page.getByTestId("button-timeline-domain-start").click();
  await expect(page.getByText("Could not start the domain phase", { exact: true })).toBeVisible();
  await expect(page.getByText("Step not found", { exact: true })).toBeVisible();
  // The form stays open with what was entered, so it can be tried again.
  await expect(page.getByTestId("input-timeline-domain-name")).toHaveValue("Software");
  expect((await timelineOf(request, seeded.project.id)).domains).toEqual([]);
});

/** Adds a second session, "Review", that holds the newest step of the seeded project. */
async function withReview(request: APIRequestContext, seeded: Seeded) {
  const base = `/api/projects/${seeded.project.id}/timeline`;
  const review = await (await request.post(`${base}/sessions`, { data: { name: "Review" } })).json();
  const { steps: all } = await timelineOf(request, seeded.project.id);
  const moved = await request.post(`${base}/move-steps`, { data: { stepIds: [all.at(-1)!.id], sessionId: review.id } });
  expect(moved.ok(), await moved.text()).toBe(true);
  return review as { id: number; name: string };
}

test("steps are chosen and moved to another session, or to a new one made for them", async ({ page, request }) => {
  const seeded = await seed(request, "Timeline: move steps");
  const review = await withReview(request, seeded);
  await open(page, seeded);
  const sessions = page.getByTestId("timeline-session-group");
  await expect(sessions).toHaveText(["Session 1", "Review"]);
  const chosen = page.locator('[data-testid="timeline-step"][data-selected="true"]');

  // Choosing steps: clicks choose instead of looking back.
  await page.getByTestId("button-timeline-select").click();
  await expect(page.getByTestId("timeline-selected-count")).toHaveText("Click steps to choose them");
  await expect(page.getByTestId("button-timeline-move")).toBeDisabled();
  await steps(page).nth(2).click();
  await steps(page).nth(3).click();
  await expect(preview(page)).toHaveCount(0);
  await expect(chosen).toHaveCount(2);
  await expect(page.getByTestId("timeline-selected-count")).toHaveText("2 steps chosen");
  // Clicking a chosen step again takes it out.
  await steps(page).nth(2).click();
  await expect(page.getByTestId("timeline-selected-count")).toHaveText("1 step chosen");
  await steps(page).nth(2).click();

  await page.getByTestId("button-timeline-move").click();
  const menu = page.getByTestId("popover-timeline-move");
  await expect(menu).toContainText("Move 2 steps to a session");
  await expect(menu.getByTestId("button-timeline-move-confirm")).toBeDisabled();
  await menu.locator(`[data-testid="timeline-move-session"][data-session-id="${review.id}"]`).check();
  await menu.getByTestId("button-timeline-move-confirm").click();
  await expect(page.getByText("2 steps moved", { exact: true })).toBeVisible();
  await expect(page.getByText('Now in the session "Review".', { exact: true })).toBeVisible();
  // Choosing ends with the move; the lane shows the sessions as they are now.
  await expect(chosen).toHaveCount(0);
  await expect(page.getByTestId("button-timeline-select")).toHaveAttribute("aria-pressed", "false");
  await expect(sessions).toHaveText(["Session 1", "Review"]);
  let timeline = await timelineOf(request, seeded.project.id);
  const first = timeline.sessions[0].id;
  expect(timeline.steps.map((step) => step.sessionId)).toEqual([first, first, review.id, review.id, review.id]);
  expect(timeline.steps.map((step) => step.title)).toEqual([
    'Created the diagram "Concept"',
    'Added "Frame"',
    'Added "Motor"',
    'Connected "Frame" → "Motor"',
    'Added "Jaw"',
  ]);

  // Ctrl-click starts choosing, Shift-click takes everything in between; into a new session.
  await steps(page).nth(1).click({ modifiers: ["ControlOrMeta"] });
  await expect(page.getByTestId("button-timeline-select")).toHaveAttribute("aria-pressed", "true");
  await steps(page).nth(3).click({ modifiers: ["Shift"] });
  await expect(page.getByTestId("timeline-selected-count")).toHaveText("3 steps chosen");
  await page.getByTestId("button-timeline-move").click();
  await menu.getByTestId("timeline-move-new").check();
  // A new session needs a name.
  await expect(menu.getByTestId("button-timeline-move-confirm")).toBeDisabled();
  await menu.getByTestId("input-timeline-move-new").fill("Kick-off");
  await menu.getByTestId("input-timeline-move-new").press("Enter");
  await expect(page.getByText("3 steps moved", { exact: true })).toBeVisible();
  await expect(sessions).toHaveText(["Session 1", "Kick-off", "Review"]);
  timeline = await timelineOf(request, seeded.project.id);
  expect(timeline.sessions.map((session) => session.name)).toEqual(["Session 1", "Review", "Kick-off"]);

  // Moving steps moved nothing in the model, and looking back works as before.
  expect(await storedLabels(request, seeded.view.id)).toEqual(["Frame", "Jaw", "Motor"]);
  await steps(page).nth(1).click();
  await expect(preview(page).locator(".react-flow__node")).toHaveCount(1);
});

test("choosing steps is left with Done or Escape, and ends a look back", async ({ page, request }) => {
  const seeded = await seed(request, "Timeline: choosing");
  await open(page, seeded);
  const chosen = page.locator('[data-testid="timeline-step"][data-selected="true"]');

  // Starting to choose while looking back returns to the editor.
  await steps(page).nth(1).click();
  await expect(preview(page)).toBeVisible();
  await page.getByTestId("button-timeline-select").click();
  await expect(preview(page)).toHaveCount(0);
  await expect(editorToolbar(page)).toBeVisible();
  await expect(page.getByTestId("button-timeline-restore")).toHaveCount(0);

  await steps(page).nth(0).click();
  await steps(page).nth(4).click({ modifiers: ["Shift"] });
  await expect(chosen).toHaveCount(5);
  await page.getByTestId("button-timeline-select-done").click();
  await expect(chosen).toHaveCount(0);
  await expect(page.getByTestId("timeline-selected-count")).toHaveCount(0);

  await page.getByTestId("button-timeline-select").click();
  await steps(page).nth(2).click();
  await expect(chosen).toHaveCount(1);
  // Arrow keys do not move the marker while choosing.
  await page.getByTestId("timeline-track").focus();
  await page.keyboard.press("ArrowLeft");
  await expect(preview(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(chosen).toHaveCount(0);
  await expect(page.getByTestId("button-timeline-select")).toHaveAttribute("aria-pressed", "false");
  // Clicks look back again.
  await steps(page).nth(1).click();
  await expect(preview(page)).toBeVisible();
  expect((await timelineOf(request, seeded.project.id)).sessions).toHaveLength(1);
});

test("a move the server refuses is reported, and the chosen steps stay chosen", async ({ page, request }) => {
  const seeded = await seed(request, "Timeline: refused move");
  const review = await withReview(request, seeded);
  await open(page, seeded);
  await page.route("**/api/projects/*/timeline/move-steps", (route) => route.fulfill({ status: 404, json: { message: "Session not found" } }));

  await page.getByTestId("button-timeline-select").click();
  await steps(page).nth(1).click();
  await page.getByTestId("button-timeline-move").click();
  await page.locator(`[data-testid="timeline-move-session"][data-session-id="${review.id}"]`).check();
  await page.getByTestId("button-timeline-move-confirm").click();
  await expect(page.getByText("Could not move the steps", { exact: true })).toBeVisible();
  await expect(page.getByText("Session not found", { exact: true })).toBeVisible();
  await expect(page.getByTestId("popover-timeline-move")).toBeVisible();
  await expect(page.locator('[data-testid="timeline-step"][data-selected="true"]')).toHaveCount(1);
  const timeline = await timelineOf(request, seeded.project.id);
  expect(timeline.steps[1].sessionId).toBe(timeline.sessions[0].id);
});

test("sessions are grouped under a name; a session leaves and joins a group; a group is renamed and dissolved", async ({ page, request }) => {
  const seeded = await seed(request, "Timeline: session groups");
  await withReview(request, seeded);
  await open(page, seeded);
  const sessions = page.getByTestId("timeline-session-group");
  const groups = page.getByTestId("timeline-session-group-group");
  const groupsOf = async () => {
    const response = await (await request.get(`/api/projects/${seeded.project.id}/timeline`)).json();
    const names = new Map<number, string>(response.sessionGroups.map((group: { id: number; name: string }) => [group.id, group.name]));
    return (response.sessions as Array<{ name: string; parentId: number | null }>).map((session) => [
      session.name,
      session.parentId === null ? null : names.get(session.parentId),
    ]);
  };
  // No group yet: no lane for them.
  await expect(groups).toHaveCount(0);

  await page.getByTestId("button-timeline-session").click();
  const menu = page.getByTestId("popover-timeline-session");
  await expect(menu.getByTestId("button-timeline-session-group-create")).toBeDisabled();
  await menu.getByTestId("input-timeline-session-group-name").fill("Workshop week");
  // A name alone is not enough: sessions have to be chosen.
  await expect(menu.getByTestId("button-timeline-session-group-create")).toBeDisabled();
  await menu.getByTestId("timeline-group-session-checkbox").nth(0).check();
  await menu.getByTestId("timeline-group-session-checkbox").nth(1).check();
  await expect(menu.getByTestId("button-timeline-session-group-create")).toHaveText("Group 2 sessions");
  await menu.getByTestId("button-timeline-session-group-create").click();
  await expect(menu).toBeHidden();
  await expect(groups).toHaveText(["Workshop week"]);
  // The sessions are still there, each its own.
  await expect(sessions).toHaveText(["Session 1", "Review"]);
  expect(await groupsOf()).toEqual([["Session 1", "Workshop week"], ["Review", "Workshop week"]]);
  // One bar over both sessions: it is as wide as the two of them.
  const width = async (locator: typeof groups) => (await locator.boundingBox())!.width;
  expect(await width(groups.first())).toBeGreaterThan((await width(sessions.nth(0))) + (await width(sessions.nth(1))) - 2);

  // Take "Review" out of the group from its bar.
  await sessions.nth(1).click();
  const editor = page.getByTestId("popover-timeline-group");
  await expect(editor.getByTestId("select-timeline-session-group")).toHaveValue(/\d+/);
  await editor.getByTestId("select-timeline-session-group").selectOption({ label: "In no group" });
  await expect.poll(groupsOf).toEqual([["Session 1", "Workshop week"], ["Review", null]]);
  await page.keyboard.press("Escape");
  await expect(groups).toHaveCount(1);
  // The bar shrinks to the one session once the timeline has laid itself out again.
  await expect.poll(async () => (await width(groups.first())) - (await width(sessions.nth(0)))).toBeLessThan(4);

  // Put it back, rename the group, then dissolve it.
  await sessions.nth(1).click();
  await editor.getByTestId("select-timeline-session-group").selectOption({ label: "Workshop week" });
  await expect.poll(groupsOf).toEqual([["Session 1", "Workshop week"], ["Review", "Workshop week"]]);
  await page.keyboard.press("Escape");

  await groups.first().click();
  // A group has a name, nothing to end and no colour.
  await expect(editor.getByTestId("button-timeline-group-end")).toHaveCount(0);
  await expect(editor.getByTestId("timeline-color")).toHaveCount(0);
  await expect(editor.getByTestId("select-timeline-session-group")).toHaveCount(0);
  await editor.getByTestId("input-timeline-group-name").fill("Workshop in Thale");
  await editor.getByTestId("button-timeline-group-save").click();
  await expect(groups).toHaveText(["Workshop in Thale"]);

  await groups.first().click();
  await expect(editor.getByTestId("button-timeline-group-remove")).toHaveText("Ungroup");
  await editor.getByTestId("button-timeline-group-remove").click();
  await expect(groups).toHaveCount(0);
  await expect(sessions).toHaveText(["Session 1", "Review"]);
  await expect(steps(page)).toHaveCount(5);
  expect(await groupsOf()).toEqual([["Session 1", null], ["Review", null]]);
});

test("a grouping the server refuses is reported and nothing is grouped", async ({ page, request }) => {
  const seeded = await seed(request, "Timeline: refused grouping");
  await open(page, seeded);
  await page.route("**/api/projects/*/timeline/session-groups", (route) => route.fulfill({ status: 404, json: { message: "Session not found" } }));

  await page.getByTestId("button-timeline-session").click();
  await page.getByTestId("timeline-group-session-checkbox").first().check();
  await page.getByTestId("input-timeline-session-group-name").fill("Sprint");
  await page.getByTestId("button-timeline-session-group-create").click();
  await expect(page.getByText("Could not group the sessions", { exact: true })).toBeVisible();
  // The form keeps what was entered.
  await expect(page.getByTestId("input-timeline-session-group-name")).toHaveValue("Sprint");
  await expect(page.getByTestId("timeline-session-group-group")).toHaveCount(0);
});
