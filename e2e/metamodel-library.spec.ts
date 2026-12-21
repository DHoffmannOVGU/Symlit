import { expect, test } from "@playwright/test";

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
  await expect(detail).toContainText("Verified · version 1");
  await expect(detail).toContainText("calculates severity, controls, detection, RPN");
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
