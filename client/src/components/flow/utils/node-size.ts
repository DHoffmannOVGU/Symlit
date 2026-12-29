import type { Node } from "@xyflow/react";

/** Fallback size for elements React Flow has not measured yet. */
export const NODE_WIDTH = 200;
export const NODE_HEIGHT = 100;

const CARD_MAX_WIDTH = 300;

/** About how wide the card of an element with this name will be, before it is drawn (#568). */
export const estimatedWidth = (label: unknown) =>
  Math.min(CARD_MAX_WIDTH, Math.max(NODE_WIDTH, Math.round(String(label ?? "").length * 9 + 36)));

/** Rendered size of an element: measured by React Flow, else explicit, else a default. */
export function nodeSize(node: Node): { width: number; height: number } {
  const style = (node.style ?? {}) as { width?: unknown; height?: unknown };
  const width =
    node.measured?.width ?? node.width ?? (typeof style.width === "number" ? style.width : undefined);
  const height =
    node.measured?.height ?? node.height ?? (typeof style.height === "number" ? style.height : undefined);
  return { width: width ?? estimatedWidth(node.data?.label), height: height ?? NODE_HEIGHT };
}
