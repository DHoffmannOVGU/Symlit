import { expect, test } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";

/** The experiment "Which one is different?": what sets three pumps apart becomes an attribute of all of them. */
test("a difference between three becomes an attribute, with a value for every element", async ({ page, request }) => {
  const attributes = [{ id: "power", name: "power", type: "number", value: "", unit: "kW" }];
  const metamodel = await (
    await createProjectWithViews(request, {
      name: `Pumping ${Date.now()}`,
      projectType: "metamodel",
      views: [{ name: "Types", nodes: [{ id: "pump", type: "partdef", position: { x: 0, y: 0 }, data: { label: "Pump", type: "Part Definition", attributes } }], edges: [] }],
    })
  ).json();
  const [types] = await (await request.get(`/api/projects/${metamodel.project.id}/views`)).json();
  const typeFlow = async () => (await request.get(`/api/views/${types.id}/flow`)).json();
  const typeId = `mm:${metamodel.project.id}:${(await typeFlow()).nodes[0].id}`;
  const pump = (name: string, index: number) => ({
    id: name,
    type: "part",
    position: { x: index * 200, y: 0 },
    data: { label: name, type: "Pump", typeId, attributes: attributes.map((attribute) => ({ ...attribute, value: "5" })) },
  });
  const model = await (
    await createProjectWithViews(request, {
      name: `Pumps ${Date.now()}`,
      projectType: "instance",
      referencedMetamodels: [metamodel.project.id],
      views: [{ name: "All", nodes: ["Loud 1", "Loud 2", "Quiet 1", "Quiet 2", "Odd"].map(pump), edges: [] }],
    })
  ).json();

  await page.goto(`/project/${model.project.id}`);
  await page.getByTestId("button-open-different").click();
  const cards = page.getByTestId("card-element");
  await expect(cards).toHaveCount(3);
  // Three of which exactly one is quiet.
  await expect(async () => {
    const quiet = await cards.filter({ hasText: "Quiet" }).count();
    if (quiet !== 1 || (await cards.filter({ hasText: "Odd" }).count()) > 0) await page.getByTestId("button-other-three").click();
    expect(await cards.filter({ hasText: "Loud" }).count()).toBe(2);
    expect(await cards.filter({ hasText: "Quiet" }).count()).toBe(1);
  }).toPass({ intervals: [50] });
  await cards.filter({ hasText: "Quiet" }).click();
  await page.getByTestId("input-words-a").fill("a nuisance");
  await page.getByTestId("input-words-b").fill("not heard");
  await page.getByTestId("input-difference-name").fill("noise");
  await page.getByTestId("button-sort").click();
  for (let left = 2; left > 0; left -= 1) {
    const name = await page.getByTestId("card-current").textContent();
    await page.keyboard.press(name === "Odd" ? "ArrowDown" : "ArrowRight");
  }
  await expect(page.getByTestId("text-match")).toContainText("Nothing in the model says this");
  await page.getByTestId("button-done").click();
  await expect(page.getByTestId("list-distinctions")).toContainText("New");
  await page.getByTestId("button-keep").click();
  await expect(page.getByTestId("list-distinctions")).toContainText("In the model now, as “noise”");

  const noise = (node: { data: { attributes: Array<{ name: string }> } }) => node.data.attributes.find(({ name }) => name === "noise") as Record<string, unknown> | undefined;
  expect(noise((await typeFlow()).nodes[0])).toMatchObject({ type: "list", options: ["a nuisance", "not heard"], value: "" });
  const flow = await (await request.get(`/api/views/${model.firstViewId}/flow`)).json();
  const values = Object.fromEntries(flow.nodes.map((node: Parameters<typeof noise>[0] & { data: { label: string } }) => [node.data.label, noise(node)?.value]));
  expect(values).toEqual({ "Loud 1": "a nuisance", "Loud 2": "a nuisance", "Quiet 1": "not heard", "Quiet 2": "not heard", Odd: "" });
});
