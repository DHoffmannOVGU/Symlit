import { useDiagramModel } from "../state/DiagramModelProvider";
import { displayAttributeValue } from "@shared/attribute-values";
import { useDiagramStore } from "../state/DiagramStoreProvider";
import { useMemo } from "react";
import { shownElements, shownEnds } from "@shared/interfaces";
import type { GraphAttribute } from "@shared/related-formula";
import { unfoldAttributes } from "@shared/value-lists";
import { useValueLists } from "@/components/lists/ValueLists";
import type { NodeAttribute } from "../types";
import type { EdgeTableRow, NodeTableRow } from "./CanvasTableMode";
import { useFilteredRows } from "./useFilteredRows";
import { type CustomEdgeData } from "../edges/CustomEdges";
import { appliesRules, evaluateModelRuleResults } from "../rules/model-rules";
import { useRelatedCalculation } from "../related/RelatedCalculationProvider";
import { useOfferedAttributes } from "../hooks/useOfferedAttributes";

export interface UseCanvasTableRowsParams {
  nodeTableFilter: string;
  edgeTableFilter: string;
  /** Also the interfaces folded into their part, which the drawing does not show either. */
  withFolded: boolean;
}

/** What the elements' filter looks in. */
const elementText = (row: NodeTableRow) =>
  [
    row.name,
    row.type,
    row.description,
    ...row.tags.map((tag) => tag.label),
    ...row.attributes.flatMap((attr) => [attr.name, displayAttributeValue(attr), attr.unit]),
  ].join(" ");

/** What the relationships' filter looks in. */
const relationshipText = (row: EdgeTableRow) =>
  [row.name, row.type, row.description, row.sourceName, row.targetName].join(" ");

/** An attribute the element does not have yet, as an empty cell to type in. */
const emptied = (attribute: NodeAttribute): NodeAttribute => ({ ...attribute, value: "", ...(attribute.per ? { values: {} } : {}) });

export function useCanvasTableRows({
  nodeTableFilter,
  edgeTableFilter,
  withFolded,
}: UseCanvasTableRowsParams) {
  const nodes = useDiagramStore((state) => state.nodes);
  const edges = useDiagramStore((state) => state.edges);
  const { folding, isExternalNode, projectType, activeModelRules, relationChoiceBetween } = useDiagramModel();
  const { ruleGraph } = useRelatedCalculation();
  const lists = useValueLists();
  const { offeredTo } = useOfferedAttributes();
  // The tags model rules give each element right now, as the cards show them.
  const tagsById = useMemo(() => {
    const tags = new Map<string, Array<{ label: string; color?: string }>>();
    for (const result of appliesRules(projectType) ? evaluateModelRuleResults(activeModelRules, nodes, edges, ruleGraph) : []) {
      if (result.outcome.kind !== "tag") continue;
      const label = result.outcome.label;
      const list = tags.get(result.nodeId) ?? [];
      if (!list.some((tag) => tag.label === label)) list.push({ label, color: result.outcome.color });
      tags.set(result.nodeId, list);
    }
    return tags;
  }, [activeModelRules, edges, nodes, projectType, ruleGraph]);
  const nodeTableRows = useMemo(
    () =>
      (withFolded ? nodes : shownElements(nodes, folding)).map((node) => {
        const data = node.data;
        return {
          tags: tagsById.get(node.id) ?? [],
          id: node.id,
          name: data?.label || "",
          type: data?.type || node.type || "",
          typeId: data?.typeId || "",
          icon: data?.icon || "Box",
          color: data?.color,
          description: data?.description || "",
          isReadOnly: isExternalNode(node.id),
          parentId: node.parentId || data?.typeId || "",
          // One with a value for each entry of a list has a column for each (#473).
          attributes: unfoldAttributes((data?.attributes ?? []) as GraphAttribute[], lists).filter((attr) => attr.name?.trim()) as NodeAttribute[],
          offered: unfoldAttributes(offeredTo(node).map(emptied) as GraphAttribute[], lists) as NodeAttribute[],
        };
      }),
    [folding, nodes, isExternalNode, lists, offeredTo, tagsById, withFolded],
  );

  const nameById = useMemo(
    () => new Map(nodes.map((node) => [node.id, node.data?.label || "Unnamed"])),
    [nodes],
  );

  // One column per attribute name, in the order the names first appear. Those that only the types have
  // so far come last: without a column, a new attribute of a type looks as if it had not arrived (#582).
  const attributeColumns = useMemo(() => {
    const names: string[] = [];
    const seen = new Set<string>();
    for (const attributes of [...nodeTableRows.map((row) => row.attributes), ...nodeTableRows.map((row) => row.offered)]) {
      for (const attr of attributes) {
        const key = attr.name.trim().toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        names.push(attr.name.trim());
      }
    }
    return names;
  }, [nodeTableRows]);

  /** How many elements lack the attribute of a column that is offered to them, by the column's name in lower case. */
  const offeredCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of nodeTableRows) {
      for (const name of new Set(row.offered.map((attr) => attr.name.trim().toLowerCase()))) counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    return counts;
  }, [nodeTableRows]);

  const elementById = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);
  const edgeTableRows = useMemo(
    () =>
      (withFolded ? edges : edges.filter((edge) => shownEnds(edge, folding))).map((edge) => {
        const data = edge.data as
          | (CustomEdgeData & {
              parentId?: string;
              name?: string;
            })
          | undefined;
        return {
          id: edge.id,
          name:
            data?.label ||
            data?.name ||
            "",
          type: data?.edgeType || edge.type || "",
          kindFixed: !relationChoiceBetween(elementById.get(edge.source), elementById.get(edge.target)).free,
          source: edge.source,
          target: edge.target,
          sourceName: nameById.get(edge.source) || "(missing element)",
          targetName: nameById.get(edge.target) || "(missing element)",
          description: data?.description || "",
          parentId: data?.parentId || edge.source || "",
        };
      }),
    [edges, elementById, folding, nameById, relationChoiceBetween, withFolded],
  );

  const elements = useFilteredRows(nodeTableRows, nodeTableFilter, elementText);
  const relationships = useFilteredRows(edgeTableRows, edgeTableFilter, relationshipText);

  return {
    foldedInterfaces: folding.shownAt.size,
    nodeTableRows,
    attributeColumns,
    offeredCounts,
    filteredNodeTableRows: elements.rows,
    matchingNodeTableRows: elements.matching,
    unmatchedNodes: elements.unmatched,
    onTypeInNode: elements.keep,
    edgeTableRows,
    filteredEdgeTableRows: relationships.rows,
    unmatchedEdges: relationships.unmatched,
    onTypeInEdge: relationships.keep,
  };
}
