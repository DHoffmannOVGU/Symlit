import { useDiagramModel } from "../state/DiagramModelProvider";
import { displayAttributeValue } from "@shared/attribute-values";
import { useDiagramStore } from "../state/DiagramStoreProvider";
import { useMemo } from "react";
import type { GraphAttribute } from "@shared/related-formula";
import { unfoldAttributes } from "@shared/value-lists";
import { useValueLists } from "@/components/lists/ValueLists";
import type { NodeAttribute } from "../types";
import { type CustomEdgeData } from "../edges/CustomEdges";
import { evaluateModelRuleResults } from "../rules/model-rules";
import { useRelatedCalculation } from "../related/RelatedCalculationProvider";

export interface UseCanvasTableRowsParams {
  nodeTableFilter: string;
  edgeTableFilter: string;
}

export function useCanvasTableRows({
  nodeTableFilter,
  edgeTableFilter,
}: UseCanvasTableRowsParams) {
  const nodes = useDiagramStore((state) => state.nodes);
  const edges = useDiagramStore((state) => state.edges);
  const { isExternalNode, activeModelRules } = useDiagramModel();
  const { ruleGraph } = useRelatedCalculation();
  const lists = useValueLists();
  // The tags model rules give each element right now, as the cards show them.
  const tagsById = useMemo(() => {
    const tags = new Map<string, Array<{ label: string; color?: string }>>();
    for (const result of evaluateModelRuleResults(activeModelRules, nodes, edges, ruleGraph)) {
      if (result.outcome.kind !== "tag") continue;
      const label = result.outcome.label;
      const list = tags.get(result.nodeId) ?? [];
      if (!list.some((tag) => tag.label === label)) list.push({ label, color: result.outcome.color });
      tags.set(result.nodeId, list);
    }
    return tags;
  }, [activeModelRules, edges, nodes, ruleGraph]);
  const nodeTableRows = useMemo(
    () =>
      nodes.map((node) => {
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
        };
      }),
    [nodes, isExternalNode, lists, tagsById],
  );

  const nameById = useMemo(
    () => new Map(nodes.map((node) => [node.id, node.data?.label || "Unnamed"])),
    [nodes],
  );

  // One column per attribute name, in the order the names first appear.
  const attributeColumns = useMemo(() => {
    const names: string[] = [];
    const seen = new Set<string>();
    for (const row of nodeTableRows) {
      for (const attr of row.attributes) {
        const key = attr.name.trim().toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        names.push(attr.name.trim());
      }
    }
    return names;
  }, [nodeTableRows]);

  const edgeTableRows = useMemo(
    () =>
      edges.map((edge) => {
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
            [edge.source, edge.target].join(" -> "),
          type: data?.edgeType || edge.type || "",
          source: edge.source,
          target: edge.target,
          sourceName: nameById.get(edge.source) || "(missing element)",
          targetName: nameById.get(edge.target) || "(missing element)",
          description: data?.description || "",
          parentId: data?.parentId || edge.source || "",
        };
      }),
    [edges, nameById],
  );

  const normalizedNodeTableFilter = nodeTableFilter.trim().toLowerCase();
  const normalizedEdgeTableFilter = edgeTableFilter.trim().toLowerCase();

  const filteredNodeTableRows = useMemo(() => {
    if (!normalizedNodeTableFilter) return nodeTableRows;
    return nodeTableRows.filter((row) =>
      [
        row.name,
        row.type,
        row.description,
        ...row.tags.map((tag) => tag.label),
        ...row.attributes.flatMap((attr) => [attr.name, displayAttributeValue(attr), attr.unit]),
      ]
        .join(" ")
        .toLowerCase()
        .includes(normalizedNodeTableFilter),
    );
  }, [nodeTableRows, normalizedNodeTableFilter]);

  const filteredEdgeTableRows = useMemo(() => {
    if (!normalizedEdgeTableFilter) return edgeTableRows;
    return edgeTableRows.filter((row) =>
      [
        row.name,
        row.type,
        row.description,
        row.sourceName,
        row.targetName,
      ]
        .join(" ")
        .toLowerCase()
        .includes(normalizedEdgeTableFilter),
    );
  }, [edgeTableRows, normalizedEdgeTableFilter]);

  return {
    nodeTableRows,
    attributeColumns,
    filteredNodeTableRows,
    edgeTableRows,
    filteredEdgeTableRows,
  };
}
