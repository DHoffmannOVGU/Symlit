import { useMemo, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useStore, type ReactFlowState } from "@xyflow/react";

const domNodeOf = (state: ReactFlowState) => state.domNode;

/**
 * Renders its children into React Flow's edge label layer, like React Flow's
 * own `EdgeLabelRenderer`. That one looks the layer up in the DOM
 * (`querySelector`) inside its store selector, which runs for every label on
 * every store change: with thousands of relationships each drag step spent
 * seconds searching the DOM. Here the selector only reads the canvas element
 * and the layer is looked up once per canvas.
 */
export function EdgeLabelRenderer({ children }: { children: ReactNode }) {
  const domNode = useStore(domNodeOf);
  const layer = useMemo(
    () => domNode?.querySelector<HTMLElement>(".react-flow__edgelabel-renderer") ?? null,
    [domNode],
  );
  return layer ? createPortal(children, layer) : null;
}
