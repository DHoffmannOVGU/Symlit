import type { APIRequestContext, Page } from "@playwright/test";

/** Copies a metamodel of the library with its example model. */
export async function copyFromLibrary(request: APIRequestContext, id: string, name?: string) {
  const response = await request.post(`/api/metamodel-library/${id}/copies`, { data: { withExample: true, ...(name ? { name } : {}) } });
  if (!response.ok()) throw new Error(`${id}: ${await response.text()}`);
  return response.json();
}

/** The same, and opens the example model. */
export async function openLibraryExample(page: Page, request: APIRequestContext, id: string) {
  const { example, firstViewId } = await copyFromLibrary(request, id);
  await page.goto(`/project/${example.id}/view/${firstViewId}`);
}
