import { expect, test } from "@playwright/test";
import { copyFromLibrary } from "./support/library";

// The metamodel library (docs/decisions/metamodel-library.md): verified
// metamodels every user can copy into their own projects.

test("copy the Process FMEA metamodel with its example from the library", async ({ page, request }) => {
  await page.goto("/projects");
  await page.getByTestId("button-open-library").click();
  const dialog = page.getByTestId("dialog-metamodel-library");
  await expect(dialog.getByTestId("library-entry-library-ppr")).toBeVisible();
  await expect(dialog.getByTestId("library-entry-library-requirements")).toBeVisible();
  await dialog.getByTestId("library-entry-library-process-fmea").click();

  const detail = dialog.getByTestId("library-detail");
  await expect(detail).toContainText("Verified · version 2");
  await expect(detail).toContainText("calculates severity, controls, detection, RPN, AP");
  await expect(detail).toContainText("Sheets it fills in, also for ExcelProcess FMEA");
  await expect(dialog.getByTestId("input-library-copy-name")).toHaveValue("Process FMEA");
  const name = `Our FMEA ${Date.now()}`;
  await dialog.getByTestId("input-library-copy-name").fill(name);
  await dialog.getByTestId("button-copy-library-metamodel").click();

  // It opens the example model, built on the copy.
  await expect(page).toHaveURL(/\/project\/\d+\/view\/\d+$/);
  await expect(page.getByText("Placed by hand without a fixture").first()).toBeVisible();
  const projects = (await (await request.get("/api/projects")).json()) as Array<{ id: number; name: string; templateId: string | null; projectType: string }>;
  const copy = projects.find((project) => project.name === name)!;
  expect(copy.projectType).toBe("metamodel");
  expect(copy.templateId).toBe("library-process-fmea");
});

test("New project offers no templates: ready-made metamodels are in the library, from every start (#514)", async ({ page }) => {
  await page.goto("/projects");
  await page.getByTestId("button-new-project").click();
  const create = page.getByRole("dialog");
  await expect(create.getByRole("radio")).toHaveCount(2);
  // Someone who starts with a model is led there too.
  await create.getByText("Model", { exact: true }).click();
  await create.getByTestId("button-open-library-from-create").click();
  await page.getByTestId("library-entry-library-requirements").click();
  const detail = page.getByTestId("library-detail");
  for (const sheet of ["Requirements fulfilment", "Allocation by element"]) await expect(detail).toContainText(sheet);
});

test("the New project dialog leads to the library; a copy without the example opens the metamodel", async ({ page }) => {
  await page.goto("/projects");
  await page.getByTestId("button-new-project").click();
  await page.getByTestId("button-open-library-from-create").click();
  const dialog = page.getByTestId("dialog-metamodel-library");
  await dialog.getByTestId("library-entry-library-ppr").click();
  await dialog.getByTestId("checkbox-library-example").click();
  const name = `Our PPR ${Date.now()}`;
  await dialog.getByTestId("input-library-copy-name").fill(name);
  await dialog.getByTestId("button-copy-library-metamodel").click();

  await expect(page).toHaveURL(/\/project\/\d+\/view\/\d+$/);
  await expect(page.locator(".react-flow__node")).toHaveCount(5);
  await expect(page.getByText(name).first()).toBeVisible();
});

test("the fault tree is drawn in its own notation, and a type can be drawn as its symbol on the Styling tab", async ({ page, request }) => {
  const { project, example, firstViewId } = await copyFromLibrary(request, "library-fault-tree");
  await page.goto(`/project/${example.id}/view/${firstViewId}`);
  const element = (name: string) => page.locator(".react-flow__node", { hasText: name });
  await expect(element("Hazard not detected").getByRole("img", { name: "AND gate" })).toBeVisible();
  await expect(element("Relay R1 fails").getByRole("img", { name: "Basic event" })).toBeVisible();
  // The name stands over the symbol; a component keeps its card.
  const name = (await element("Relay R1 fails").getByTestId("element-label").boundingBox())!;
  const symbol = (await element("Relay R1 fails").getByTestId("element-symbol").boundingBox())!;
  expect(name.y + name.height).toBeLessThanOrEqual(symbol.y + 1);
  await expect(element("Valve V1").filter({ hasNotText: "close" }).getByTestId("element-symbol")).toHaveCount(0);

  // Plain lines without "has input" on each of them.
  await expect(page.locator(".react-flow__edge").first()).toBeAttached();
  await expect(page.locator(".react-flow__edge-path[marker-end]")).toHaveCount(0);
  await expect(page.locator(".react-flow__edgelabel-renderer").getByText("has input")).toHaveCount(0);

  const [types] = (await (await request.get(`/api/projects/${project.id}/views`)).json()) as Array<{ id: number }>;
  await page.goto(`/project/${project.id}/view/${types.id}`);
  await element("Component").dblclick();
  await page.getByRole("tab", { name: "Styling" }).click();
  await page.getByTestId("choice-shape-symbol").click();
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(element("Component").getByTestId("element-symbol")).toBeVisible();
});

test("a library metamodel has no issues of its own: its rules are for the models (#678)", async ({ page, request }) => {
  const { project } = await copyFromLibrary(request, "library-fault-tree");
  const [types] = (await (await request.get(`/api/projects/${project.id}/views`)).json()) as Array<{ id: number }>;
  await page.goto(`/project/${project.id}/view/${types.id}`);
  await expect(page.locator(".react-flow__node", { hasText: "Component" })).toBeVisible();
  await page.getByTestId("button-toolbar-validate").click();
  await expect(page.getByText("No issues in this diagram", { exact: true }).first()).toBeVisible();
  await page.getByTestId("button-model-rules").click();
  await expect(page.getByTestId("rules-for-models")).toBeVisible();
});

test("a fault tree shows what the events marked as occurred trigger, and follows a change", async ({ page, request }) => {
  const { example } = await copyFromLibrary(request, "library-fault-tree");
  const views = (await (await request.get(`/api/projects/${example.id}/views`)).json()) as Array<{ id: number; name: string }>;
  await page.goto(`/project/${example.id}/view/${views.find(({ name }) => name === "Pump stop")!.id}`);
  const element = (name: string) => page.locator(".react-flow__node", { hasText: name });
  const occurred = (name: string) => element(name).getByText("Occurred", { exact: true });
  // Two of three switches are stuck: the vote fails, and with it the top event.
  for (const name of ["Level switch A stuck", "Level switch B stuck", "High level not detected", "Pump does not stop at high level"]) await expect(occurred(name)).toBeVisible();
  await expect(occurred("Controller fails")).toHaveCount(0);

  await element("Level switch B stuck").dblclick();
  await page.getByRole("combobox").filter({ hasText: /^yes$/ }).click();
  await page.getByRole("option", { name: "no", exact: true }).click();
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(occurred("Pump does not stop at high level")).toHaveCount(0);
  await expect(occurred("High level not detected")).toHaveCount(0);
  await expect(occurred("Level switch A stuck")).toBeVisible();
});
