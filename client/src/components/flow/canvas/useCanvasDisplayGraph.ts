import { useDiagramModel } from "../state/DiagramModelProvider";
import { useDiagramStore } from "../state/DiagramStoreProvider";
import { useMemo, useRef } from "react";
import type { DiagramEdge as Edge, DiagramNode as Node } from "../types";
import { relationshipName } from "./relationship-name";
import { type CustomEdgeData } from "../edges/CustomEdges";
import { evaluateModelRuleResults, supportsModelRules } from "../rules/model-rules";
import { useRelatedCalculation } from "../related/RelatedCalculationProvider";
import { useNodeContent } from "../state/node-content";

export interface UseCanvasDisplayGraphParams {
  connectingFromNodeId: string | null;
  draggingNodeId: string | null;
  alwaysShowAccent: boolean;
  showNodeDescriptions: boolean;
  dragPreviewNode: Node | null;
  /** Zoomed far out in a large diagram: elements are drawn as plain boxes. */
  overview: boolean;
}

/** The element was resized by hand, so its text has to fit the box. */
const hasFixedSize = (node: { width?: number; height?: number; style?: unknown }) => {
  const style = (node.style ?? {}) as { width?: unknown; height?: unknown };
  return typeof node.height === "number" || typeof style.height === "number" ||
    typeof node.width === "number" || typeof style.width === "number";
};

