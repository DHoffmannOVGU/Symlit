/** A relationship in words, by the names of its ends: "Relationship consists of from Majors to Northgate ED". */
export function relationshipName(
  edge: { source: string; target: string; data?: unknown },
  names: ReadonlyMap<string, string | undefined>,
): string {
  const label = (edge.data as { label?: unknown } | undefined)?.label;
  const text = typeof label === "string" && label.trim() ? ` ${label.trim()}` : "";
  const end = (id: string) => names.get(id) || "an unnamed element";
  return `Relationship${text} from ${end(edge.source)} to ${end(edge.target)}`;
}

/** React Flow's texts for screen readers, in Symlit's words. */
export const CANVAS_ARIA_LABELS = {
  "node.a11yDescription.default":
    "Press enter or space to select an element. Press delete to remove it and escape to cancel.",
  "node.a11yDescription.keyboardDisabled":
    "Press enter or space to select an element. You can then use the arrow keys to move it around. Press delete to remove it and escape to cancel.",
  "node.a11yDescription.ariaLiveMessage": ({ direction, x, y }: { direction: string; x: number; y: number }) =>
    `Moved the selected element ${direction}. New position, x: ${x}, y: ${y}`,
  "edge.a11yDescription.default":
    "Press enter or space to select a relationship. You can then press delete to remove it or escape to cancel.",
};
