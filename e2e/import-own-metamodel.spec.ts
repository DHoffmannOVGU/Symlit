import { expect, test } from "@playwright/test";

// Importing a file whose metamodel the workspace has already (#58).

const fileOf = (suffix: string, machine: string) => ({
  name: `${machine}.json`,
  mimeType: "application/json",
  buffer: Buffer.from(
    JSON.stringify({
      export: { version: 1 },
      project: { id: 2, name: `${machine} ${suffix}`, projectType: "instance", referencedMetamodels: [1] },
      views: [{ name: "Main", nodes: [{ id: "p", type: "part", position: { x: 0, y: 0 }, data: { label: machine, typeId: "mm:1:unit" } }] }],
      referencedMetamodels: [
        {
          project: { id: 1, name: `Machines ${suffix}`, projectType: "metamodel" },
          views: [{ name: "Types", nodes: [{ id: "unit", type: "partdef", position: { x: 0, y: 0 }, data: { label: "Unit" } }] }],
        },
      ],
    }),
  ),
});

test("a second machine can use the metamodel the first one brought, or bring a copy", async ({ page, request }) => {
  const suffix = `${Date.now()}`;
  const names = async () =>
    ((await (await request.get("/api/projects")).json()) as Array<{ name: string }>)
      .map(({ name }) => name)
      .filter((name) => name.includes(suffix))
      .sort();
  const choose = async (machine: string) => {
    await page.goto("/projects");
    await page.getByTestId("input-import-project").setInputFiles(fileOf(suffix, machine));
  };
  const dialog = page.getByTestId("import-metamodels-dialog");

  await choose("Press");
  await expect(page).toHaveURL(/\/project\/\d+\/view\/\d+/);
  await expect(dialog).toBeHidden();

  await choose("Robot");
  await expect(dialog).toContainText(`"Machines ${suffix}"`);
  await page.getByTestId("button-import-own-metamodel").click();
  await expect(page).toHaveURL(/\/project\/\d+\/view\/\d+/);
  await expect(page.locator(".react-flow__node", { hasText: "Robot" })).toBeVisible();
  await expect(page.getByText(`It uses your "Machines ${suffix}".`).first()).toBeVisible();
  expect(await names()).toEqual([`Machines ${suffix}`, `Press ${suffix}`, `Robot ${suffix}`]);

  await choose("Laser");
  await page.getByTestId("button-import-metamodel-copy").click();
  await expect(page).toHaveURL(/\/project\/\d+\/view\/\d+/);
  expect(await names()).toContain(`Machines ${suffix} (imported)`);

  await choose("Never");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  expect(await names()).not.toContain(`Never ${suffix}`);
});
