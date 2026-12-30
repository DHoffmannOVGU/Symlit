import { useMemo } from "react";
import { labelLikeTheOthers, partsWithoutCopyName } from "@shared/copy-names";
import { PATTERN_NAME_PLACEHOLDER } from "@shared/patterns";
import { Button } from "@/components/ui/button";
import { useDiagramStore } from "../state/DiagramStoreProvider";

const labelOf = (data: unknown) => {
  const label = (data as { label?: unknown } | null | undefined)?.label;
  return typeof label === "string" ? label.trim() : "";
};

/**
 * In a pattern whose parts carry the copy's name, says which part does not: one
 * added later would be called the same in every copy (F5, #517).
 */
export function PartsWithoutCopyName() {
  const nodes = useDiagramStore((state) => state.nodes);
  const setNodes = useDiagramStore((state) => state.setNodes);
  const takeSnapshot = useDiagramStore((state) => state.takeSnapshot);
  const without = useMemo(() => partsWithoutCopyName(nodes), [nodes]);
  if (without.length === 0) return null;

  const labels = nodes.map((node) => labelOf(node.data));
  const next = new Map(without.map((node) => [node.id, labelLikeTheOthers(labelOf(node.data), labels)]));
  const names = without.map((node) => `"${labelOf(node.data)}"`);
  const add = () => {
    takeSnapshot();
    setNodes((current) => current.map((node) => (next.has(node.id) ? { ...node, data: { ...node.data, label: next.get(node.id) } } : node)));
  };
  return (
    <div
      role="status"
      className="absolute bottom-4 left-1/2 z-[5] flex w-max max-w-[80%] -translate-x-1/2 items-center gap-3 rounded-md border border-border bg-raised px-3 py-2 text-sm shadow-lg"
      data-testid="hint-parts-without-copy-name"
    >
      <span>
        {names.length === 1 ? `${names[0]} is` : `${names.slice(0, 3).join(", ")}${names.length > 3 ? " …" : ""} are`} called the same in
        every copy. {PATTERN_NAME_PLACEHOLDER} stands for the copy&apos;s name.
      </span>
      <Button type="button" size="sm" variant="outline" className="h-7 shrink-0" onClick={add} data-testid="button-add-copy-name">
        {without.length === 1 ? `Call it "${next.get(without[0].id)}"` : `Add ${PATTERN_NAME_PLACEHOLDER} to them`}
      </Button>
    </div>
  );
}
