import { expect, test } from "@playwright/test";
import { card, openEditor, saveDiagram, saveEditor } from "./support/tutorial";
import { createWaterSupply } from "./support/water-supply";

// Full-stack: a formula and a rule follow a relationship over any number of
// steps (#147), also where the metamodel has it between several types.

test("a formula looks along a relationship over several steps, and a rule too", async ({ page, request }) => {
  const water = await createWaterSupply(request, [["Well", "Plant", "feeds"], ["Plant", "Town", "feeds"]]);
  await page.goto(water.url);
  await expect(card(page, "Town")).toBeVisible();
  await openEditor(page, "Town");
  await page.getByTestId("button-add-attribute").click();
  const dialog = page.getByTestId("attribute-editor-dialog");
  await dialog.locator('[data-testid^="input-attr-name-"]').fill("worst nitrate");
  await dialog.getByRole("combobox").first().click();
  await page.getByRole("option", { name: "Related Formula" }).click();
  await dialog.locator('[data-testid^="input-attr-formula-"]').fill('max([nitrate] along incoming "feeds" where type = "Source")');
  await expect(dialog.locator('[data-testid^="related-formula-result-"]')).toContainText("61");
  await page.getByTestId("button-attribute-done").click();
  await saveEditor(page);
  await saveDiagram(page);

  const graph = await (await request.get(`/api/projects/${water.projectId}/graph`)).json();
  const town = graph.elements.find((element: { name: string }) => element.name === "Town");
  expect(town.attributes[0]).toMatchObject({ name: "worst nitrate", value: "61", formula: 'max([nitrate] along incoming "feeds" where type = "Source")' });

  const [view] = await (await request.get(`/api/projects/${water.projectId}/views`)).json();
  const rule = {
    id: "over",
    name: "Over the limit",
    enabled: true,
    targetType: "all",
    expression: 'any along incoming "feeds" has [nitrate] > 50',
    outcome: { kind: "issue", severity: "error" },
  };
  const saved = await request.patch(`/api/views/${view.id}`, { data: { modelRules: [rule] } });
  expect(saved.ok(), await saved.text()).toBeTruthy();
  const found = (await water.issues()).filter((message) => message.includes("Over the limit"));
  expect(found.join("\n")).toContain("Town");
  expect(found.join("\n")).toContain("Plant");
  expect(found.join("\n")).not.toContain("Well matches");
});
