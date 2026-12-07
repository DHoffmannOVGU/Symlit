import { useRef } from "react";

type ContentNode = { id: string; type?: string; data?: unknown; parentId?: string };

/**
 * Whether two lists of elements say the same about the model: the same
 * elements in the same order, each with the same type, parent and data
 * (by reference). Position, size and selection do not count.
 */
export function sameNodeContent(previous: readonly ContentNode[], next: readonly ContentNode[]): boolean {
  if (previous === next) return true;
  if (previous.length !== next.length) return false;
  for (let index = 0; index < next.length; index += 1) {
    const a = previous[index];
    const b = next[index];
    if (a === b) continue;
    if (a.id !== b.id || a.type !== b.type || a.data !== b.data || a.parentId !== b.parentId) return false;
  }
  return true;
}

/**
 * The elements, kept as the same list while only their placement or
 * selection changes. What depends on the model alone (formulas, rules,
 * the types a metamodel offers) uses this, so dragging or selecting an
 * element in a large diagram does not recalculate it.
 *
 * The list may hold an earlier copy of an element (with an older position):
 * read only `id`, `type`, `data` and `parentId` from it.
 */
export function useNodeContent<T extends ContentNode>(nodes: T[]): T[] {
  const kept = useRef(nodes);
  if (!sameNodeContent(kept.current, nodes)) kept.current = nodes;
  return kept.current;
}
