/*
 * What is selected in the open diagram, for the balance spaces dialog (it
 * lives beside the canvas, outside React Flow): "Add the selection" takes
 * the elements marked in the diagram.
 */
import type { BalanceSpace } from "@shared/balance-spaces";
import { timeUnitOf } from "@shared/time-units";

let selection: string[] = [];

export const setDiagramSelection = (ids: string[]) => {
  selection = ids;
};

export const diagramSelection = () => selection;

/** The query that holds a project's balance spaces added up from the project as saved. */
export const BALANCES_EVENT = "symlit:balance-spaces-open";

/** What a new balance space begins with. */
export type BalanceSpaceStart = Pick<BalanceSpace, "name" | "members" | "time">;

/** Asks the balance spaces dialog to open, on a space when one is named, or with a new one. */
export const openBalanceSpaces = (spaceId?: string, start?: BalanceSpaceStart) => {
  window.dispatchEvent(new CustomEvent(BALANCES_EVENT, { detail: { spaceId, start } }));
};

/** The time span a Stock is first followed over, in the unit its rate is given in ("changes by -1.5 per d"). */
export function firstSpan(formula: string | undefined): NonNullable<BalanceSpace["time"]> {
  const unit = timeUnitOf(/\bper\s+([a-z]+)\s*$/i.exec(formula ?? "")?.[1] ?? "") ?? "h";
  return { span: { s: 60, min: 60, h: 24, d: 30, wk: 52, a: 10 }[unit], step: 1, unit };
}
