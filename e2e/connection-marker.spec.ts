import { expect, test } from "@playwright/test";

// While a relationship is drawn, a "+" beside the pointer says that letting go here creates a new
// element. It shows over empty canvas and not over a card, where letting go relates to that card.

test("the create marker shows over empty canvas and not over a card", async ({ page, request }) => {
  const project = await (
    await request.post("/api/projects", { data: { name: "Marker", projectType: "metamodel" } })
  ).json();
  const view = await (await request.post(`/api/projects/${project.id}/views`, { data: { name: "Main" } })).json();
  const nodes = [
    { id: `a-${project.id}`, type: "partdef", position: { x: 0, y: 0 }, data: { label: "Alpha", attributes: [] } },
    {
      id: `b-${project.id}`,
      type: "partdef",
      position: { x: 500, y: 0 },
      data: { label: "Beta", attributes: [], _nodeStyle: { width: 420, height: 320 } },
    },
  ];
  expect((await request.post(`/api/views/${view.id}/sync`, { data: { nodes, edges: [] } })).ok()).toBe(true);
  await page.goto(`/project/${project.id}/view/${view.id}`);
  const alpha = page.locator(`.react-flow__node[data-id="${nodes[0].id}"]`);
  const beta = page.locator(`.react-flow__node[data-id="${nodes[1].id}"]`);
  await expect(beta).toBeVisible();
  let last = "";
  await expect
    .poll(async () => {
      const box = JSON.stringify(await beta.boundingBox());
      const still = box === last;
      last = box;
      return still;
    }, { intervals: [150] })
    .toBe(true);

  const marker = page.locator(".react-flow__connection circle");
  const handle = (await alpha.locator('.react-flow__handle[data-handlepos="bottom"]').boundingBox())!;
  const card = (await beta.boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();

  // Well inside the big card, away from its handles; the pointer rests there longer than the marker waits.
  const inside = { x: card.x + card.width * 0.3, y: card.y + card.height * 0.3 };
  await page.mouse.move(inside.x, inside.y, { steps: 8 });
  await page.waitForTimeout(500);
  await expect(marker).toHaveCount(0);

  // Empty canvas, below both cards.
  const empty = { x: handle.x, y: card.y + card.height + 60 };
  await page.mouse.move(empty.x, empty.y, { steps: 8 });
  await expect(marker).toHaveCount(1);
  await page.mouse.up();
});
