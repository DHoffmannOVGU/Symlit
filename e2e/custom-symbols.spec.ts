import { expect, test, type Page } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";

// Full-stack: a type gets an icon from the full icon search and then a symbol
// uploaded into the metamodel, and a model that uses the type shows it.

const tankSvg =
  '<svg width="24" height="24"><script>window.hacked = true</script>' +
  '<path d="M6 3h12v18H6z" fill="none" stroke="#000" stroke-width="2" onclick="window.hacked = true"/></svg>';

const card = (page: Page, label: string) =>
  page.locator(".react-flow__node", { hasText: label }).getByTestId("element-card");

async function openStyling(page: Page, label: string) {
  await page.locator(".react-flow__node", { hasText: label }).dblclick();
  await expect(page.getByTestId("node-attribute-panel")).toBeVisible();
  await page.getByRole("tab", { name: "Styling" }).click();
}

async function saveDiagram(page: Page) {
  await page.getByTestId("button-save-diagram-header").click();
  await expect(page.getByTestId("button-save-diagram-header")).toBeDisabled();
}

test("a type takes any icon by search or an uploaded symbol, and its elements show it", async ({ page, request }) => {
  const metamodel = await createProjectWithViews(request, {
    name: "Brewery types",
    projectType: "metamodel",
    views: [
      {
        name: "Types",
        nodes: [
          {
            id: "tank",
            type: "partdef",
            position: { x: 80, y: 80 },
            // CookingPot is not among the bundled icons: it comes from the full set.
            data: { label: "Cellar tank", type: "Object", icon: "CookingPot", color: "#0369a1", attributes: [] },
          },
        ],
        edges: [],
      },
    ],
  });
  const { project: meta, firstViewId: metaViewId } = await metamodel.json();
  const flow = await (await request.get(`/api/views/${metaViewId}/flow`)).json();
  const model = await createProjectWithViews(request, {
    name: "Brewery",
    projectType: "instance",
    referencedMetamodels: [meta.id],
    views: [
      {
        name: "Cellar",
        nodes: [
          {
            id: "t1",
            type: "part",
            position: { x: 80, y: 80 },
            data: { label: "Tank 1", type: "Cellar tank", typeId: `mm:${meta.id}:${flow.nodes[0].id}`, inheritStyle: true, attributes: [] },
          },
        ],
        edges: [],
      },
    ],
  });
  const { project: inst, firstViewId: instViewId } = await model.json();

  await page.goto(`/project/${meta.id}/view/${metaViewId}`);
  // An icon name outside the bundled list is drawn, not replaced by the box.
  await expect(card(page, "Cellar tank").locator("svg.lucide-cooking-pot")).toBeVisible();

  // Search finds icons that are not in the short list.
  await openStyling(page, "Cellar tank");
  await page.getByTestId("button-pick-icon").click();
  await expect(page.getByTestId("button-icon-Cylinder")).toHaveCount(0);
  await page.getByTestId("input-icon-search").fill("cylin");
  await page.getByTestId("button-icon-Cylinder").click();
  await expect(page.getByTestId("style-preview").locator("svg.lucide-cylinder")).toBeVisible();

  // Upload a symbol: it is selected, named after the file and drawn in the type's colour.
  await page.getByTestId("input-icon-search").fill("");
  await page.getByTestId("input-upload-symbol").setInputFiles({
    name: "cellar-tank.svg",
    mimeType: "image/svg+xml",
    buffer: Buffer.from(tankSvg),
  });
  await expect(page.getByTestId("input-symbol-name")).toHaveValue("cellar tank");
  await expect(page.getByTestId("switch-symbol-follow-colour")).toBeChecked();
  const previewSymbol = page.getByTestId("style-preview").locator("[data-symbol]");
  await expect(previewSymbol).toBeVisible();
  // The symbol takes the colour's ink: sky-700 mixed 28% toward black in the light theme.
  await expect(previewSymbol).toHaveCSS("background-color", "color(srgb 0.00847059 0.296471 0.454588)");
  expect(await previewSymbol.evaluate((element) => getComputedStyle(element).maskImage)).toContain("data:image/svg+xml");

  const stored = (await (await request.get(`/api/projects/${meta.id}`)).json()).symbols;
  expect(stored).toHaveLength(1);
  expect(stored[0].data).toContain('viewBox="0 0 24 24"');
  expect(stored[0].data).not.toMatch(/script|onclick/);

  // Rename it, and show it in its own colours instead.
  await page.getByTestId("input-symbol-name").fill("Tank");
  await page.getByTestId("input-symbol-name").press("Enter");
  await expect(page.getByTestId("button-pick-icon")).toContainText("Tank");
  await page.getByTestId("switch-symbol-follow-colour").click();
  await expect(previewSymbol).toHaveCSS("background-image", /data:image\/svg\+xml/);
  await page.keyboard.press("Escape");

  await page.getByTestId("button-save-attributes").click();
  await expect(card(page, "Cellar tank").locator("[data-symbol]")).toBeVisible();
  await saveDiagram(page);

  // The model's elements show the metamodel's symbol.
  await page.goto(`/project/${inst.id}/view/${instViewId}`);
  await expect(card(page, "Tank 1").locator("[data-symbol]")).toHaveCSS("background-image", /data:image\/svg\+xml/);
  expect(await page.evaluate(() => (window as unknown as { hacked?: boolean }).hacked)).toBeUndefined();

  // Deleting the symbol asks once; elements that used it fall back to the box.
  await page.goto(`/project/${meta.id}/view/${metaViewId}`);
  await openStyling(page, "Cellar tank");
  await page.getByTestId("button-pick-icon").click();
  await page.getByTestId("button-delete-symbol").click();
  await expect(page.getByTestId("button-delete-symbol")).toContainText("Delete for all elements?");
  await page.getByTestId("button-delete-symbol").click();
  await expect(page.getByTestId("symbol-settings")).toHaveCount(0);
  await expect(page.getByTestId("style-preview").locator("svg.lucide-box")).toBeVisible();
  await expect.poll(async () => (await (await request.get(`/api/projects/${meta.id}`)).json()).symbols).toEqual([]);
});
