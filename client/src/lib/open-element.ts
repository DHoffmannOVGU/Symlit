/**
 * Opening an element in another diagram: the way there carries the element's
 * id in the browser's history entry, and the diagram opens its editor once it
 * has loaded. The id is taken out again, so that a reload or going back does
 * not open the editor a second time.
 */
const KEY = "openElement";

/** Options for `setLocation` that open this element's editor on arrival. */
export const openingElement = (nodeId: string | undefined) => (nodeId ? { state: { [KEY]: nodeId } } : undefined);

/** The element to open here, once; null while `isHere` does not know it, as when the diagram before is still shown. */
export function takeElementToOpen(isHere: (nodeId: string) => boolean): string | null {
  const state = window.history.state as Record<string, unknown> | null;
  const nodeId = state?.[KEY];
  if (typeof nodeId !== "string" || !isHere(nodeId)) return null;
  window.history.replaceState({ ...state, [KEY]: undefined }, "");
  return nodeId;
}
