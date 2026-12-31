import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { createProjectWithViews } from "./support/create-project";

// Full-stack: an abstract type and role names set in the editor reach the
// Ecore export, and a model built on the metamodel exports as XMI.

async function saveDiagram(page: Page) {
  await page.getByTestId("button-save-diagram-header").click();
  await expect(page.getByTestId("button-save-diagram-header")).toBeDisabled();
}

async function download(page: Page, option: RegExp) {
  await page.getByTestId("button-export-project").click();
  await page.getByTestId("select-export-format").click();
  await page.getByRole("option", { name: option }).click();
  const started = page.waitForEvent("download");
  await page.getByRole("dialog").getByRole("button", { name: "Download" }).click();
  const file = await started;
  return { name: file.suggestedFilename(), body: await readFile((await file.path())!, "utf8") };
}

test("a metamodel with an abstract type and role names exports as Ecore, its model as XMI", async ({ page, request }) => {
  const metamodel = await createProjectWithViews(request, {
    name: "Plant types",
    projectType: "metamodel",
    views: [
      {
        name: "Types",
        nodes: [
          { id: "asset", type: "partdef", position: { x: 80, y: 60 }, data: { label: "Asset", type: "Object", attributes: [] } },
          { id: "machine", type: "partdef", position: { x: 80, y: 320 }, data: { label: "Machine", type: "Object", attributes: [] } },
          { id: "line", type: "partdef", position: { x: 520, y: 320 }, data: { label: "Line", type: "Object", attributes: [] } },
        ],
        edges: [
          { id: "gen", source: "machine", target: "asset", edgeType: "generalization", data: { edgeType: "generalization" } },
          { id: "has", source: "line", target: "machine", edgeType: "composition", data: { edgeType: "composition", label: "has", multiplicity: "1..*" } },
        ],
      },
    ],
  });
  const { project: meta, firstViewId: metaViewId } = await metamodel.json();
  const flow = await (await request.get(`/api/views/${metaViewId}/flow`)).json();
  const idOf = (label: string) => flow.nodes.find((node: { data: { label: string } }) => node.data.label === label).id;

  await page.goto(`/project/${meta.id}/view/${metaViewId}`);
  // Asset becomes abstract.
  await page.locator(".react-flow__node", { hasText: "Asset" }).dblclick();
  await page.getByTestId("checkbox-type-abstract").click();
  await page.getByTestId("button-save-attributes").click();
  // The composition gets role names.
  await page.locator('.react-flow__edge[data-id^="has-"] .react-flow__edge-path').dblclick({ force: true });
  await expect(page.getByTestId("edge-attribute-panel")).toBeVisible();
  await page.getByRole("tab", { name: "Multiplicity" }).click();
  await page.getByTestId("input-edge-source-role").fill("line");
  await page.getByTestId("input-edge-target-role").fill("machines");
  await page.getByTestId("button-save-edge").click();
  await saveDiagram(page);

  const ecore = await download(page, /Metamodel as Ecore/);
  expect(ecore.name).toBe("Plant_types.ecore");
  expect(ecore.body).toContain('<eClassifiers xsi:type="ecore:EClass" name="Asset" abstract="true" eSuperTypes="#//Element">');
  expect(ecore.body).toContain('name="Machine" eSuperTypes="#//Asset"');
  expect(ecore.body).toContain('name="machines" lowerBound="1" upperBound="-1" eType="#//Machine" containment="true" eOpposite="#//Machine/line"');

  // A model of the metamodel: the abstract type cannot be placed; the model exports as XMI.
  const instance = await createProjectWithViews(request, {
    name: "Plant 1",
    projectType: "instance",
    referencedMetamodels: [meta.id],
    views: [
      {
        name: "Plant",
        nodes: [
          { id: "l1", type: "part", position: { x: 80, y: 80 }, data: { label: "Line 1", type: "Line", typeId: `mm:${meta.id}:${idOf("Line")}`, attributes: [] } },
          { id: "m1", type: "part", position: { x: 420, y: 80 }, data: { label: "Press", type: "Machine", typeId: `mm:${meta.id}:${idOf("Machine")}`, attributes: [] } },
        ],
        edges: [{ id: "e1", source: "l1", target: "m1", edgeType: "composition", data: { edgeType: "composition", label: "has" } }],
      },
    ],
  });
  const { project: inst, firstViewId: instViewId } = await instance.json();
  await page.goto(`/project/${inst.id}/view/${instViewId}`);
  const assetRow = page.getByTestId(`button-insert-referenced-class-mm:${meta.id}:${idOf("Asset")}`);
  await expect(assetRow).toContainText("abstract");
  await expect(assetRow).toHaveAttribute("aria-disabled", "true");

  const xmi = await download(page, /Model as XMI/);
  expect(xmi.name).toBe("Plant_1.xmi");
  expect(xmi.body).toMatch(/<planttypes:Line xmi:id="[^"]+" name="Line 1">\s*<machines xsi:type="planttypes:Machine" xmi:id="[^"]+" name="Press"\/>/);
});

