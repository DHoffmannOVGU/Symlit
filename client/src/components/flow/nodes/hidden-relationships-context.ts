import { createContext, useContext } from "react";

/**
 * Relationships of other diagrams between elements the open diagram shows,
 * that it does not show (#130). Provided by HiddenRelationshipsProvider; kept
 * apart from it so that element cards need nothing else of the canvas.
 */
export interface HiddenRelationshipsValue {
  /** How many relationships of other diagrams this element has here, hidden. */
  countFor: (nodeId: string) => number;
  /** Shows them (all of the diagram's, without an element). */
  show: (nodeId?: string) => void;
}

export const HiddenRelationshipsContext = createContext<HiddenRelationshipsValue | null>(null);

export const useHiddenRelationships = () => useContext(HiddenRelationshipsContext);
