import { expect, test, type Page } from "@playwright/test";
import { card, confirmSuggestion, connect, saveDiagram } from "./support/tutorial";
import { createWaterSupply } from "./support/water-supply";

// Full-stack: a relationship the metamodel allows only the other way round is
// drawn that way, and one it does not allow is said to be so (#500).

const notice = (page: Page, text: string) => page.getByRole("status").filter({ hasText: text }).first();

test("a line drawn against its direction is turned round and named, and says so", async ({ page, request }) => {
  const water = await createWaterSupply(request);
  await page.goto(water.url);
  await expect(card(page, "Town")).toBeVisible();

  await connect(page, "Town", "left", "Plant", "right");
  await expect(notice(page, "Drawn from Plant to Town")).toContainText('The metamodel has "feeds" only in this direction, from Works to Zone.');
  await confirmSuggestion(page);
  await saveDiagram(page);
  expect(await water.issues()).toEqual([]);

  // One undo step takes the line back.
  await page.keyboard.press("Control+z");
  await expect(page.locator(".react-flow__edge")).toHaveCount(0);
});

test("a line the metamodel has in neither direction stays, and is said not to be allowed", async ({ page, request }) => {
  const water = await createWaterSupply(request);
  await page.goto(water.url);
  await expect(card(page, "Town")).toBeVisible();
  await connect(page, "Well", "bottom", "Town", "bottom");
  await expect(notice(page, "The metamodel does not allow this relationship")).toContainText("It has none between Source and Zone, in either direction.");
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
});

test("Reverse gives a line the name it has the other way round, and Validate says to reverse it", async ({ page, request }) => {
  const water = await createWaterSupply(request, [["Plant", "Well", ""]]);
  expect(await water.issues()).toEqual(['Relationship "unnamed" is not allowed for Works → Source. The metamodel has "feeds" the other way round, Source → Works: reverse it.']);

  await page.goto(water.url);
  await expect(card(page, "Town")).toBeVisible();
  const box = await page.locator(".react-flow__edge-path").first().evaluate((path) => {
    const { left, right, top, bottom } = path.getBoundingClientRect();
    return { x: (left + right) / 2, y: (top + bottom) / 2 };
  });
  await page.mouse.click(box.x, box.y);
  await page.locator('[title="Reverse direction"]').click();
  await expect(page.getByText("feeds", { exact: true })).toBeVisible();
  await saveDiagram(page);
  expect(await water.issues()).toEqual([]);
  // It is the metamodel's relationship, with its attribute.
  const graph = await (await request.get(`/api/projects/${water.projectId}/graph`)).json();
  expect(graph.relationships[0]).toMatchObject({ name: "feeds", attributes: [{ name: "length" }] });
});
