import { expect, test, type Page } from "@playwright/test";
import { createProjectWithViews } from "./support/create-project";

// What Validate and the rules panel say when a rule cannot do what is meant:
// a value it compares is not entered yet (#581), or it adds up one value (#566).

const element = (id: string, name: string, value: string, x: number) => ({
  id,
  type: "part",
  position: { x, y: 200 },
  data: { label: id, type: "Object", typeId: "__default_part__", attributes: [{ id: name, name, type: "number", value, unit: "" }] },
});
const rule = (name: string, expression: string, targetType: string) => ({
  id: name, name, enabled: true, targetType, expression, outcome: { kind: "issue", severity: "warning" },
});

const open = async (page: Page, created: Awaited<ReturnType<typeof createProjectWithViews>>) => {
  const { project, firstViewId } = await created.json();
  await page.goto(`/project/${project.id}/view/${firstViewId}`);
  return { projectId: project.id as number, viewId: firstViewId as number };
};

test("Validate names the elements a rule says nothing about, and leads to them", async ({ page, request }) => {
  const created = await createProjectWithViews(request, {
    name: "Workshop noise",
    projectType: "instance",
    views: [{
      name: "Hall",
      nodes: [element("Saw", "noise level", "70", 0), element("Lathe", "noise level", "", 300), element("Press", "noise level", "", 600)],
      edges: [],
    }],
  });
  const { firstViewId } = await created.json();
  const saved = await request.patch(`/api/views/${firstViewId}`, { data: { modelRules: [rule("Louder than 85 dB", "[noise level] > 85", "all")] } });
  expect(saved.ok(), await saved.text()).toBeTruthy();
  await open(page, created);

  await page.getByTestId("button-toolbar-validate").click();
  const hint = '"noise level" of Lathe, Press has no value yet, so the rule "Louder than 85 dB" says nothing about them.';
  await expect(page.getByText("No issues in this diagram", { exact: true })).toBeVisible();
  await expect(page.getByText(hint, { exact: true })).toBeVisible();
  await expect(page.getByText("all model rules")).toHaveCount(0);

  await page.getByTestId("button-show-undecided-rules").click();
  const panel = page.getByTestId("validation-results");
  await expect(panel.getByRole("heading", { name: "No issues in this diagram" })).toBeVisible();
  await panel.getByRole("button", { name: hint }).click();
  await expect(page.locator(".react-flow__node.selected")).toHaveText(/Lathe/);
  // Not an issue: nothing is marked as one.
  await expect(page.locator(".validation-issue")).toHaveCount(0);
});

test("a rule that adds up one value says so while it is written, and Validate too", async ({ page, request }) => {
  const created = await createProjectWithViews(request, {
    name: "Street lighting",
    projectType: "instance",
    views: [{ name: "Streets", nodes: [element("Harbour Street", "power", "1200", 0), element("Mill Lane", "power", "1100", 300)], edges: [] }],
  });
  await open(page, created);
  await page.getByTestId("button-model-rules").click();
  const panel = page.getByTestId("model-rules-panel");
  await panel.getByTestId("rule-syntax-help").locator("summary").click();
  await expect(panel.getByTestId("rule-help-several")).toContainText('sum([power] of "consists of") > 2000');

  await panel.getByTestId("button-add-rule").click();
  const text = panel.getByTestId("rule-text");
  const advice = panel.getByTestId("rule-text-advice");
  await text.fill("for all elements where sum([power]) > 2000");
  await expect(advice).toContainText("sum([power]) is only the element's own power. To add up several elements, relate them to one element");
  await text.fill("for all elements where sum([power] of all) > 2000");
  await expect(advice).toContainText('"of all" means all related elements');
  await text.fill("for all elements where [power] > 2000");
  await expect(advice).toHaveCount(0);

  await text.fill("for all elements where sum([power]) > 2000");
  await panel.getByTestId("button-save-rules").click();
  await expect(page.getByText(/^Model rules saved/).first()).toBeVisible();
  await page.getByTestId("button-toolbar-validate").click();
  await expect(page.getByTestId("validation-issue-0")).toContainText("may not be what is meant: sum([power]) is only the element's own power.");
});

