import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

// The project list: search (name and description), sort (remembered in the
// browser), the All, Models and Metamodels tabs, recent projects, editing a
// project's name and description, and confirming a delete. Other specs add
// projects to the same workspace at the same time, so each test gives its
// projects a word of its own and searches for it.

const word = () => `w${randomUUID().slice(0, 8)}`;

async function project(
  request: APIRequestContext,
  data: { name: string; projectType: "metamodel" | "instance"; description?: string },
): Promise<{ id: number; name: string }> {
  return (await request.post("/api/projects", { data })).json();
}

/** The names of the project cards shown, top left to bottom right. */
const shownNames = (page: Page) =>
  page.locator('[data-testid^="card-project-"]').evaluateAll((cards) =>
    cards
      .filter((card) => (card as HTMLElement).offsetParent !== null)
      .map((card) => card.querySelector('a[aria-label^="Open project "]')!.textContent!.trim()),
  );

test("search finds projects by name or description, in any case; the tabs narrow by kind", async ({ page, request }) => {
  const key = word();
  await project(request, { name: `Pump station ${key}`, projectType: "instance" });
  await project(request, { name: "Brewery", projectType: "instance", description: `Brewing lager, see ${key.toUpperCase()}` });
  await project(request, { name: `Plant types ${key}`, projectType: "metamodel" });
  await project(request, { name: "Unrelated", projectType: "instance", description: "Nothing to find" });

  await page.goto("/projects");
  const search = page.getByTestId("input-search-projects");
  await search.fill(key);
  await expect.poll(() => shownNames(page).then((names) => names.sort())).toEqual(["Brewery", `Plant types ${key}`, `Pump station ${key}`]);

  // Upper case finds the same.
  await search.fill(key.toUpperCase());
  await expect.poll(() => shownNames(page).then((names) => names.length)).toBe(3);

  // The tabs keep the search and show one kind.
  await page.getByTestId("tab-metamodel").click();
  await expect.poll(() => shownNames(page)).toEqual([`Plant types ${key}`]);
  await page.getByTestId("tab-instance").click();
  await expect.poll(() => shownNames(page).then((names) => names.sort())).toEqual(["Brewery", `Pump station ${key}`]);
  await page.getByTestId("tab-all").click();
  await expect.poll(() => shownNames(page).then((names) => names.length)).toBe(3);

  // A word in no project shows none.
  await search.fill(`${key}-nothing`);
  await expect.poll(() => shownNames(page)).toEqual([]);
});

test("the sort order is chosen, applied and remembered after a reload", async ({ page, request }) => {
  const key = word();
  // Made in this order; then the first is edited, so it is the last edited.
  const first = await project(request, { name: `charlie ${key}`, projectType: "instance" });
  await project(request, { name: `alpha ${key}`, projectType: "instance" });
  await project(request, { name: `Bravo ${key}`, projectType: "instance" });
  await page.waitForTimeout(20);
  await request.patch(`/api/projects/${first.id}`, { data: { description: "Edited last" } });

  await page.goto("/projects");
  await page.getByTestId("input-search-projects").fill(key);
  const sort = page.getByTestId("select-sort-projects");

  // Last edited first is the default.
  await expect(sort).toHaveText("Last edited first");
  await expect.poll(() => shownNames(page)).toEqual([`charlie ${key}`, `Bravo ${key}`, `alpha ${key}`]);

  // Name: A to Z, whatever the case (a plain comparison would put "Bravo" before "alpha").
  await sort.click();
  await page.getByRole("option", { name: "Name (A–Z)" }).click();
  await expect.poll(() => shownNames(page)).toEqual([`alpha ${key}`, `Bravo ${key}`, `charlie ${key}`]);

  // Newest first: the order they were made in, the edit does not count.
  await sort.click();
  await page.getByRole("option", { name: "Newest first" }).click();
  await expect.poll(() => shownNames(page)).toEqual([`Bravo ${key}`, `alpha ${key}`, `charlie ${key}`]);

  // Remembered in this browser.
  await page.reload();
  await page.getByTestId("input-search-projects").fill(key);
  await expect(sort).toHaveText("Newest first");
  await expect.poll(() => shownNames(page)).toEqual([`Bravo ${key}`, `alpha ${key}`, `charlie ${key}`]);
});

