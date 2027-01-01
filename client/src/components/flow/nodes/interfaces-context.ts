import { createContext, useContext } from "react";

/**
 * What a card shows of its interfaces (shared/interfaces.ts). Provided by
 * InterfacesProvider; kept apart from it, like hidden-relationships-context, so
 * that the cards need nothing else of the canvas.
 */
export interface CardInterfaces {
  /** Whether this diagram draws its interfaces in it or beside it; undefined when it has none here. */
  folded?: boolean;
  /** How many of the interfaces folded into it must be connected and are not; on an interface itself, 1 when that is so. */
  open: number;
  /** The element is itself an interface. */
  isInterface: boolean;
}

export interface InterfacesValue {
  of: (nodeId: string) => CardInterfaces | undefined;
  /** Draws the interfaces of a part beside it, or in it again. */
  setUnfolded: (partId: string, unfolded: boolean) => void;
}

export const InterfacesContext = createContext<InterfacesValue | null>(null);
export const useInterfacesOnCards = () => useContext(InterfacesContext);
