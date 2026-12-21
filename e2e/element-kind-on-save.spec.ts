import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";

// Saving an element in its panel. In a metamodel, an element given a built-in kind's name becomes
// an element of that kind. In an instance model the name is its type's, and a type may be called
// "Event" or "Need" too: the element must stay an instance element.

/** Opens the element's panel (unless it is open: `label` null), saves it, then saves the diagram. */
async function saveInPanel(page: Page, label: string | null) {
  if (label) await page.locator(".react-flow__node", { hasText: label }).dblclick();
  await expect(page.getByTestId("node-attribute-panel")).toBeVisible();
  await page.getByTestId("button-save-attributes").click();
  await page.getByTestId("button-save-diagram-header").click();
  await expect(page.getByTestId("button-save-diagram-header")).toBeDisabled();
}

const storedNodes = async (request: APIRequestContext, viewId: number) =>
  (await (await request.get(`/api/views/${viewId}/flow`)).json()).nodes as Array<{ type: string; data: { label: string; icon?: string } }>;

test("an instance element typed by a type named like a built-in kind stays an instance element", async ({ page, request }) => {
  const metamodel = await createProjectWithViews(request, {
    name: "Operations types",
    projectType: "metamodel",
    views: [{
      name: "Types",
      nodes: [{ id: "event", type: "eventdef", position: { x: 80, y: 80 }, data: { label: "Event", type: "Event", icon: "Radio", attributes: [] } }],
      edges: [],
    }],
  });
  const { project: meta, firstViewId: metaViewId } = await metamodel.json();
  const metaFlow = await (await request.get(`/api/views/${metaViewId}/flow`)).json();
  const instance = await createProjectWithViews(request, {
    name: "Operations",
    projectType: "instance",
    referencedMetamodels: [meta.id],
    views: [{
      name: "Operations",
      nodes: [{
        id: "outage",
        type: "part",
        position: { x: 80, y: 80 },
        data: { label: "Outage", type: "Event", typeId: `mm:${meta.id}:${metaFlow.nodes[0].id}`, inheritStyle: true, attributes: [] },
      }],
      edges: [],
    }],
  });
  const { project, firstViewId } = await instance.json();

  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await saveInPanel(page, "Outage");
  expect((await storedNodes(request, firstViewId))[0].type).toBe("part");
});

test("in a metamodel, an element renamed to a built-in kind becomes one, with the kind's icon", async ({ page, request }) => {
  const metamodel = await createProjectWithViews(request, {
    name: "Kinds",
    projectType: "metamodel",
    views: [{
      name: "Types",
      nodes: [{ id: "alarm", type: "partdef", position: { x: 80, y: 80 }, data: { label: "Alarm", type: "Object", attributes: [] } }],
      edges: [],
    }],
  });
  const { project, firstViewId } = await metamodel.json();

  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  await page.locator(".react-flow__node", { hasText: "Alarm" }).dblclick();
  await page.getByTestId("select-node-type").click();
  await page.getByRole("option", { name: "Event (Default)" }).click();
  await saveInPanel(page, null);
  const [alarm] = await storedNodes(request, firstViewId);
  expect(alarm.type).toBe("eventdef");
  expect(alarm.data.icon).toBe("Radio");
});
