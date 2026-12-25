import { expect, type Page } from "@playwright/test";

/** Presses Auto layout and waits until the server's answer is on the canvas. */
export async function autoLayout(page: Page) {
  const button = page.getByTestId("button-toolbar-auto-layout");
  await button.click();
  await expect(button).not.toHaveAttribute("aria-busy", "true", { timeout: 15_000 });
}
