import { expect, test } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";

// In the rules panel, a row on a Choice attribute offers the comparisons a choice has and the list's
// options as values, as it does for a Multiselect.

test("a rule row on a Choice attribute offers its options and choice comparisons", async ({ page, request }) => {
  const status = { id: "status", name: "status", type: "list", value: "draft", unit: "", options: ["draft", "released"] };
  const created = await createProjectWithViews(request, {
    name: "Release rules",
    projectType: "instance",
    views: [{
      name: "Parts",
      nodes: [{ id: "P1", type: "part", position: { x: 0, y: 200 }, data: { label: "P1", type: "Part type", attributes: [status] } }],
      edges: [],
    }],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await page.getByTestId("button-model-rules").click();
  await page.getByTestId("button-add-rule").click();
  const rule = page.getByTestId("model-rules-panel").getByTestId("model-rule").last();
  await rule.getByTestId("rule-text").fill('for all where [status] = "released"');

  const lists = rule.getByRole("combobox");
  await expect(lists.nth(3)).toHaveText("status");
  const value = rule.getByPlaceholder("value");
  const listId = await value.getAttribute("list");
  expect(listId).toBeTruthy();
  expect(await page.locator(`datalist[id="${listId}"] option`).evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value))).toEqual(["draft", "released"]);

  await lists.nth(4).click();
  await expect(page.getByRole("option")).toHaveText(["equals", "does not equal", "is set", "is not set"]);
});
