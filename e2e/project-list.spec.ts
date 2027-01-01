import { expect, test } from "@playwright/test";

test("project cards are real links, and deleting a metamodel in use names what depends on it", async ({ page, request }) => {
  const metamodel = await (
    await request.post("/api/projects", { data: { name: "List: types", projectType: "metamodel" } })
  ).json();
  const model = await (
    await request.post("/api/projects", {
      data: { name: "List: model", projectType: "instance", referencedMetamodels: [metamodel.id] },
    })
  ).json();

  await page.goto("/projects");
  const card = page.getByTestId(`card-project-${metamodel.id}`);
  await expect(card.getByRole("link", { name: "Open project List: types" })).toHaveAttribute(
    "href",
    `/project/${metamodel.id}`,
  );

  await card.hover();
  await page.getByTestId(`button-delete-project-${metamodel.id}`).click();
  await expect(page.getByTestId("delete-project-dependents")).toContainText("List: model");
  await page.getByRole("button", { name: "Cancel" }).click();

  // A project nothing depends on has no such warning.
  await page.getByTestId(`card-project-${model.id}`).hover();
  await page.getByTestId(`button-delete-project-${model.id}`).click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await expect(page.getByTestId("delete-project-dependents")).toHaveCount(0);
  await page.getByRole("button", { name: "Cancel" }).click();

  // Clicking anywhere on the card opens the project.
  await card.click({ position: { x: 30, y: 150 } });
  await expect(page).toHaveURL(new RegExp(`/project/${metamodel.id}`));
});