export function useCanvasDisplayGraph({
  connectingFromNodeId,
  draggingNodeId,
  alwaysShowAccent,
  showNodeDescriptions,
  dragPreviewNode,
  overview,
}: UseCanvasDisplayGraphParams) {
  const nodes = useDiagramStore((state) => state.nodes);
  const edges = useDiagramStore((state) => state.edges);
  const { isExternalNode, projectType, activeModelRules, inheritedModelRuleIds } = useDiagramModel();
  const { ruleGraph, reach } = useRelatedCalculation();
  // Rules look at what the elements are, not where: moving or selecting one does not evaluate them again.
  const ruleNodes = useNodeContent(nodes);
  // What a displayed element looks like follows from the element and these settings. Elements
  // that did not change keep their displayed copy, so React Flow re-renders only the ones that
  // did: dragging one element in a large diagram no longer re-renders all of them.
  const displayCache = useRef(new WeakMap<Node, { key: string; node: Node }>());
  const baseDisplayNodes = useMemo(() => {
    const selectedNodeCount = nodes.filter((node) => node.selected).length;
    const sharedKey = [
      selectedNodeCount === 1,
      alwaysShowAccent,
      showNodeDescriptions,
      overview,
    ].join("|");
    const cache = displayCache.current;
    return nodes.map((node) => {
      const key = `${sharedKey}|${node.id === connectingFromNodeId}|${node.id === draggingNodeId}|${isExternalNode(node.id)}`;
      const known = cache.get(node);
      if (known && known.key === key) return known.node;
      const full = displayNode(node);
      const displayed = overview ? { ...full, data: { ...full.data, overview: true } } : full;
      cache.set(node, { key, node: displayed });
      return displayed;
    });

    function displayNode(node: Node): Node {
      const nextNode =
        node.id === connectingFromNodeId
          ? {
              ...node,
              className: `${node.className ?? ""} is-connection-source`.trim(),
            }
          : node;
      return {
        ...nextNode,
        connectable: !isExternalNode(node.id),
        data: {
          ...nextNode.data,
          showActionToolbar: nextNode.selected && selectedNodeCount === 1,
          suppressActionToolbar: connectingFromNodeId === node.id || draggingNodeId === node.id,
          isReadOnly: isExternalNode(node.id),
          alwaysShowAccent,
          showDescription: showNodeDescriptions,
          hasFixedSize: hasFixedSize(node),
        },
      };
    }
  }, [
    connectingFromNodeId,
    nodes,
    isExternalNode,
    alwaysShowAccent,
    showNodeDescriptions,
    draggingNodeId,
    overview,
  ]);

  const modelRuleResults = useMemo(
    () =>
      supportsModelRules(projectType)
        ? evaluateModelRuleResults(activeModelRules, ruleNodes, edges, ruleGraph)
        : [],
    [activeModelRules, edges, ruleNodes, projectType, ruleGraph],
  );
  const modelRuleViolations = useMemo(
    () => modelRuleResults.flatMap((result) => result.outcome.kind === "issue" ? [{ ...result, severity: result.outcome.severity }] : []),
    [modelRuleResults],
  );
  const modelRuleViolationByNodeId = useMemo(() => {
    const result = new Map<string, (typeof modelRuleViolations)[number]>();
    modelRuleViolations.forEach((violation) => {
      const existing = result.get(violation.nodeId);
      if (!existing || violation.severity === "error") result.set(violation.nodeId, violation);
    });
    return result;
  }, [modelRuleViolations]);
  const modelRuleTagsByNodeId = useMemo(() => {
    const result = new Map<string, Array<{ label: string; color?: string; ruleName: string; origin?: "meta" | "instance" | "model" }>>();
    modelRuleResults.forEach((match) => {
      if (match.outcome.kind !== "tag") return;
      const outcome = match.outcome;
      const tags = result.get(match.nodeId) ?? [];
      if (!tags.some((tag) => tag.label === outcome.label)) {
        tags.push({
          label: outcome.label,
          color: outcome.color,
          ruleName: match.ruleName,
          origin: inheritedModelRuleIds.has(match.ruleId) ? "meta" : projectType === "instance" ? "instance" : "model",
        });
      }
      result.set(match.nodeId, tags);
    });
    return result;
  }, [inheritedModelRuleIds, modelRuleResults, projectType]);

  const decoratedCache = useRef(
    new WeakMap<Node, { violation: unknown; tags: unknown; notReached: unknown; node: Node }>(),
  );
  const displayNodes = useMemo<Node[]>(
    () => {
      const cache = decoratedCache.current;
      const ruleDecoratedNodes: Node[] = baseDisplayNodes.map(
        (node): Node => {
          const violation = modelRuleViolationByNodeId.get(node.id);
          const tags = modelRuleTagsByNodeId.get(node.id);
          // No sequence gets here: a decision before it took another outcome (#219).
          const notReached = reach?.notReached.get(node.id);
          if (!violation && !tags?.length && !notReached) return node;
          const known = cache.get(node);
          if (known && known.violation === violation && known.tags === tags && known.notReached === notReached) return known.node;
          const ruled = violation || tags?.length ? decorate(node, violation, tags) : node;
          const decorated = notReached ? { ...ruled, data: { ...ruled.data, notReached } } : ruled;
          cache.set(node, { violation, tags, notReached, node: decorated });
          return decorated;
        },
      );
      return [
        ...ruleDecoratedNodes,
        ...(dragPreviewNode ? [dragPreviewNode] : []),
      ];

      function decorate(
        node: Node,
        violation: (typeof modelRuleViolations)[number] | undefined,
        tags: ReturnType<typeof modelRuleTagsByNodeId.get>,
      ): Node {
          const data = node.data;
          return {
            ...node,
            data: {
              ...data,
              modelRuleTags: tags,
              ...(violation ? {
                ruleAccentColor: violation.severity === "error" ? "#ef4444" : "#f59e0b",
                ruleEmphasis:
                  violation.severity === "error"
                    ? ("strong" as const)
                    : ("soft" as const),
                ruleStateLabel: violation.ruleName,
              } : {}),
            },
          };
      }
    },
    [
      baseDisplayNodes,
      modelRuleViolationByNodeId,
      modelRuleTagsByNodeId,
      dragPreviewNode,
      reach,
    ],
  );

  // What a screen reader says for a relationship; React Flow's own text gives the ids of its ends.
  const relationshipNames = useMemo(() => {
    const names = new Map(ruleNodes.map((node) => [node.id, (node.data as { label?: string } | undefined)?.label?.trim()]));
    return new Map(edges.map((edge) => [edge.id, relationshipName(edge, names)]));
  }, [edges, ruleNodes]);
  const namedCache = useRef(new WeakMap<Edge, { name: string; notFollowed: boolean; edge: Edge }>());

  const displayEdges = useMemo(
    () =>
      edges.map((edge) => {
        const name = relationshipNames.get(edge.id) ?? "Relationship";
        // Its decision took another outcome, or no sequence gets to where it starts (#219).
        const notFollowed = reach?.notFollowed.has(edge.id) ?? false;
        const known = namedCache.current.get(edge);
        if (known?.name === name && known.notFollowed === notFollowed) return known.edge;
        const edgeData = (edge.data as CustomEdgeData | undefined) ?? {
          edgeType:
            (edge.type as CustomEdgeData["edgeType"] | undefined) ||
            "association",
        };
        const baseEdge =
          edgeData.edgeType === "aggregation"
            ? { ...edge, zIndex: Math.max(edge.zIndex ?? 0, 10) }
            : edge;
        const named: Edge = {
          ...baseEdge,
          ariaLabel: name,
          ...(notFollowed ? { data: { ...edgeData, notFollowed } } : {}),
        };
        namedCache.current.set(edge, { name, notFollowed, edge: named });
        return named;
      }),
    [edges, relationshipNames, reach],
  );

  return {
    displayNodes,
    displayEdges,
  };
}
