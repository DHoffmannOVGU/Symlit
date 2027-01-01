import { createContext, useCallback, useContext, useEffect, useMemo, useRef, type ReactNode } from "react";
import { foldingOf, ModelInterfaces, shownEnds } from "@shared/interfaces";
import type { PartDefEdge } from "../hooks/useMetamodelParts";
import { InterfacesContext, type CardInterfaces, type InterfacesValue } from "../nodes/interfaces-context";
import { useRelatedCalculation } from "../related/RelatedCalculationProvider";
import { unfoldedPositions, withFacingEnds } from "../utils/interface-layout";
import { useDiagramModel } from "./DiagramModelProvider";
import { useDiagramStoreApi } from "./DiagramStoreProvider";

const ModelInterfacesContext = createContext<ModelInterfaces<PartDefEdge> | null>(null);

/** The interfaces of the whole model; null until all its diagrams are loaded, and in a diagram without interfaces. */
export const useModelInterfaces = () => useContext(ModelInterfacesContext);

/** Folds and unfolds the interfaces of parts, and tells the cards which are open (#217). */
export function InterfacesProvider({ children }: { children: ReactNode }) {
  const { folding, interfaceTypes, projectType, relationEdges, parentMap, fitMap, isPatternView } = useDiagramModel();
  const { ruleGraph, isWholeModel, requestGraph } = useRelatedCalculation();
  const store = useDiagramStoreApi();

  const hasInterfaces =
    projectType === "instance" &&
    (folding.ownerOf.size > 0 || (ruleGraph?.elements.some((element) => interfaceTypes.has(element.typeId ?? "")) ?? false));
  useEffect(() => {
    if (hasInterfaces) requestGraph();
  }, [hasInterfaces, requestGraph]);

  const model = useMemo(
    () =>
      hasInterfaces && isWholeModel && ruleGraph
        ? new ModelInterfaces(ruleGraph, { relations: relationEdges, parentMap, fitMap, interfaceTypes })
        : null,
    [fitMap, hasInterfaces, interfaceTypes, isWholeModel, parentMap, relationEdges, ruleGraph],
  );

  // The cards read this: it only changes when what one of them shows does.
  const lastCards = useRef(new Map<string, CardInterfaces>());
  const cards = useMemo(() => {
    const result = new Map<string, CardInterfaces>();
    const card = (id: string) => {
      const known = result.get(id) ?? { open: 0, isInterface: false };
      result.set(id, known);
      return known;
    };
    if (hasInterfaces) {
      folding.interfacesOf.forEach((ids, part) => {
        if (!folding.shownAt.has(part)) card(part).folded = ids.some((id) => folding.shownAt.has(id));
      });
      // In a pattern nothing is connected yet.
      if (model && !isPatternView) {
        for (const element of ruleGraph?.elements ?? []) {
          if (!interfaceTypes.has(element.typeId ?? "") || model.missingOf(element.id).length === 0) continue;
          const shown = folding.shownAt.get(element.id);
          const at = card(shown ?? element.id);
          at.open += 1;
          if (!shown) at.isInterface = true;
        }
      }
    }
    const last = lastCards.current;
    const same =
      last.size === result.size &&
      Array.from(result).every(([id, each]) => {
        const before = last.get(id);
        return before && before.folded === each.folded && before.open === each.open && before.isInterface === each.isInterface;
      });
    if (!same) lastCards.current = result;
    return lastCards.current;
  }, [folding, hasInterfaces, interfaceTypes, isPatternView, model, ruleGraph]);

  const setUnfolded = useCallback(
    (partId: string, unfolded: boolean) => {
      const { nodes, edges, setNodes, setEdges, takeSnapshot } = store.getState();
      const part = nodes.find((node) => node.id === partId);
      if (!part || !!part.unfolded === unfolded) return;
      takeSnapshot();
      const isUnfolded = new Set(nodes.filter((node) => node.unfolded).map((node) => node.id));
      if (unfolded) isUnfolded.add(partId);
      else isUnfolded.delete(partId);
      const next = foldingOf(nodes, edges, interfaceTypes, (id) => isUnfolded.has(id));
      const places = unfolded ? unfoldedPositions(part, next.interfacesOf.get(partId) ?? [], nodes, edges, next) : new Map();
      const changed = nodes.map((node) => {
        if (node.id === partId) return { ...node, unfolded: unfolded || undefined };
        const position = places.get(node.id);
        if (position) return { ...node, position, parentId: part.parentId, extent: part.extent };
        // What is not drawn any more is not selected either.
        return node.selected && next.shownAt.has(node.id) ? { ...node, selected: false } : node;
      });
      // The lines that now end at other elements, and those to the interfaces.
      const moved = (edge: { source: string; target: string }) => {
        const [before, after] = [shownEnds(edge, folding), shownEnds(edge, next)];
        return !!after && (before?.source !== after.source || before?.target !== after.target);
      };
      setNodes(changed);
      setEdges(withFacingEnds(edges, changed, next, moved));
    },
    [folding, interfaceTypes, store],
  );

  const value = useMemo<InterfacesValue>(() => ({ of: (id) => cards.get(id), setUnfolded }), [cards, setUnfolded]);
  return (
    <ModelInterfacesContext.Provider value={model}>
      <InterfacesContext.Provider value={value}>{children}</InterfacesContext.Provider>
    </ModelInterfacesContext.Provider>
  );
}