test("a diagram address under the wrong project does not mix two projects", async ({ page, request }) => {
  const one = await (await request.post("/api/projects", { data: { name: "Mix: one", projectType: "metamodel" } })).json();
  const two = await (await request.post("/api/projects", { data: { name: "Mix: two", projectType: "metamodel" } })).json();
  const foreign = await (await request.post(`/api/projects/${two.id}/views`, { data: { name: "Foreign diagram" } })).json();

  await page.goto(`/project/${one.id}/view/${foreign.id}`);
  await expect(page.getByText("Diagram not found", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/project/${one.id}$`));

  await page.goto("/project/987654");
  await expect(page.getByText("Project not found", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/projects$/);
});

test("a project file exported from one project imports as a new one", async ({ page, request }) => {
  const project = await (await request.post("/api/projects", { data: { name: "Round trip", projectType: "metamodel" } })).json();
  const view = await (await request.post(`/api/projects/${project.id}/views`, { data: { name: "Types" } })).json();
  await request.post(`/api/views/${view.id}/sync`, {
    data: {
      nodes: [{ id: `rt-${project.id}`, type: "partdef", position: { x: 0, y: 0 }, data: { label: "Gearbox", attributes: [] } }],
      edges: [],
    },
  });
  const file = await (await request.post(`/api/projects/${project.id}/export`, { data: { format: "json" } })).body();

  await page.goto("/projects");
  await page.getByTestId("input-import-project").setInputFiles({ name: "round-trip.json", mimeType: "application/json", buffer: file });
  await expect(page).toHaveURL(/\/project\/\d+\/view\/\d+$/);
  expect(page.url()).not.toContain(`/project/${project.id}/`);
  await expect(page.locator(".react-flow__node", { hasText: "Gearbox" })).toBeVisible();
  // Next to the original it came from, the copy is marked so the two can be told apart.
  const names = ((await (await request.get("/api/projects")).json()) as Array<{ name: string }>).map((p) => p.name);
  expect(names).toContain("Round trip");
  expect(names).toContain("Round trip (imported)");

  await page.goto("/projects");
  await page.getByTestId("input-import-project").setInputFiles({ name: "notes.json", mimeType: "application/json", buffer: Buffer.from("not json") });
  await expect(page.getByText("Not a project file", { exact: true })).toBeVisible();
});

test("a metamodel's kinds and relationship types can be changed after creating it (#101)", async ({ page, request }) => {
  const metamodel = await (
    await request.post("/api/projects", {
      data: {
        name: "Setup: types",
        projectType: "metamodel",
        metamodelSetup: { version: 1, purpose: "custom", description: "", nodeTypes: ["partdef"], relationTypes: ["association"] },
      },
    })
  ).json();

  await page.goto("/projects");
  await page.getByTestId(`card-project-${metamodel.id}`).hover();
  await page.getByTestId(`button-edit-project-${metamodel.id}`).click();
  const dialog = page.getByRole("dialog");
  // The kinds and relationship types are shown as they are now, ready to change.
  await expect(dialog.getByTestId("checkbox-metamodel-node-partdef")).toBeChecked();
  await expect(dialog.getByTestId("checkbox-metamodel-node-actiondef")).not.toBeChecked();
  await dialog.getByTestId("checkbox-metamodel-node-actiondef").click();
  await dialog.getByTestId("checkbox-metamodel-relation-composition").click();
  await dialog.getByTestId("button-save-project-changes").click();
  await expect(dialog).toBeHidden();

  const saved = await (await request.get(`/api/projects/${metamodel.id}`)).json();
  expect(saved.metamodelSetup.nodeTypes).toEqual(["partdef", "actiondef"]);
  expect(saved.metamodelSetup.relationTypes).toEqual(["association", "composition"]);

  // A model has no such fields.
  const model = await (await request.post("/api/projects", { data: { name: "Setup: model", projectType: "instance" } })).json();
  await page.reload();
  await page.getByTestId(`card-project-${model.id}`).hover();
  await page.getByTestId(`button-edit-project-${model.id}`).click();
  await expect(page.getByRole("dialog").getByTestId("button-adjust-vocabulary")).toHaveCount(0);
});

test("Back up all downloads every project in one file, and Import restores a backup (#84)", async ({ page, request }) => {
  const project = await (await request.post("/api/projects", { data: { name: "Backup: types", projectType: "metamodel" } })).json();
  await page.goto("/projects");
  const downloading = page.waitForEvent("download");
  await page.getByTestId("button-backup-workspace").click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^symlit-workspace-\d{4}-\d{2}-\d{2}\.json$/);
  const backup = JSON.parse(await (await import("node:fs/promises")).readFile((await download.path())!, "utf8"));
  expect(backup.export.kind).toBe("workspace");
  expect(backup.projects.map((entry: { project: { name: string } }) => entry.project.name)).toContain("Backup: types");

  // Restoring a backup (here one with just that project) adds its projects as new ones.
  const one = { ...backup, projects: backup.projects.filter((entry: { project: { id: number } }) => entry.project.id === project.id) };
  await page.getByTestId("input-import-project").setInputFiles({ name: "backup.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(one)) });
  await expect(page.getByText("Restored 1 project from the backup", { exact: true })).toBeVisible();
  const names = ((await (await request.get("/api/projects")).json()) as Array<{ name: string }>).map((p) => p.name);
  expect(names).toContain("Backup: types (imported)");
});

test("a metamodel builds on another from the editor header, but not on one that builds on it (#100)", async ({ page, request }) => {
  const base = await (await request.post("/api/projects", { data: { name: "Builds: base", projectType: "metamodel" } })).json();
  const derived = await (await request.post("/api/projects", { data: { name: "Builds: derived", projectType: "metamodel" } })).json();
  const view = await (await request.post(`/api/projects/${derived.id}/views`, { data: { name: "Types" } })).json();

  await page.goto(`/project/${derived.id}/view/${view.id}`);
  await expect(page.getByTestId("diagram-canvas-region")).toBeVisible();
  const selector = page.getByTestId("button-metamodel-selector");
  await expect(selector).toHaveText(/Build on metamodels/);
  await selector.click();
  await page.getByRole("option", { name: /Builds: base/ }).click();
  await page.keyboard.press("Escape");
  await expect(selector).toHaveText(/1 Metamodel selected/);
  await expect
    .poll(async () => (await (await request.get(`/api/projects/${derived.id}`)).json()).referencedMetamodels)
    .toEqual([base.id]);

  // The base cannot build on the metamodel that builds on it.
  const baseView = await (await request.post(`/api/projects/${base.id}/views`, { data: { name: "Types" } })).json();
  await page.goto(`/project/${base.id}/view/${baseView.id}`);
  await expect(page.getByTestId("diagram-canvas-region")).toBeVisible();
  await page.getByTestId("button-metamodel-selector").click();
  await expect(page.getByRole("option", { name: /Builds: base/ })).toHaveCount(0);
  await expect(page.getByRole("option", { name: /Builds: derived/ })).toHaveCount(0);
});

test("a new metamodel needs only a name and offers every kind; a preset narrows them", async ({ page, request }) => {
  await page.goto("/projects");
  await page.getByTestId("button-new-project").click();
  const dialog = page.getByRole("dialog");
  // Nothing is chosen to start with: one has to say what one wants to do (#608).
  for (const start of ["blank-metamodel", "blank-instance"]) {
    await expect(dialog.getByTestId(`select-template-${start}`)).not.toBeChecked();
  }
  await expect(dialog.getByTestId("input-project-name")).toHaveCount(0);
  await expect(dialog.getByTestId("button-create-project")).toBeDisabled();
  await dialog.getByRole("radio", { name: "Model", exact: true }).click();
  await expect(dialog.getByTestId("select-based-on")).toBeVisible();
  await dialog.getByRole("radio", { name: "Metamodel", exact: true }).click();
  await expect(dialog.getByTestId("input-project-name")).toBeFocused();
  const plain = `Plain types ${Date.now()}`;
  await dialog.getByTestId("input-project-name").fill(plain);
  await dialog.getByTestId("button-create-project").click();
  await expect(page).toHaveURL(/\/project\/\d+\/view\/\d+$/);
  // The empty diagram says how to begin.
  await expect(page.getByTestId("empty-diagram-hint")).toContainText("define your first type");

  const projects = (await (await request.get("/api/projects")).json()) as Array<{
    name: string;
    metamodelSetup: { nodeTypes: string[]; relationTypes: string[] };
  }>;
  const created = projects.find((project) => project.name === plain)!;
  expect(created.metamodelSetup.nodeTypes).toHaveLength(9);
  expect(created.metamodelSetup.relationTypes).toHaveLength(6);

  // Narrowing is optional: a preset ticks a typical choice.
  await page.goto("/projects");
  await page.getByTestId("button-new-project").click();
  await dialog.getByTestId("select-template-blank-metamodel").click();
  await dialog.getByTestId("button-adjust-vocabulary").click();
  await dialog.getByTestId("select-metamodel-preset").click();
  await page.getByTestId("option-metamodel-preset-requirements").click();
  await expect(dialog.getByTestId("checkbox-metamodel-node-requirementdef")).toBeChecked();
  await expect(dialog.getByTestId("checkbox-metamodel-node-eventdef")).not.toBeChecked();
});