test("recent projects list the projects opened last, latest first, and hide while searching", async ({ page, request }) => {
  const key = word();
  const pumps = await project(request, { name: `Pumps ${key}`, projectType: "instance" });
  const valves = await project(request, { name: `Valves ${key}`, projectType: "instance" });
  const tanks = await project(request, { name: `Tanks ${key}`, projectType: "instance" });

  const recentIds = () =>
    page.locator('[data-testid^="recent-project-"]').evaluateAll((cards) => cards.map((card) => Number(card.getAttribute("data-testid")!.split("-").pop())));

  // A new browser has none.
  await page.goto("/projects");
  await expect(page.getByTestId("input-search-projects")).toBeVisible();
  expect(await recentIds()).toEqual([]);

  // Opened from its card, and by its address.
  await page.getByTestId(`card-project-${pumps.id}`).getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/project/${pumps.id}`));
  await page.goto(`/project/${valves.id}`);
  await expect(page.getByText(`Valves ${key}`).first()).toBeVisible();
  await page.goto("/projects");
  await expect.poll(recentIds).toEqual([valves.id, pumps.id]);
  expect(await recentIds()).not.toContain(tanks.id);

  // Opening one again moves it to the front, once.
  await page.getByTestId(`recent-project-${pumps.id}`).getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/project/${pumps.id}`));
  await page.goto("/projects");
  await expect.poll(recentIds).toEqual([pumps.id, valves.id]);

  // A deleted project leaves the list.
  await request.delete(`/api/projects/${valves.id}`);
  await page.reload();
  await expect.poll(recentIds).toEqual([pumps.id]);

  // While searching, or on another tab, only the results show.
  await page.getByTestId("input-search-projects").fill(key);
  await expect(page.getByTestId(`recent-project-${pumps.id}`)).toHaveCount(0);
  await page.getByTestId("input-search-projects").fill("");
  await expect(page.getByTestId(`recent-project-${pumps.id}`)).toBeVisible();
  await page.getByTestId("tab-instance").click();
  await expect(page.getByTestId(`recent-project-${pumps.id}`)).toHaveCount(0);
});

test("a project's name and description are edited from its card, and a delete is confirmed first", async ({ page, request }) => {
  const key = word();
  const pumps = await project(request, { name: `Pumps ${key}`, projectType: "instance", description: "Old text" });

  await page.goto("/projects");
  await page.getByTestId("input-search-projects").fill(key);
  const card = page.getByTestId(`card-project-${pumps.id}`);
  await card.hover();
  await page.getByTestId(`button-edit-project-${pumps.id}`).click();
  await expect(page.getByTestId("input-edit-project-name")).toHaveValue(`Pumps ${key}`);
  await expect(page.getByTestId("textarea-edit-project-description")).toHaveValue("Old text");
  await page.getByTestId("input-edit-project-name").fill(`  Pump room ${key}  `);
  await page.getByTestId("textarea-edit-project-description").fill("Where the pumps stand");
  await page.getByTestId("button-save-project-changes").click();
  await expect(page.getByTestId("input-edit-project-name")).toBeHidden();

  const saved = await (await request.get(`/api/projects/${pumps.id}`)).json();
  expect(saved.name).toBe(`Pump room ${key}`);
  expect(saved.description).toBe("Where the pumps stand");
  await expect(card).toContainText(`Pump room ${key}`);
  await expect(card).toContainText("Where the pumps stand");

  // An empty name cannot be saved.
  await card.hover();
  await page.getByTestId(`button-edit-project-${pumps.id}`).click();
  await page.getByTestId("input-edit-project-name").fill("   ");
  await expect(page.getByTestId("button-save-project-changes")).toBeDisabled();
  await page.getByTestId("input-edit-project-name").press("Enter");
  await page.getByTestId("button-cancel-edit-project").click();
  expect((await (await request.get(`/api/projects/${pumps.id}`)).json()).name).toBe(`Pump room ${key}`);

  // Delete: Cancel keeps the project, Delete removes it.
  await card.hover();
  await page.getByTestId(`button-delete-project-${pumps.id}`).click();
  await expect(page.getByRole("alertdialog")).toContainText(`Pump room ${key}`);
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
  expect((await request.get(`/api/projects/${pumps.id}`)).status()).toBe(200);
  await expect(card).toBeVisible();

  await card.hover();
  await page.getByTestId(`button-delete-project-${pumps.id}`).click();
  await page.getByTestId("button-confirm-delete").click();
  await expect(card).toHaveCount(0);
  expect((await request.get(`/api/projects/${pumps.id}`)).status()).toBe(404);
});