test("exported Ecore and XMI files import again from the project list", async ({ page, request }) => {
  const created = await createProjectWithViews(request, {
    name: "Round trip types",
    projectType: "metamodel",
    views: [
      {
        name: "Types",
        nodes: [
          { id: "cell", type: "partdef", position: { x: 80, y: 80 }, data: { label: "Cell", type: "Object", attributes: [{ id: "a-cap", name: "capacity", type: "number", unit: "pcs", value: "4" }] } },
          { id: "robot", type: "partdef", position: { x: 480, y: 80 }, data: { label: "Robot", type: "Performer", attributes: [] } },
        ],
        edges: [{ id: "uses", source: "cell", target: "robot", edgeType: "association", data: { edgeType: "association", label: "uses", multiplicity: "0..2" } }],
      },
    ],
  });
  const { project: meta, firstViewId } = await created.json();
  const flow = await (await request.get(`/api/views/${firstViewId}/flow`)).json();
  const cellId = flow.nodes.find((node: { data: { label: string } }) => node.data.label === "Cell").id;
  const ecore = await (await request.post(`/api/projects/${meta.id}/export`, { data: { format: "ecore" } })).text();
  const model = await createProjectWithViews(request, {
    name: "Round trip cell",
    projectType: "instance",
    referencedMetamodels: [meta.id],
    views: [{ name: "Cell", nodes: [{ id: "c1", type: "part", position: { x: 80, y: 80 }, data: { label: "Cell A", type: "Cell", typeId: `mm:${meta.id}:${cellId}`, attributes: [{ id: "a-cap", name: "capacity", type: "number", unit: "pcs", value: "6" }] } }], edges: [] }],
  });
  const { project: inst } = await model.json();
  const xmi = await (await request.post(`/api/projects/${inst.id}/export`, { data: { format: "xmi" } })).text();

  // The Ecore file: a new metamodel with the same types.
  await page.goto("/");
  await page.getByTestId("input-import-project").setInputFiles({ name: "Round_trip_types.ecore", mimeType: "application/xml", buffer: Buffer.from(ecore) });
  await expect(page).toHaveURL(/\/project\/\d+\/view\/\d+/);
  await expect(page.locator(".react-flow__node", { hasText: "Cell" })).toBeVisible();
  await expect(page.locator(".react-flow__node", { hasText: "Robot" })).toBeVisible();
  const importedId = Number(/\/project\/(\d+)/.exec(page.url())![1]);
  const again = await (await request.post(`/api/projects/${importedId}/export`, { data: { format: "ecore" } })).text();
  // The same classes come back; only the name (marked "imported", as the original is still here) and ids differ.
  const classes = (text: string) => text.slice(text.indexOf("<eClassifiers")).replace(/<details key="(id|project)" value="[^"]*"\/>\s*/g, "");
  expect(classes(again)).toBe(classes(ecore));

  // The XMI file alone: the workspace has its metamodel, so the model uses it.
  await page.goto("/");
  await page.getByTestId("input-import-project").setInputFiles({ name: "Round_trip_cell.xmi", mimeType: "application/xml", buffer: Buffer.from(xmi) });
  await expect(page).toHaveURL(/\/project\/\d+\/view\/\d+/);
  await expect(page.locator(".react-flow__node", { hasText: "Cell A" })).toBeVisible();
  const modelId = Number(/\/project\/(\d+)/.exec(page.url())![1]);
  const project = await (await request.get(`/api/projects/${modelId}`)).json();
  expect(project.referencedMetamodels).toEqual([meta.id]);
  const xmiAgain = await (await request.post(`/api/projects/${modelId}/export`, { data: { format: "xmi" } })).text();
  // The annotations at the end name the elements, whose ids are new; the diagram they hold is checked below.
  const elements = (text: string) => text.slice(0, text.indexOf("<ecore:EAnnotation")).replace(/<!--.*-->\n/g, "").replace(/xmi:id="[^"]*"/g, "");
  expect(elements(xmi)).toContain("<roundtriptypes:Cell");
  expect(elements(xmiAgain)).toBe(elements(xmi));
  const viewId = /\/view\/(\d+)/.exec(page.url())![1];
  const { nodes } = await (await request.get(`/api/views/${viewId}/flow`)).json();
  expect(nodes.map((node: { position: object }) => node.position)).toEqual([{ x: 80, y: 80 }]);
});

test("editing a metamodel's details keeps the namespace of the Ecore file it came from (#655)", async ({ page, request }) => {
  const name = `bikes${Date.now()}`;
  const nsURI = `http://city.example/${name}`;
  const ecore = `<ecore:EPackage xmlns:ecore="http://www.eclipse.org/emf/2002/Ecore" name="${name}" nsURI="${nsURI}" nsPrefix="b"><eClassifiers xsi:type="ecore:EClass" name="Station"/></ecore:EPackage>`;
  const { project } = await (await request.post("/api/projects/import-ecore", { data: { ecore } })).json();
  await page.goto("/");
  await page.getByTestId(`button-edit-project-${project.id}`).click();
  await page.getByTestId("textarea-edit-project-description").fill("Where the bikes stand");
  await page.getByTestId("textarea-edit-project-description").press("Tab");
  await page.getByRole("dialog").getByRole("button", { name: /^Save/ }).click();
  await expect(page.getByTestId("input-edit-project-name")).toBeHidden();
  const saved = await (await request.get(`/api/projects/${project.id}`)).json();
  expect(saved.description).toBe("Where the bikes stand");
  expect(saved.metamodelSetup.ecore).toEqual({ nsURI, nsPrefix: "b" });
});
