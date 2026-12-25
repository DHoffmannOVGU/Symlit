/**
 * "Open a copy" of a shared project takes a browser without a workspace away to get one, and
 * copies when it is back. The note that the button was pressed stays in this tab: an address
 * alone, which anybody can write, copies nothing.
 */
const COPY_KEY = "symlit-share-copy";

type Notes = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const tabNotes = (): Notes => window.sessionStorage;

/** Called when the button was pressed, before the page is left. */
export function noteCopyAsked(token: string, notes: () => Notes = tabNotes) {
  try {
    notes().setItem(COPY_KEY, token);
  } catch {
    // Storage is blocked: the button is there to press again.
  }
}

/** Whether the button was pressed for this link in this tab. Answers yes once. */
export function takeCopyAsked(token: string, notes: () => Notes = tabNotes): boolean {
  try {
    const asked = notes().getItem(COPY_KEY) === token;
    notes().removeItem(COPY_KEY);
    return asked;
  } catch {
    return false;
  }
}
