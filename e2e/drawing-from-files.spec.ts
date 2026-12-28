import { expect, test, type Page } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";

// How colours and symbols from a project file are drawn.

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">';
const ten = (part: string) => part.repeat(10);
const levels = (level: (index: number) => string) => [1, 2, 3, 4, 5, 6, 7, 8].map(level).join("");

const repeated = `${SVG}<defs><path id="a0" d="M0 0h1v1z"/>${levels((n) => `<g id="a${n}">${ten(`<use href="#a${n - 1}"/>`)}</g>`)}</defs><use href="#a8"/></svg>`;
const masked =
  `${SVG}<style>${levels((n) => `.c${n}{mask:url(#m${n - 1})}`)}</style><mask id="m0"><path d="M0 0h9v9z"/></mask>` +
  `${levels((n) => `<mask id="m${n}">${ten(`<path class="c${n}" d="M0 0h9v9z"/>`)}</mask>`)}<path d="M0 0h9v9z" mask="url(#m8)"/></svg>`;
const ordinary =
  `${SVG}<style>.cut{clip-path:url(#round)}</style><defs><clipPath id="round"><circle cx="5" cy="5" r="5"/></clipPath><path id="bar" d="M0 0h10v2H0z"/></defs>` +
  '<g class="cut"><use href="#bar"/><use href="#bar" y="4"/><use href="#bar" y="8"/></g></svg>';

const element = (id: string, x: number, icon?: string) => ({
  id,
  type: "part",
  position: { x, y: 80 },
  data: { label: id, attributes: [], inheritStyle: false, ...(icon ? { icon } : {}) },
});

async function openModel(page: Page, project: { id: number }, viewId: number) {
  await page.goto(`/project/${project.id}/view/${viewId}`);
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
}

test("a relationship is drawn in a plain colour", async ({ page, request }) => {
  const asked: string[] = [];
  await page.route("**/elsewhere.test/**", (route) => {
    asked.push(route.request().url());
    return route.abort();
  });
  const created = await createProjectWithViews(request, {
    name: "Colours from a file",
    projectType: "instance",
    views: [
      {
        name: "Main",
        nodes: [element("a", 80), element("b", 480)],
        edges: [
          { id: "ab", source: "a", target: "b", data: { edgeType: "association", animated: true, strokeColor: "url(http://elsewhere.test/a.svg#p)" } },
          { id: "ba", source: "b", target: "a", data: { edgeType: "association", strokeColor: "#ef4444" } },
        ],
      },
    ],
  });
  const { project, firstViewId } = await created.json();
  await openModel(page, project, firstViewId);
  const strokes = page.locator(".react-flow__edge-path");
  await expect(strokes).toHaveCount(2);
  const styles = await strokes.evaluateAll((paths) => paths.map((path) => (path as SVGElement).style.stroke).sort());
  expect(styles).toEqual(["hsl(var(--muted-foreground))", "rgb(239, 68, 68)"]);
  await page.waitForLoadState("networkidle");
  expect(asked).toEqual([]);
});

for (const [name, data] of [["copies", repeated], ["masks", masked]] as const) {
  test(`a symbol with too many ${name} shows the box, and an ordinary one is drawn`, async ({ page, request }) => {
    const created = await createProjectWithViews(request, {
      name: "Symbols from a file",
      projectType: "instance",
      views: [{ name: "Main", nodes: [element("a", 80, "custom:heavy"), element("b", 480, "custom:plain")], edges: [] }],
    });
    const { project, firstViewId } = await created.json();
    const symbols = [
      { id: "heavy", name: "Heavy", kind: "svg", data, followColour: false },
      { id: "plain", name: "Plain", kind: "svg", data: ordinary, followColour: false },
    ];
    expect((await request.patch(`/api/projects/${project.id}`, { data: { symbols } })).ok()).toBe(true);
    await openModel(page, project, firstViewId);
    await expect(page.locator('.react-flow__node [data-symbol="plain"]')).toBeVisible();
    await expect(page.locator('.react-flow__node [data-symbol="heavy"]')).toHaveCount(0);
    await expect(page.locator(".react-flow__node", { hasText: "a" }).locator("svg.lucide-box").first()).toBeVisible();
  });
}
