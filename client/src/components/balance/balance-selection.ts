/*
 * What is selected in the open diagram, for the balance spaces dialog (it
 * lives beside the canvas, outside React Flow): "Add the selection" takes
 * the elements marked in the diagram.
 */
let selection: string[] = [];

export const setDiagramSelection = (ids: string[]) => {
  selection = ids;
};

export const diagramSelection = () => selection;

/** The query that holds a project's balance spaces added up from the project as saved. */
export const BALANCES_EVENT = "symlit:balance-spaces-open";

/** Asks the balance spaces dialog to open, on a space when one is named. */
export const openBalanceSpaces = (spaceId?: string) => {
  window.dispatchEvent(new CustomEvent(BALANCES_EVENT, { detail: { spaceId } }));
};