test("a rule that names a relationship nothing has says so while it is written, and Validate too (#622)", async ({ page, request }) => {
  const line = (id: string, target: string) => ({ id, source: "Network", target, edgeType: "association", data: {} });
  const created = await createProjectWithViews(request, {
    name: "Streets without labels",
    projectType: "instance",
    views: [{
      name: "Streets",
      nodes: [element("Network", "limit", "2000", 0), element("Harbour Street", "power", "1020", 300), element("Mill Lane", "power", "1020", 600)],
      edges: [line("a", "Harbour Street"), line("b", "Mill Lane")],
    }],
  });
  await open(page, created);
  await page.getByTestId("button-model-rules").click();
  const panel = page.getByTestId("model-rules-panel");
  await panel.getByTestId("button-add-rule").click();
  await panel.getByTestId("rule-text").fill('for all elements where sum([power] of "consists of") > 2000');
  const problem = 'o relationship is named "consists of" (the relationships here have no label: of all outgoing takes them all)';
  await expect(panel.getByTestId("rule-text-advice")).toContainText(`N${problem}`);
  await panel.getByTestId("button-save-rules").click();
  await expect(page.getByText(/^Model rules saved/).first()).toBeVisible();
  await page.getByTestId("button-toolbar-validate").click();
  await expect(page.getByTestId("validation-results")).toContainText(`Rule "New rule" finds nothing where it looks: n${problem}.`);

  // The way it names finds them.
  await panel.getByTestId("rule-text").fill("for all elements where sum([power] of all outgoing) > 2000");
  await expect(panel.getByTestId("rule-text-advice")).toHaveCount(0);
  await expect(panel.getByRole("heading", { name: "Model rules" }).locator("..")).toContainText("1 match");
});

test("a rule's bare number against several units is named instead of ticked, and one with its unit converts (#641)", async ({ page, request }) => {
  const pump = (id: string, value: string, unit: string, x: number) => {
    const node = element(id, "suction", value, x);
    return { ...node, data: { ...node.data, attributes: [{ ...node.data.attributes[0], unit }] } };
  };
  const created = await createProjectWithViews(request, {
    name: "Suction pumps",
    projectType: "instance",
    views: [{ name: "Ward", nodes: [pump("Alma", "120", "mmHg", 0), pump("Birk", "18", "kPa", 300)], edges: [] }],
  });
  await open(page, created);
  await page.getByTestId("button-model-rules").click();
  const panel = page.getByTestId("model-rules-panel");
  await panel.getByTestId("button-add-rule").click();
  const text = panel.getByTestId("rule-text");
  await text.fill("for all elements where [suction] > 125");
  await expect(panel.getByTestId("rule-text-advice")).toContainText("It compares one number with values in mmHg (Alma) and kPa (Birk)");
  await expect(panel.getByTestId("rules-doubtful")).toBeVisible();
  await expect(panel.getByText("No element matches a rule.", { exact: true })).toHaveCount(0);
  await panel.getByTestId("button-save-rules").click();
  await expect(page.getByText(/^Model rules saved/).first()).toBeVisible();
  await page.getByTestId("button-toolbar-validate").click();
  await expect(page.getByTestId("validation-issue-0")).toContainText('Units: rule "New rule" may be off');

  // The unit typed into the value field of the lists.
  await panel.getByPlaceholder("value", { exact: true }).fill("125 mmHg");
  await expect(text).toHaveValue("for all elements where [suction] > 125 mmHg");
  await expect(panel.getByTestId("rule-text-advice")).toHaveCount(0);
  await expect(panel.getByRole("heading", { name: "Model rules" }).locator("..")).toContainText("1 match");
});
