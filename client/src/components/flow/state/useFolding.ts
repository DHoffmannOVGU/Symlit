import { useMemo, useRef } from "react";
import { foldingOf, NO_FOLDING, type Folding } from "@shared/interfaces";
import type { DiagramEdge, DiagramNode } from "../types";
import { useEdgeContent, useNodeContent } from "./node-content";

const sameEntries = <V,>(a: ReadonlyMap<string, V>, b: ReadonlyMap<string, V>, same: (x: V, y: V) => boolean) =>
  a.size === b.size && Array.from(a).every(([key, value]) => b.has(key) && same(value, b.get(key)!));

const sameFolding = (a: Folding, b: Folding) =>
  a === b ||
  (sameEntries(a.shownAt, b.shownAt, Object.is) &&
    sameEntries(a.ownerOf, b.ownerOf, Object.is) &&
    sameEntries(a.interfacesOf, b.interfacesOf, (x, y) => x.length === y.length && x.every((id, index) => id === y[index])));

/**
 * Which interfaces of the open diagram are folded into their part. The same
 * object while that does not change: everything that reads the diagram's model
 * would otherwise be drawn anew with every change of an element.
 */
export function useFolding(allNodes: DiagramNode[], allEdges: DiagramEdge[], interfaceTypes: ReadonlySet<string>, isModel: boolean): Folding {
  const nodes = useNodeContent(allNodes);
  const edges = useEdgeContent(allEdges);
  const folding = useMemo(() => {
    // In a metamodel the types of interfaces are drawn like all others.
    if (!isModel) return NO_FOLDING;
    const unfolded = new Set(nodes.filter((node) => node.unfolded).map((node) => node.id));
    return foldingOf(nodes, edges, interfaceTypes, (id) => unfolded.has(id));
  }, [edges, interfaceTypes, isModel, nodes]);
  const kept = useRef(folding);
  if (!sameFolding(kept.current, folding)) kept.current = folding;
  return kept.current;
}
