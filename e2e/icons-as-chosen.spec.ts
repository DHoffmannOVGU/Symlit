import { expect, test, type Page } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";
import { card, waitForStillCanvas } from "./support/tutorial";

// Icons, symbols and texts on a solid fill are drawn as they were chosen.

const tank = { id: "tanksymbol", name: "Tank", kind: "svg", data: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M6 3h12v18H6z"/></svg>' };

test("the menu at the end of a drawn line shows each type's own icon", async ({ page, request }) => {
  const type = (id: string, label: string, icon: string, x: number) => ({
    id, type: "partdef", position: { x, y: 80 }, data: { label, type: "Object", icon, attributes: [] },
  });
  const metamodel = await createProjectWithViews(request, {
    name: "Kitchen types",
    projectType: "metamodel",
    views: [{ name: "Types", nodes: [type("pot", "Pot", "CookingPot", 0), type("tank", "Tank", "custom:tanksymbol", 400)], edges: [] }],
  });
  const { project: types } = await metamodel.json();
  const kept = await request.patch(`/api/projects/${types.id}`, { data: { symbols: [tank] } });
  expect(kept.ok(), await kept.text()).toBeTruthy();
  const model = await createProjectWithViews(request, {
    name: "Kitchen",
    projectType: "instance",
    referencedMetamodels: [types.id],
    views: [{ name: "Main", nodes: [{ id: "a", type: "part", position: { x: 0, y: 200 }, data: { label: "Stove", type: "Object", attributes: [] } }], edges: [] }],
  });
  const { project, firstViewId } = await model.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await waitForStillCanvas(page);
  const handle = (await page.locator('.react-flow__node .react-flow__handle[data-handlepos="bottom"]').boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + 10, handle.y + 120, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByText("Create element", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Pot", exact: true }).locator("svg.lucide-cooking-pot")).toBeVisible();
  await expect(page.getByRole("button", { name: /Tank$/ }).locator('[data-symbol="tanksymbol"]')).toBeVisible();
});

test("the text on a solid fill stays readable when a rule is broken", async ({ page, request }) => {
  const solid = (id: string, color: string, x: number) => ({
    id, type: "part", position: { x, y: 200 },
    data: {
      label: id, type: "Object", typeId: "__default_part__", inheritStyle: false, icon: "Box", color, fill: "solid",
      attributes: [{ id: "load", name: "load", type: "number", value: "9", unit: "" }],
    },
  });
  const created = await createProjectWithViews(request, {
    name: "Loads",
    projectType: "instance",
    views: [{ name: "Main", nodes: [solid("Navy", "#1e3a8a", 0), solid("Cream", "#fef3c7", 400)], edges: [] }],
  });
  const { project, firstViewId } = await created.json();
  const textOn = (name: string) =>
    card(page, name).getByTestId("element-card").evaluate((element) => getComputedStyle(element).getPropertyValue("--on-solid"));
  const [white, black] = ["255 255 255", "11 17 32"];
  for (const severity of ["warning", "error"]) {
    const rule = { id: "r", name: "Above 5", enabled: true, targetType: "all", expression: "[load] > 5", outcome: { kind: "issue", severity } };
    const saved = await request.patch(`/api/views/${firstViewId}`, { data: { modelRules: [rule] } });
    expect(saved.ok(), await saved.text()).toBeTruthy();
    await page.goto(`/project/${project.id}/view/${firstViewId}`);
    await waitForStillCanvas(page);
    await page.getByTestId("button-toolbar-validate").click();
    await expect(page.locator(".validation-issue")).toHaveCount(2);
    expect(await textOn("Navy"), severity).toBe(white);
    expect(await textOn("Cream"), severity).toBe(black);
  }
});

test.describe("an uploaded SVG", () => {
  const svg = (inside: string, size = 'viewBox="0 0 24 24"') => `<svg xmlns="http://www.w3.org/2000/svg" ${size}>${inside}</svg>`;
  const square = "M6 3h12v18H6z";

  async function upload(page: Page, name: string, source: string) {
    await page.getByTestId("input-upload-symbol").setInputFiles({ name: `${name}.svg`, mimeType: "image/svg+xml", buffer: Buffer.from(source) });
    await expect(page.getByTestId("input-symbol-name")).toHaveValue(name);
  }

  test.beforeEach(async ({ page, request }) => {
    const created = await createProjectWithViews(request, {
      name: "Symbols",
      projectType: "metamodel",
      views: [{ name: "Types", nodes: [{ id: "t", type: "partdef", position: { x: 0, y: 0 }, data: { label: "Vessel", type: "Object", attributes: [] } }], edges: [] }],
    });
    const { project, firstViewId } = await created.json();
    await page.goto(`/project/${project.id}/view/${firstViewId}`);
    await page.locator(".react-flow__node", { hasText: "Vessel" }).dblclick();
    await page.getByRole("tab", { name: "Styling" }).click();
    await page.getByTestId("button-pick-icon").click();
  });

  test("takes the element's colour only when it has a single one", async ({ page }) => {
    const follows = page.getByTestId("switch-symbol-follow-colour");
    // A shape without a fill is black, so black and red are two colours.
    await upload(page, "black and red", svg(`<path d="${square}"/><path d="${square}" fill="red"/>`));
    await expect(follows).not.toBeChecked();
    await upload(page, "all black", svg(`<path d="${square}"/><path d="${square}" fill="#000" stroke="black"/>`));
    await expect(follows).toBeChecked();
    await upload(page, "red by group", svg(`<g fill="red"><path d="${square}"/></g>`));
    await expect(follows).toBeChecked();
    // What a clip path holds is not painted.
    await upload(page, "red and clipped", svg(`<clipPath id="c"><rect width="9" height="9" fill="white"/></clipPath><g fill="red" clip-path="url(#c)"><path d="${square}"/></g>`));
    await expect(follows).toBeChecked();
  });

  test("too long to keep becomes a picture of full size, however small it says it is", async ({ page }) => {
    const many = Array.from({ length: 900 }, (_, i) => `<path d="M${i % 24} ${i % 23}h1v1z" fill="red"/>`).join("");
    await upload(page, "detailed", svg(many, 'width="24" height="24"'));
    const size = await page.getByTestId("style-preview").locator("[data-symbol]").evaluate(async (element) => {
      const style = getComputedStyle(element);
      const source = /url\("(data:image\/png[^"]+)"\)/.exec(`${style.maskImage} ${style.backgroundImage}`)![1];
      const image = new Image();
      image.src = source;
      await image.decode();
      return [image.naturalWidth, image.naturalHeight];
    });
    expect(size).toEqual([64, 64]);
  });
});
