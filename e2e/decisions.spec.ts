import { expect, test, type Page } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";

// Full-stack: an element marked as a decision, outcomes on the relationships
// that leave it, the steps behind an outcome that does not hold are faded and
// left out of what is added up along the sequence (#219).

const number = (name: string, value: string) => ({ id: name, name, type: "number", value, unit: "" });
const step = (id: string, cost: string, x: number, y = 200, extra: unknown[] = []) => ({
  id,
  type: "part",
  position: { x, y },
  data: { label: id, type: "Behavior", attributes: [number("cost", cost), ...extra] },
});
const then = (source: string, target: string, outcome?: string) => ({
  id: `${source}-${target}`,
  source,
  target,
  edgeType: "association",
  data: { label: "followed by", edgeType: "association", ...(outcome ? { outcome } : {}) },
});

const openElement = async (page: Page, label: string) => {
  await expect(async () => {
    await page.locator(".react-flow__node", { hasText: label }).first().dblclick({ position: { x: 16, y: 16 } });
    await expect(page.getByTestId("node-attribute-panel")).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10_000 });
};

test("a decision's outcome decides which steps are reached", async ({ page, request }) => {
  const created = await createProjectWithViews(request, {
    name: "Lunar mission",
    projectType: "instance",
    views: [
      {
        name: "Sequence",
        nodes: [
          step("Start", "10", 0, 200, [
            { id: "total", name: "total", type: "related", value: "", formula: 'sum([cost] along "followed by")' },
          ]),
          step("Check", "0", 300, 200, [number("remaining", "1450")]),
          step("Landing", "500", 600),
          step("Return", "100", 600, 500),
        ],
        edges: [
          then("Start", "Check"),
          then("Check", "Landing"),
          then("Check", "Return", "otherwise"),
          then("Landing", "Return"),
        ],
      },
    ],
  });
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);

  // Mark the step as a decision.
  await openElement(page, "Check");
  await page.getByTestId("checkbox-element-decision").click();
  await page.getByTestId("button-save-attributes").click();
  await expect(page.locator(".react-flow__node", { hasText: "Check" }).getByTestId("element-decision-marker")).toBeVisible();

  // Its relationship to the landing gets an outcome.
  const panel = page.getByTestId("edge-attribute-panel");
  await expect(async () => {
    await page.locator('.react-flow__edge[data-id*="Check-Landing"] .react-flow__edge-path').dblclick({ force: true });
    await expect(panel).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10_000 });
  await panel.getByTestId("input-edge-outcome").fill("[remaining] >=");
  await expect(panel.getByTestId("text-edge-outcome-help")).toContainText("The condition is incomplete");
  await panel.getByTestId("input-edge-outcome").fill("[remaining] >= 3970");
  await panel.getByTestId("button-save-edge").click();
  await expect(page.getByTestId("edge-outcome-label").filter({ hasText: "[remaining] >= 3970" })).toBeVisible();

  // 1,450 is not enough: the landing is not reached, the sequence goes straight home.
  const landing = page.locator(".react-flow__node", { hasText: "Landing" }).getByTestId("element-card");
  await expect(landing).toHaveAttribute("data-not-reached", "true");
  await expect(page.locator(".react-flow__node", { hasText: "Return" }).getByTestId("element-card")).not.toHaveAttribute("data-not-reached", "true");

  await page.getByTestId("button-toolbar-validate").click();
  await expect(page.getByTestId("validation-results")).not.toContainText("outcome");
});
