import { expect, test } from "@playwright/test";
import { card, saveDiagram } from "./support/tutorial";
import { createWaterSupply } from "./support/water-supply";

// Full-stack: deleting a type names the models that use it, and Validate
// names the type that is gone by its name (#491).

test("deleting a type says which model uses it, and the model then names the type", async ({ page, request }) => {
  const water = await createWaterSupply(request);
  await page.goto(water.metamodelUrl);
  await card(page, "Zone").click();
  await page.keyboard.press("Delete");
  const question = page.getByRole("alertdialog");
  await expect(question.getByTestId("delete-consequence")).toHaveText(
    `Used by 1 element in the model ${water.name}. It stays, but has no type any more.`,
  );
  await question.getByRole("button", { name: "Delete" }).click();
  await expect(card(page, "Zone")).toHaveCount(0);
  await saveDiagram(page);

  expect((await water.issues()).join("\n")).toContain('Element "Town" references missing type "Zone". It was deleted, or its metamodel is no longer used');
});

test("deleting an element of a model has no such warning", async ({ page, request }) => {
  const water = await createWaterSupply(request);
  await page.goto(water.url);
  await card(page, "Town").click();
  await page.keyboard.press("Delete");
  await expect(page.getByRole("alertdialog")).toContainText("Undo (Ctrl+Z) brings it back");
  await expect(page.getByTestId("delete-consequence")).toHaveCount(0);
});
