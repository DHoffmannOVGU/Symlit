import { expect, test, type Page } from "@playwright/test";
import { openEditor } from "./tutorial";

/*
 * Helpers for the scenarios in scenarios/: people's goals, played through the interface.
 */

/**
 * States what should happen but does not yet. It passes while the expectation fails and fails once
 * it holds, so that a fix takes the wrapper away. Only a failed expectation counts: a button that is
 * not there or a crash still fails the test, since it says nothing about the shortcoming.
 */
export async function notYet(issue: number, what: string, then: () => Promise<void>) {
  await test.step(`not yet (#${issue}): ${what}`, async () => {
    try {
      await then();
    } catch (error) {
      if (!(error instanceof Error) || !("matcherResult" in error)) throw error;
      test.info().annotations.push({ type: `not yet #${issue}`, description: what });
      return;
    }
    throw new Error(`#${issue} seems to be fixed: ${what}. Take notYet() away and keep the expectation.`);
  });
}

/** How long to wait for something that is expected not to come. */
export const SOON = { timeout: 1_500 };

/** A name no other test uses: the specs share one database. */
export const unique = (name: string) => `${name} ${Math.random().toString(36).slice(2, 8)}`;

/** New project from the project list, as a person makes it. */
export async function newProject(
  page: Page,
  project: { name: string; kind: "Metamodel" | "Model"; types?: string },
) {
  await page.goto("/projects");
  await page.getByRole("button", { name: "New project" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText(project.kind, { exact: true }).click();
  await dialog.getByRole("textbox").first().fill(project.name);
  if (project.types) await dialog.locator("select").selectOption({ label: project.types });
  await dialog.getByRole("button", { name: /^Create/ }).click();
  await expect(page).toHaveURL(/\/project\/\d+\/view\/\d+/);
}

/** A metamodel of the library with its example model, copied as a person does; the example opens. */
export async function fromLibrary(page: Page, metamodel: string) {
  await page.goto("/projects");
  await page.getByRole("button", { name: "Library", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("listitem").filter({ hasText: metamodel }).first().click();
  await dialog.getByRole("button", { name: "Copy to my projects" }).click();
  await expect(page).toHaveURL(/\/project\/\d+\/view\/\d+/);
}

/** Presses Validate and gives what it says: the issues, or none for the all-clear. */
export async function validate(page: Page): Promise<string[]> {
  await page.getByRole("button", { name: "Validate", exact: true }).click();
  const clear = page.getByText("No issues in this diagram", { exact: true }).first();
  const issues = page.getByTestId(/^validation-issue-\d+$/);
  await expect(clear.or(issues.first()).first()).toBeVisible();
  return issues.allInnerTexts();
}

/** Opens an entry of the sidebar's foot (Sheets, Lists, Balance spaces). */
export async function openFromSidebar(page: Page, name: string) {
  await page.locator('[data-sidebar="sidebar"]').getByText(name, { exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  return page.getByRole("dialog");
}

/** Closes the open dialog by its button: Escape closes a message in the corner first, when there is one. */
export async function closeDialog(page: Page) {
  await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
}

/** The row of an attribute in the open element editor. */
export const attributeRow = (page: Page, name: string) =>
  page.getByTestId(/^attribute-summary-\d+$/).filter({ has: page.getByText(name, { exact: true }) });

/** Opens the attribute dialog of one attribute of an element. */
export async function openAttribute(page: Page, element: string, attribute: string) {
  await openEditor(page, element);
  await page.getByTestId("node-attribute-panel").getByText(attribute, { exact: true }).click();
  await expect(page.getByTestId("attribute-editor-dialog")).toBeVisible();
  return page.getByTestId("attribute-editor-dialog");
}
