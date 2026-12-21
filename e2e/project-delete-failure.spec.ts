import { expect, test } from "@playwright/test";

// Deleting a project the server refuses to delete says so, instead of leaving the dialog open without a word.
test("a project that could not be deleted says why and stays", async ({ page, request }) => {
  const project = await (
    await request.post("/api/projects", { data: { name: "Delete: refused", projectType: "metamodel" } })
  ).json();
  let attempts = 0;
  await page.route(`**/api/projects/${project.id}`, async (route) => {
    if (route.request().method() !== "DELETE") return route.fallback();
    attempts += 1;
    await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ message: "Failed to delete project" }) });
  });

  await page.goto("/projects");
  const card = page.getByTestId(`card-project-${project.id}`);
  await card.hover();
  await page.getByTestId(`button-delete-project-${project.id}`).click();
  await page.getByTestId("button-confirm-delete").click();

  await expect(page.getByText("Could not delete the project", { exact: true })).toBeVisible();
  await expect(page.getByText("Failed to delete project", { exact: true })).toBeVisible();
  expect(attempts).toBe(1);
  // Still there, and the dialog can be closed to keep it.
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(card).toBeVisible();

  // Without the failure it is deleted.
  await page.unroute(`**/api/projects/${project.id}`);
  await card.hover();
  await page.getByTestId(`button-delete-project-${project.id}`).click();
  await page.getByTestId("button-confirm-delete").click();
  await expect(card).toHaveCount(0);
});
