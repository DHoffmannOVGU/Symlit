import { useRef } from "react";

type ContentNode = { id: string; type?: string; data?: unknown; parentId?: string; unfolded?: boolean };

/**
 * Whether two lists of elements say the same about the model: the same
 * elements in the same order, each with the same type, parent and data
 * (by reference), folded or unfolded. Position, size and selection do not count.
 */
export function sameNodeContent(previous: readonly ContentNode[], next: readonly ContentNode[]): boolean {
  if (previous === next) return true;
  if (previous.length !== next.length) return false;
  for (let index = 0; index < next.length; index += 1) {
    const a = previous[index];
    const b = next[index];
    if (a === b) continue;
    if (a.id !== b.id || a.type !== b.type || a.data !== b.data || a.parentId !== b.parentId || !a.unfolded !== !b.unfolded) return false;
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
 * read only `id`, `type`, `data`, `parentId` and `unfolded` from it.
 */
export function useNodeContent<T extends ContentNode>(nodes: T[]): T[] {
  const kept = useRef(nodes);
  if (!sameNodeContent(kept.current, nodes)) kept.current = nodes;
  return kept.current;
}

type ContentEdge = { id: string; type?: string; edgeType?: string | null; source: string; target: string; data?: unknown };

/**
 * Whether two lists of relationships say the same about the model: the same
 * relationships in the same order, each with the same ends, kind and data
 * (by reference). Selection, hover and routing do not count.
 */
export function sameEdgeContent(previous: readonly ContentEdge[], next: readonly ContentEdge[]): boolean {
  if (previous === next) return true;
  if (previous.length !== next.length) return false;
  for (let index = 0; index < next.length; index += 1) {
    const a = previous[index];
    const b = next[index];
    if (a === b) continue;
    if (
      a.id !== b.id ||
      a.type !== b.type ||
      a.edgeType !== b.edgeType ||
      a.source !== b.source ||
      a.target !== b.target ||
      a.data !== b.data
    ) {
      return false;
    }
  }
  return true;
}

/**
 * The relationships, kept as the same list while only their selection
 * changes: `useNodeContent` for relationships. Read only `id`, `type`,
 * `edgeType`, `source`, `target` and `data` from it.
 */
export function useEdgeContent<T extends ContentEdge>(edges: T[]): T[] {
  const kept = useRef(edges);
  if (!sameEdgeContent(kept.current, edges)) kept.current = edges;
  return kept.current;
}
