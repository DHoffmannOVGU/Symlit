import { expect, test, type Page } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";
import { saveEditor } from "./support/tutorial";

// A key typed in the table redraws the row it is typed in, not all of them (#682), and what the
// table offers the other rows still follows the elements (#657).

const boat = (id: string, label: string, x: number, attributes: object[] = []) => ({ id, type: "part", position: { x, y: 0 }, data: { label, type: "Object", attributes } });
const row = (page: Page, name: string) => page.locator(`[data-testid="table-element-row"][data-element-name="${name}"]`);
const cell = (page: Page, name: string, attribute: string) => row(page, name).getByTestId(`table-attribute-${attribute}`);

/**
 * The rows drawn again while `act` runs, by name. React keeps the props a DOM element was last
 * drawn with on the element itself, and a row drawn again has new ones (its handlers are made anew).
 */
async function rowsRedrawnBy(page: Page, act: () => Promise<void>) {
  const compare = (remember: boolean) =>
    page.getByTestId("table-element-row").evaluateAll((rows, remember) => {
      const store = window as unknown as { __drawn?: Map<Element, unknown> };
      const propsOf = (element: Element) => {
        const key = Object.keys(element).find((name) => name.startsWith("__reactProps$"));
        if (!key) throw new Error("React no longer keeps an element's props under __reactProps$");
        return (element as unknown as Record<string, unknown>)[key];
      };
      const before = store.__drawn;
      if (remember) store.__drawn = new Map(rows.map((element) => [element, propsOf(element)]));
      return rows.filter((element) => before?.get(element) !== propsOf(element)).map((element) => element.getAttribute("data-element-name"));
    }, remember);
  await compare(true);
  await act();
  return compare(false);
}

async function openBoats(page: Page, request: Parameters<typeof createProjectWithViews>[0]) {
  const created = await createProjectWithViews(request, {
    name: "Rowing club",
    projectType: "instance",
    views: [
      {
        name: "Boats",
        nodes: [
          boat("four", "Four", 0, [{ id: "year", name: "Year", type: "number", value: "2016", visibility: "public" }]),
          boat("eight", "Eight", 300),
          boat("pair", "Pair", 600),
        ],
        edges: [],
      },
    ],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
  await page.getByTestId("button-toolbar-table").click();
  await expect(page.getByTestId("table-element-row")).toHaveCount(3);
}

test("typing a name or a value redraws only the row it is typed in (#682)", async ({ page, request }) => {
  await openBoats(page, request);

  await row(page, "Four").locator("input").first().click();
  await page.keyboard.press("End");
  expect(
    await rowsRedrawnBy(page, async () => {
      await page.keyboard.type("s");
      await expect(row(page, "Fours")).toBeVisible();
    }),
  ).toEqual(["Fours"]);

  await cell(page, "Fours", "Year").locator("input").click();
  await page.keyboard.press("End");
  expect(
    await rowsRedrawnBy(page, async () => {
      await page.keyboard.type("5");
      await expect(cell(page, "Fours", "Year").locator("input")).toHaveValue("20165");
    }),
  ).toEqual(["Fours"]);
});

test("an attribute added while the table is open can be filled in for the others at once (#657)", async ({ page, request }) => {
  await openBoats(page, request);
  await row(page, "Four").getByRole("button", { name: "Edit" }).click();
  await page.getByTestId("button-add-attribute").click();
  await expect(page.getByTestId("input-attr-name-1")).toBeFocused();
  await page.keyboard.type("Price");
  await page.getByTestId("button-attribute-done").click();
  await saveEditor(page);
  await expect(page.getByTestId("table-attribute-column-Price")).toBeVisible();

  await cell(page, "Eight", "Price").locator("input").click();
  await page.keyboard.type("21000");
  await expect(cell(page, "Eight", "Price").locator("input")).toHaveValue("21000");
  await expect(page.getByTestId("table-add-to-all-Price")).toHaveText("Add to 1");
});
