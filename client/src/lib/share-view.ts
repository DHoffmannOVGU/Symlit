/**
 * While a public share link's live view is open, API reads carry its token
 * (`X-Symlit-Share`), so the diagram renderers can load the shared project and
 * its metamodels without a workspace. Changes are never sent through it.
 */
let shareToken: string | null = null;

export function setShareViewToken(token: string | null) {
  shareToken = token;
}

export function shareViewHeaders(method: string): Record<string, string> {
  return shareToken && method.toUpperCase() === "GET" ? { "X-Symlit-Share": shareToken } : {};
}
